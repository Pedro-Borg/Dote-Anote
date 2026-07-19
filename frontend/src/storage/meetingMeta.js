/**
 * Client-side per-meeting metadata, kept on the device so the backend DB schema
 * and the existing meeting format stay untouched (safety requirement).
 *
 * Keyed by the backend meeting id:
 *   {
 *     provider, providerLabel, model, language,   // AI used to process it
 *     durationMs, processedAt,                     // processing metadata
 *     tags: string[], folder: string|null         // organization
 *   }
 *
 * Also owns the folder list and suggested tag list.
 */
const META_KEY = 'dote_meeting_meta';
const FOLDERS_KEY = 'dote_folders';

export const DEFAULT_FOLDERS = [
  'Projects', 'Clients', 'Internal Meetings', 'Audits', 'Training', 'Archive',
];

export const SUGGESTED_TAGS = [
  'Meeting', 'Customer', 'Project', 'Audit', 'Finance',
  'HR', 'Commercial', 'Medical', 'IT',
];

// --- meta map ---------------------------------------------------------------
function readAll() {
  try { return JSON.parse(localStorage.getItem(META_KEY) || '{}') || {}; }
  catch (_) { return {}; }
}
function writeAll(map) {
  try { localStorage.setItem(META_KEY, JSON.stringify(map)); } catch (_) { /* noop */ }
}

export function getMeetingMeta(id) {
  const m = readAll()[id] || {};
  return {
    provider: m.provider || null,
    providerLabel: m.providerLabel || null,
    model: m.model || null,
    language: m.language || null,
    durationMs: m.durationMs || 0,
    processedAt: m.processedAt || null,
    tags: Array.isArray(m.tags) ? m.tags : [],
    folder: m.folder || null,
  };
}

export function getAllMeetingMeta() {
  return readAll();
}

export function setMeetingMeta(id, patch) {
  const map = readAll();
  map[id] = { ...(map[id] || {}), ...patch };
  writeAll(map);
  return getMeetingMeta(id);
}

/** Remove a meeting's metadata entry entirely (used when the meeting is deleted). */
export function removeMeetingMeta(id) {
  const map = readAll();
  if (map[id]) {
    delete map[id];
    writeAll(map);
  }
}

export function setTags(id, tags) {
  return setMeetingMeta(id, { tags: [...new Set((tags || []).map((t) => t.trim()).filter(Boolean))] });
}

export function setFolder(id, folder) {
  return setMeetingMeta(id, { folder: folder || null });
}

/** All tags currently in use across meetings, plus the suggested set. */
export function allKnownTags() {
  const used = new Set(SUGGESTED_TAGS);
  const map = readAll();
  Object.values(map).forEach((m) => (m.tags || []).forEach((t) => used.add(t)));
  return [...used];
}

// --- folders ----------------------------------------------------------------
export function listFolders() {
  try {
    const stored = JSON.parse(localStorage.getItem(FOLDERS_KEY) || 'null');
    if (Array.isArray(stored) && stored.length) return stored;
  } catch (_) { /* fall through */ }
  return [...DEFAULT_FOLDERS];
}

export function addFolder(name) {
  const clean = (name || '').trim();
  if (!clean) return listFolders();
  const list = listFolders();
  if (!list.includes(clean)) list.push(clean);
  try { localStorage.setItem(FOLDERS_KEY, JSON.stringify(list)); } catch (_) { /* noop */ }
  return list;
}

// --- helpers ----------------------------------------------------------------
export function fmtDuration(ms) {
  const total = Math.round((ms || 0) / 1000);
  if (!total) return '—';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h}h${String(m).padStart(2, '0')}m${String(s).padStart(2, '0')}s`;
  return `${m}m${String(s).padStart(2, '0')}s`;
}
