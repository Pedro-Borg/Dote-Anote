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
} from './storage/meetingStore.js';
import { ping } from './ai/localAI.js';

export const createMeeting = storeCreate;
export const getMeeting = storeGet;
export const listMeetings = storeList;
export const updateMeeting = storeUpdate;

/** Validate a provider config directly against the provider (no backend). */
export async function testTranscription(cfg) {
  await ping(cfg);
  return { ok: true, provider: cfg.provider };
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
