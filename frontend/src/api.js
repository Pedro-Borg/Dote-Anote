/**
 * Data facade — FULL LOCAL mode. No backend / localhost.
 * Meetings live in IndexedDB (meetingStore); AI runs device->provider (localAI).
 * The function names are kept so the views need no changes.
 */
import {
  createMeeting as storeCreate,
  getMeeting as storeGet,
  listMeetings as storeList,
  updateMeeting as storeUpdate,
  deleteMeeting as storeDelete,
} from './storage/meetingStore.js';
import { ping, listModels as aiListModels } from './ai/localAI.js';
import { purgeAudio } from './storage/localFiles.js';
import { removeMeetingMeta } from './storage/meetingMeta.js';

export const createMeeting = storeCreate;
export const getMeeting = storeGet;
export const listMeetings = storeList;
export const updateMeeting = storeUpdate;
export const deleteMeeting = storeDelete;

/**
 * Delete a meeting completely: device audio (all segments) + client metadata +
 * the meeting record itself. Audio/meta removal is best-effort so a missing file
 * never blocks deleting the record.
 */
export async function removeMeeting(id) {
  try { await purgeAudio(id); } catch (_) { /* best-effort */ }
  try { removeMeetingMeta(id); } catch (_) { /* best-effort */ }
  await storeDelete(id);
}

/** Validate a provider config directly against the provider (no backend). */
export async function testTranscription(cfg) {
  await ping(cfg);
  return { ok: true, provider: cfg.provider };
}

/** List the provider's available models for a valid key (no backend). */
export async function listModels(cfg) {
  return aiListModels(cfg);
}

/** Process audio via backend (for large files >150MB). */
export async function processAudioBackend(blob, mimeType, cfg, backendUrl = 'http://localhost:8000') {
  const formData = new FormData();
  formData.append('audio', blob, `audio${getExtFromMime(mimeType)}`);
  formData.append('provider', cfg.provider || 'gemini');
  formData.append('api_key', cfg.apiKey || '');
  formData.append('model', cfg.model || '');
  formData.append('language', cfg.language || 'auto');
  formData.append('temperature', cfg.temperature != null ? String(cfg.temperature) : '');
  formData.append('base_url', cfg.baseUrl || '');

  const resp = await fetch(`${backendUrl}/api/transcription/process`, {
    method: 'POST',
    body: formData,
  });

  if (!resp.ok) {
    const error = await resp.text();
    throw new Error(`Backend error: ${error}`);
  }

  return resp.json();
}

function getExtFromMime(mime) {
  const map = {
    'audio/mp3': '.mp3',
    'audio/mpeg': '.mp3',
    'audio/wav': '.wav',
    'audio/webm': '.webm',
    'audio/mp4': '.m4a',
    'audio/x-m4a': '.m4a',
    'audio/aac': '.aac',
  };
  return map[mime] || '.m4a';
}

/** Split large audio into chunks and process via backend. */
export async function splitProcessAudioBackend(blob, mimeType, cfg, backendUrl = 'http://localhost:8000') {
  const formData = new FormData();
  formData.append('audio', blob, `audio${getExtFromMime(mimeType)}`);
  formData.append('provider', cfg.provider || 'gemini');
  formData.append('api_key', cfg.apiKey || '');
  formData.append('model', cfg.model || '');
  formData.append('language', cfg.language || 'auto');
  formData.append('temperature', cfg.temperature != null ? String(cfg.temperature) : '');
  formData.append('base_url', cfg.baseUrl || '');
  formData.append('chunk_size_seconds', '2700');  // 45 minutes

  const resp = await fetch(`${backendUrl}/api/transcription/split-process`, {
    method: 'POST',
    body: formData,
  });

  if (!resp.ok) {
    const error = await resp.text();
    throw new Error(`Backend split error: ${error}`);
  }

  return resp.json();
}
