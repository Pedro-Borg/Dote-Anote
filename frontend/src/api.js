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
