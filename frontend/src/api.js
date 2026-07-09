import { getApiBase } from './config.js';

async function json(res) {
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || JSON.stringify(body);
    } catch (_) { /* keep statusText */ }
    throw new Error(`${res.status}: ${detail}`);
  }
  return res.json();
}

export async function createMeeting(title) {
  const res = await fetch(`${getApiBase()}/api/meetings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  return json(res);
}

export async function uploadAudio(meetingId, blob, filename) {
  const form = new FormData();
  form.append('file', blob, filename);
  const res = await fetch(`${getApiBase()}/api/meetings/${meetingId}/audio`, {
    method: 'POST',
    body: form,
  });
  return json(res);
}

export async function processMeeting(meetingId) {
  const res = await fetch(`${getApiBase()}/api/meetings/${meetingId}/process`, {
    method: 'POST',
  });
  return json(res);
}

export async function getMeeting(meetingId) {
  return json(await fetch(`${getApiBase()}/api/meetings/${meetingId}`));
}

export async function listMeetings() {
  return json(await fetch(`${getApiBase()}/api/meetings`));
}

/** Ping /health on a given (or the effective) base URL. Used by the Settings screen. */
export async function checkHealth(baseUrl) {
  const base = (baseUrl || getApiBase()).replace(/\/$/, '');
  return json(await fetch(`${base}/health`));
}

/** Poll until status is completed or failed (or timeout). */
export async function pollMeeting(meetingId, onTick, { intervalMs = 3000, timeoutMs = 600000 } = {}) {
  const start = Date.now();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const m = await getMeeting(meetingId);
    if (onTick) onTick(m);
    if (m.status === 'completed' || m.status === 'failed') return m;
    if (Date.now() - start > timeoutMs) {
      throw new Error('Tempo limite excedido ao processar a reunião.');
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
