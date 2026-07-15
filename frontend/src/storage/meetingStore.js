/**
 * Local meeting store (IndexedDB) — the app's source of truth in full-local
 * mode. No backend / localhost required. The stored shape matches the previous
 * backend MeetingOut so all views keep working unchanged:
 *   { id, title, status, transcription:[], minutes:{}|null, error, created_at, updated_at }
 */
const DB_NAME = 'dote-anote-meetings';
const STORE = 'meetings';

export const STATUS_CREATED = 'created';
export const STATUS_PROCESSING = 'processing';
export const STATUS_COMPLETED = 'completed';
export const STATUS_FAILED = 'failed';

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return 'm-' + Math.abs(Date.now()).toString(36) + Math.random().toString(36).slice(2, 8);
}

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store)).then((r) => { result = r; }).catch(reject);
    t.oncomplete = () => { db.close(); resolve(result); };
    t.onerror = () => { db.close(); reject(t.error); };
    t.onabort = () => { db.close(); reject(t.error); };
  }));
}

function reqPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function createMeeting(title) {
  const meeting = {
    id: newId(),
    title: title || 'Reunião sem título',
    status: STATUS_CREATED,
    transcription: [],
    minutes: null,
    error: null,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  await tx('readwrite', (s) => s.put(meeting));
  return meeting;
}

export async function getMeeting(id) {
  const m = await tx('readonly', (s) => reqPromise(s.get(id)));
  if (!m) throw new Error('Reunião não encontrada.');
  return m;
}

export async function listMeetings() {
  const all = await tx('readonly', (s) => reqPromise(s.getAll()));
  return (all || []).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

export async function updateMeeting(id, patch) {
  return tx('readwrite', async (s) => {
    const cur = await reqPromise(s.get(id));
    if (!cur) throw new Error('Reunião não encontrada.');
    const next = { ...cur, ...patch, updated_at: nowIso() };
    s.put(next);
    return next;
  });
}

export async function deleteMeeting(id) {
  await tx('readwrite', (s) => s.delete(id));
}
