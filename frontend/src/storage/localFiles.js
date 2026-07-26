/**
 * Local (on-device) audio file management, independent of the backend.
 *
 * The backend keeps its own copy for processing; THIS module owns the copy that
 * lives on the user's device and that the user controls (keep / delete).
 *
 *  - Android (native): the recording is already written by the Foreground Service
 *    to app-private storage: getExternalFilesDir(null)/recordings/<file>.m4a
 *    which maps to Capacitor's Directory.External. We only track a reference to
 *    it and delete via @capacitor/filesystem — no extra storage permission.
 *  - Web: MediaRecorder produces a Blob with no backing file, so we persist the
 *    Blob in IndexedDB to give the same "keep / open / delete" behaviour.
 *
 * Per-meeting metadata (path/flags) is small and lives in localStorage; the web
 * audio Blob itself lives in IndexedDB (too big for localStorage).
 */
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { isNative } from '../config.js';

const META_KEY = 'dote_audio_meta';
const RETENTION_KEY = 'dote_audio_retention';
const RECORDINGS_SUBDIR = 'recordings'; // matches RecordingService.java

export const RETENTION_KEEP = 'keep';
export const RETENTION_DELETE = 'delete';

// --- retention setting ------------------------------------------------------
/** 'keep' (default) | 'delete' — what to do with device audio after a
 *  transcription completes successfully. Default keeps audio (no data loss). */
export function getRetention() {
  try {
    return localStorage.getItem(RETENTION_KEY) === RETENTION_DELETE
      ? RETENTION_DELETE
      : RETENTION_KEEP;
  } catch (_) {
    return RETENTION_KEEP;
  }
}

export function setRetention(value) {
  const v = value === RETENTION_DELETE ? RETENTION_DELETE : RETENTION_KEEP;
  try {
    localStorage.setItem(RETENTION_KEY, v);
  } catch (_) { /* storage unavailable */ }
  return v;
}

// --- per-meeting metadata ---------------------------------------------------
function readAll() {
  try {
    return JSON.parse(localStorage.getItem(META_KEY) || '{}') || {};
  } catch (_) {
    return {};
  }
}

function writeAll(map) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(map));
  } catch (_) { /* storage unavailable */ }
}

/** Metadata for one meeting's device audio, or null if never saved. */
export function getAudioMeta(meetingId) {
  return readAll()[meetingId] || null;
}

/** Aggregate device-audio stats for the dashboard. */
export function audioStats() {
  const map = readAll();
  let retainedCount = 0;
  let totalBytes = 0;
  Object.values(map).forEach((m) => {
    if (m && !m.deleted) {
      retainedCount += 1;
      if (typeof m.size === 'number') totalBytes += m.size;
    }
  });
  return { retainedCount, totalBytes };
}

function patchMeta(meetingId, patch) {
  const map = readAll();
  map[meetingId] = { ...(map[meetingId] || {}), ...patch };
  writeAll(map);
  return map[meetingId];
}

/** True when a usable device audio file still exists for this meeting. */
export function audioAvailable(meetingId) {
  const m = getAudioMeta(meetingId);
  return !!(m && !m.deleted);
}

/** True when audio was intentionally removed after a successful transcription. */
export function audioDeleted(meetingId) {
  const m = getAudioMeta(meetingId);
  return !!(m && m.deleted);
}

/**
 * Record a reference to the freshly finished recording.
 * @param {object} ref
 *   native: { native:true, path, uri, mimeType, filename, durationMs }
 *   web:    { native:false, blob, mimeType, filename }
 */
export async function saveAudioRef(meetingId, ref) {
  if (ref.native) {
    patchMeta(meetingId, {
      native: true,
      path: ref.path || null,
      uri: ref.uri || (ref.path ? `file://${ref.path}` : null),
      mimeType: ref.mimeType || 'audio/mp4',
      filename: ref.filename || 'recording.m4a',
      durationMs: ref.durationMs || 0,
      deleted: false,
      savedAt: new Date().toISOString(),
    });
  } else {
    if (ref.blob) await idbPut(meetingId, ref.blob);
    patchMeta(meetingId, {
      native: false,
      mimeType: ref.mimeType || 'audio/webm',
      filename: ref.filename || 'recording.webm',
      size: ref.blob ? ref.blob.size : 0,
      deleted: false,
      savedAt: new Date().toISOString(),
    });
  }
  return getAudioMeta(meetingId);
}

/**
 * Append one finished segment to a meeting's audio. Called live as each segment
 * closes during recording. Native segments reference on-disk files; web segments
 * store their blob in IndexedDB under a per-segment key.
 * @param {object} seg { native, index, filename, mimeType, uri?, path?, blob? }
 */
export async function saveAudioSegment(meetingId, seg) {
  const map = readAll();
  const cur = map[meetingId] || {};
  const list = Array.isArray(cur.segments) ? cur.segments.slice() : [];
  let size = cur.size || 0;

  if (seg.native) {
    list.push({
      index: seg.index,
      filename: seg.filename,
      uri: seg.uri || (seg.path ? `file://${seg.path}` : null),
      path: seg.path || null,
    });
  } else {
    const key = `${meetingId}::${seg.index}`;
    if (seg.blob) { await idbPut(key, seg.blob); size += seg.blob.size || 0; }
    list.push({ index: seg.index, key, filename: seg.filename, size: seg.blob ? seg.blob.size : 0 });
  }

  list.sort((a, b) => (a.index || 0) - (b.index || 0));
  map[meetingId] = {
    ...cur,
    native: !!seg.native,
    segmented: true,
    mimeType: seg.mimeType || cur.mimeType || (seg.native ? 'audio/mp4' : 'audio/webm'),
    segments: list,
    size,
    deleted: false,
    savedAt: cur.savedAt || new Date().toISOString(),
  };
  writeAll(map);
  return map[meetingId];
}

/** Ordered segment refs for a meeting, or [] if none / deleted. */
export function getAudioSegments(meetingId) {
  const m = getAudioMeta(meetingId);
  if (!m || m.deleted || !Array.isArray(m.segments)) return [];
  return m.segments;
}

/**
 * All playable <audio src> strings for a meeting, in order (one per segment, or
 * a single entry for a legacy one-file recording). Web sources are object URLs
 * the caller should revoke when done.
 */
export async function getPlayableSrcs(meetingId) {
  const m = getAudioMeta(meetingId);
  if (!m || m.deleted) return [];
  if (Array.isArray(m.segments) && m.segments.length) {
    const out = [];
    for (const s of m.segments) {
      if (m.native) {
        if (s.uri) out.push(Capacitor.convertFileSrc(s.uri));
      } else {
        const blob = await idbGet(s.key);
        if (blob) out.push(URL.createObjectURL(blob));
      }
    }
    return out;
  }
  const single = await getPlayableSrc(meetingId);
  return single ? [single] : [];
}

/**
 * A source string usable as an <audio src>, or null if unavailable.
 * For segmented recordings this returns the FIRST segment; use getPlayableSrcs()
 * for the full playlist. Web returns an object URL the caller should revoke.
 */
export async function getPlayableSrc(meetingId) {
  const m = getAudioMeta(meetingId);
  if (!m || m.deleted) return null;
  if (Array.isArray(m.segments) && m.segments.length) {
    const first = m.segments[0];
    if (m.native) return first.uri ? Capacitor.convertFileSrc(first.uri) : null;
    const blob = await idbGet(first.key);
    return blob ? URL.createObjectURL(blob) : null;
  }
  if (m.native) {
    return m.uri ? Capacitor.convertFileSrc(m.uri) : null;
  }
  const blob = await idbGet(meetingId);
  return blob ? URL.createObjectURL(blob) : null;
}

/**
 * Get the audio blob for transcription retry.
 * Handles both web (IndexedDB) and native (Capacitor Filesystem).
 * Device-side processing limit: 150MB. Backend can handle larger files.
 */
export async function getAudioBlob(meetingId, forBackend = false) {
  const m = getAudioMeta(meetingId);
  if (!m || m.deleted) return null;

  // Check file size
  // Device: max 150MB, Backend: max 1000MB
  const maxMB = forBackend ? 1000 : 150;
  if (typeof m.size === 'number' && m.size > maxMB * 1024 * 1024) {
    throw new Error(`Áudio grande demais (${Math.round(m.size / 1024 / 1024)}MB > ${maxMB}MB).`);
  }

  if (m.native) {
    // Native: Android file on disk
    // For large files, cannot load into memory (causes OOM)
    // Limit to 500MB for safety on mobile devices
    const MAX_NATIVE_MB = 500;
    if (typeof m.size === 'number' && m.size > MAX_NATIVE_MB * 1024 * 1024) {
      throw new Error(`Áudio nativo muito grande (${Math.round(m.size / 1024 / 1024)}MB). Limite: ${MAX_NATIVE_MB}MB.`);
    }

    // Try to read file
    if (!m.filename) return null;
    try {
      const data = await Filesystem.readFile({
        directory: Directory.External,
        path: `${RECORDINGS_SUBDIR}/${m.filename}`,
      });
      // Convert base64 data to Blob
      const binaryString = atob(data.data);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      return new Blob([bytes], { type: m.mimeType || 'audio/mp4' });
    } catch (e) {
      return null;
    }
  }

  // Web: retrieve from IndexedDB
  return await idbGet(meetingId);
}

/** Read one on-device native recording file into a Blob (base64 -> bytes). */
async function readNativeFileBlob(filename, mimeType) {
  if (!filename) return null;
  try {
    const data = await Filesystem.readFile({
      directory: Directory.External,
      path: `${RECORDINGS_SUBDIR}/${filename}`,
    });
    const binaryString = atob(data.data);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
    return new Blob([bytes], { type: mimeType || 'audio/mp4' });
  } catch (_) {
    return null;
  }
}

/**
 * Ordered audio blobs for a meeting: one entry per segment, or a single entry
 * for a legacy one-file recording. Used to re-run transcription (each segment is
 * small, so no OOM even for long meetings) and to export the raw audio.
 * Returns [] when no usable audio exists / it was deleted.
 * @returns {Promise<Array<{index:number, blob:Blob, mimeType:string, filename:string}>>}
 */
export async function getAudioBlobs(meetingId) {
  const m = getAudioMeta(meetingId);
  if (!m || m.deleted) return [];
  const mimeType = m.mimeType || (m.native ? 'audio/mp4' : 'audio/webm');

  if (Array.isArray(m.segments) && m.segments.length) {
    const out = [];
    for (const s of m.segments) {
      let blob = null;
      if (m.native) blob = await readNativeFileBlob(s.filename, mimeType);
      else if (s.key) blob = await idbGet(s.key);
      if (blob && blob.size) {
        out.push({ index: s.index || 0, blob, mimeType, filename: s.filename || `bloco_${s.index || 0}` });
      }
    }
    return out;
  }

  // Legacy single-file recording.
  const blob = m.native ? await readNativeFileBlob(m.filename, mimeType) : await idbGet(meetingId);
  return blob && blob.size
    ? [{ index: 0, blob, mimeType, filename: m.filename || `audio_${meetingId}` }]
    : [];
}

/**
 * Delete the device audio for this meeting. Marks metadata as deleted.
 * Returns true if a deletion was attempted/performed.
 */
async function deleteUnderlyingAudio(m, meetingId) {
  // Segmented recording: remove every segment file/blob.
  if (Array.isArray(m.segments) && m.segments.length) {
    for (const s of m.segments) {
      if (m.native) {
        if (s.filename) {
          try {
            await Filesystem.deleteFile({
              directory: Directory.External,
              path: `${RECORDINGS_SUBDIR}/${s.filename}`,
            });
          } catch (e) {
            try { await Filesystem.deleteFile({ path: s.uri }); } catch (_) { /* gone */ }
          }
        }
      } else if (s.key) {
        try { await idbDelete(s.key); } catch (_) { /* gone */ }
      }
    }
    return;
  }
  // Legacy single-file recording.
  if (m.native) {
    if (m.filename) {
      try {
        await Filesystem.deleteFile({
          directory: Directory.External,
          path: `${RECORDINGS_SUBDIR}/${m.filename}`,
        });
      } catch (e) {
        try { await Filesystem.deleteFile({ path: m.uri }); } catch (_) { /* gone */ }
      }
    }
  } else {
    try { await idbDelete(meetingId); } catch (_) { /* gone */ }
  }
}

export async function deleteAudio(meetingId) {
  const m = getAudioMeta(meetingId);
  if (!m || m.deleted) return false;
  await deleteUnderlyingAudio(m, meetingId);
  patchMeta(meetingId, { deleted: true, path: null, uri: null, segments: [] });
  return true;
}

/**
 * Fully remove a meeting's device audio AND its metadata entry (used when the
 * whole meeting is deleted). Unlike deleteAudio(), which keeps a "deleted" flag
 * so the detail screen can show "áudio excluído", this leaves no trace.
 */
export async function purgeAudio(meetingId) {
  const m = getAudioMeta(meetingId);
  if (m && !m.deleted) {
    await deleteUnderlyingAudio(m, meetingId);
  }
  const map = readAll();
  delete map[meetingId];
  writeAll(map);
}

// --- IndexedDB (web audio blobs) -------------------------------------------
const DB_NAME = 'dote-anote';
const STORE = 'audio';

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key, blob) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(blob, key);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

async function idbGet(key) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const r = tx.objectStore(STORE).get(key);
    r.onsuccess = () => { db.close(); resolve(r.result || null); };
    r.onerror = () => { db.close(); reject(r.error); };
  });
}

async function idbDelete(key) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

// Referenced only to keep the import meaningful for tree-shaking clarity.
export const NATIVE = isNative;
