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
 * A source string usable as an <audio src>, or null if unavailable.
 * Web returns an object URL the caller should revoke when done.
 */
export async function getPlayableSrc(meetingId) {
  const m = getAudioMeta(meetingId);
  if (!m || m.deleted) return null;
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
    // Native: read file and convert to Blob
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
      // Fallback: try absolute path if uri exists
      if (m.uri) {
        try {
          const data = await Filesystem.readFile({ path: m.uri });
          const binaryString = atob(data.data);
          const bytes = new Uint8Array(binaryString.length);
          for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
          }
          return new Blob([bytes], { type: m.mimeType || 'audio/mp4' });
        } catch (_) {
          return null;
        }
      }
      return null;
    }
  }

  // Web: retrieve from IndexedDB
  return await idbGet(meetingId);
}

/**
 * Delete the device audio for this meeting. Marks metadata as deleted.
 * Returns true if a deletion was attempted/performed.
 */
export async function deleteAudio(meetingId) {
  const m = getAudioMeta(meetingId);
  if (!m || m.deleted) return false;

  if (m.native) {
    // Directory.External === getExternalFilesDir(null); RecordingService writes
    // to <External>/recordings/<filename>.
    if (m.filename) {
      try {
        await Filesystem.deleteFile({
          directory: Directory.External,
          path: `${RECORDINGS_SUBDIR}/${m.filename}`,
        });
      } catch (e) {
        // Fallback: try the absolute file:// URI form.
        try {
          await Filesystem.deleteFile({ path: m.uri });
        } catch (_) { /* file may already be gone */ }
      }
    }
  } else {
    await idbDelete(meetingId);
  }

  patchMeta(meetingId, { deleted: true, path: null, uri: null });
  return true;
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
