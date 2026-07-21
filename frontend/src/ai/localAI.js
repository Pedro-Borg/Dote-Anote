/**
 * On-device AI calls — device talks directly to the selected provider, with no
 * backend / localhost. On Android we use CapacitorHttp (native request, bypasses
 * WebView CORS); on web we use fetch (subject to provider CORS).
 *
 * Transcription (audio -> segments) requires an audio-capable model: on-device
 * that is Google Gemini (audio sent inline as base64 in generateContent). Other
 * providers can still generate the minutes (text) from a transcription.
 */
import { CapacitorHttp } from '@capacitor/core';
import { isNative } from '../config.js';
import { blobToBase64 } from '../export/share.js';
import {
  PROVIDER_GEMINI, PROVIDER_OPENAI, PROVIDER_GROQ, PROVIDER_OPENROUTER, PROVIDER_CLAUDE, PROVIDER_CUSTOM,
} from '../storage/providerSettings.js';

const TRANSCRIPTION_PROMPT = `You are a professional meeting transcription assistant.

Transcribe the provided audio in Brazilian Portuguese.
Identify different speakers as "Pessoa 1", "Pessoa 2", "Pessoa 3", etc.
Keep the transcription faithful to what was said.
Do not invent information.
Include timestamps whenever possible.
Return only valid JSON.

Use this exact JSON structure:
{"transcription":[{"speaker":"Pessoa 1","start":"00:00:00","end":"00:00:10","text":"..."}]}`;

const MINUTES_PROMPT = `You are a professional meeting minutes assistant.

Based only on the transcription below, generate formal meeting minutes in Brazilian Portuguese.
Do not invent information. If something was not mentioned, leave it empty or write "Não mencionado".
Return only valid JSON.

Use this exact JSON structure:
{"title":"Ata da Reunião","objective":"","summary":"","participants":[],"key_points":[],"decisions":[],"action_items":[{"task":"","responsible":"","deadline":""}],"risks":[],"pending_items":[]}`;

const LANG_NAMES = { pt: 'Brazilian Portuguese', en: 'English', es: 'Spanish' };
function langHint(language) {
  const name = LANG_NAMES[(language || '').toLowerCase()];
  return name ? `\n\nAlways write the output in ${name}.` : '';
}

export class AIError extends Error {}

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_BASE = {
  [PROVIDER_OPENAI]: 'https://api.openai.com',
  [PROVIDER_GROQ]: 'https://api.groq.com/openai',
  [PROVIDER_CLAUDE]: 'https://api.anthropic.com',
  [PROVIDER_OPENROUTER]: 'https://openrouter.ai/api',
};

// Default speech-to-text (Whisper) model per OpenAI-compatible provider. Kept
// separate from cfg.model (which drives the minutes/chat step). Custom points
// at the user's own model.
const STT_MODEL = {
  [PROVIDER_GROQ]: 'whisper-large-v3-turbo',
  [PROVIDER_OPENAI]: 'whisper-1',
};

/** Trim trailing slashes and an accidental trailing "/v1" (callers add /v1/...). */
function normalizeBase(url) {
  return String(url || '').trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
}

function resolvedBase(cfg) {
  // Only the Custom provider uses a user-supplied base URL. Known providers
  // (OpenAI, Claude, OpenRouter) always use their official endpoint, so a
  // stale/incorrect base URL can't break them — e.g. an OpenRouter base with a
  // trailing "/v1" produced "/v1/v1/..." 404s.
  if (cfg.provider === PROVIDER_CUSTOM) {
    const b = normalizeBase(cfg.baseUrl);
    if (!b) throw new AIError('Base URL é obrigatória para o provider Custom.');
    return b;
  }
  const b = DEFAULT_BASE[cfg.provider];
  if (b) return b;
  const fromCfg = normalizeBase(cfg.baseUrl);
  if (fromCfg) return fromCfg;
  throw new AIError('Base URL é obrigatória para este provider.');
}

// --- HTTP (native bypasses CORS; web uses fetch) ----------------------------
async function httpJson(method, url, headers, data) {
  // Native: CapacitorHttp issues a real native request (no WebView CORS).
  if (isNative && CapacitorHttp && typeof CapacitorHttp.request === 'function') {
    const res = await CapacitorHttp.request({ method, url, headers, data });
    if (res.status >= 400) {
      const detail = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
      throw new AIError(`Provedor ${res.status}: ${String(detail).slice(0, 400)}`);
    }
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  }
  const res = await fetch(url, {
    method,
    headers,
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch (_) { json = { raw: text }; }
  if (!res.ok) throw new AIError(`Provedor ${res.status}: ${String(text).slice(0, 400)}`);
  return json;
}

/**
 * POST multipart/form-data with a single file part (Whisper-style STT).
 * Native: CapacitorHttp `dataType:'formData'` (base64File entry) issues a real
 * native multipart request, so provider CORS never applies. Web: FormData +
 * fetch (works for CORS-enabled providers; most STT endpoints block browsers,
 * so the whisper path is native-first).
 */
async function httpMultipart(url, headers, fields, fileField, blob, mime, filename) {
  if (isNative && CapacitorHttp && typeof CapacitorHttp.request === 'function') {
    const base64 = await blobToBase64(blob);
    const boundary = `----doteanote${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    const data = [
      ...Object.entries(fields).map(([key, value]) => ({ type: 'string', key, value: String(value) })),
      { type: 'base64File', key: fileField, value: base64, fileName: filename, contentType: mime },
    ];
    const res = await CapacitorHttp.request({
      method: 'POST',
      url,
      headers: { ...headers, 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      dataType: 'formData',
      data,
    });
    if (res.status >= 400) {
      const detail = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
      throw new AIError(`Provedor ${res.status}: ${String(detail).slice(0, 400)}`);
    }
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  }
  // Web: let the browser set the multipart boundary (don't force Content-Type).
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  fd.append(fileField, blob, filename);
  const res = await fetch(url, { method: 'POST', headers, body: fd });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch (_) { json = { raw: text }; }
  if (!res.ok) throw new AIError(`Provedor ${res.status}: ${String(text).slice(0, 400)}`);
  return json;
}

/** Whole-seconds -> "HH:MM:SS" (Whisper returns fractional seconds). */
function secsToHms(seconds) {
  const t = Math.max(0, Math.floor(Number(seconds) || 0));
  const p = (n) => String(n).padStart(2, '0');
  return `${p(Math.floor(t / 3600))}:${p(Math.floor((t % 3600) / 60))}:${p(t % 60)}`;
}

/** File extension for a clean mime (used as the multipart filename). */
function extForMime(mime) {
  const base = String(mime || '').split(';')[0];
  return {
    'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a',
    'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
    'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/aac': 'aac', 'audio/flac': 'flac',
  }[base] || 'm4a';
}

/** Short format token for the OpenAI chat `input_audio` field. */
function audioFormatForChat(mime) {
  const base = String(mime || '').split(';')[0];
  return {
    'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
    'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/x-m4a': 'mp4', 'audio/m4a': 'mp4',
    'audio/ogg': 'ogg', 'audio/flac': 'flac',
  }[base] || 'mp3';
}

function extractJson(text) {
  if (!text) throw new AIError('Resposta vazia do provedor.');
  let c = String(text).trim();
  if (c.startsWith('```')) {
    c = c.replace(/^```(json)?/i, '').replace(/```$/, '').trim();
  }
  try { return JSON.parse(c); } catch (_) { /* try outermost braces */ }
  const s = c.indexOf('{');
  const e = c.lastIndexOf('}');
  if (s !== -1 && e > s) return JSON.parse(c.slice(s, e + 1));
  throw new AIError('O provedor não retornou JSON válido.');
}

function requireKey(cfg) {
  if (!cfg.apiKey) throw new AIError('Configure a API Key em Configurações › Artificial Intelligence.');
}

/**
 * Clean the recorder mime for the provider: drop the ";codecs=..." suffix and
 * map to a container type Gemini accepts. Android records MPEG-4/AAC (.m4a ->
 * audio/mp4); browsers usually record audio/webm.
 */
function normalizeAudioMime(mime) {
  const base = String(mime || 'audio/mp4').split(';')[0].trim().toLowerCase();
  const map = {
    'audio/x-m4a': 'audio/mp4',
    'audio/m4a': 'audio/mp4',
    'audio/mpeg': 'audio/mp3',
    'audio/aac': 'audio/aac',
    'audio/mp4': 'audio/mp4',
    'audio/wav': 'audio/wav',
    'audio/x-wav': 'audio/wav',
    'audio/webm': 'audio/webm',
    'audio/ogg': 'audio/ogg',
    'audio/flac': 'audio/flac',
  };
  return map[base] || base || 'audio/mp4';
}

// ---------------------------------------------------------------------------
// Transcription (audio -> segments)
// ---------------------------------------------------------------------------
// Audio at/under this size goes inline (one JSON request, CORS-safe via
// CapacitorHttp). Larger audio (e.g. 1-hour meetings) is uploaded via the
// Gemini Files API, which supports large files (~2GB / hours of audio).
const INLINE_MAX_BYTES = 15 * 1024 * 1024;

export async function transcribe(blob, mime, cfg) {
  requireKey(cfg);
  if (!blob) throw new AIError('Áudio indisponível para transcrição.');
  const cleanMime = normalizeAudioMime(mime);
  switch (cfg.provider) {
    case PROVIDER_GEMINI:
      return geminiTranscribe(blob, cleanMime, cfg);
    case PROVIDER_OPENAI:
    case PROVIDER_GROQ:
    case PROVIDER_CUSTOM:
      return whisperTranscribe(blob, cleanMime, cfg);
    case PROVIDER_OPENROUTER:
      return chatAudioTranscribe(blob, cleanMime, cfg);
    case PROVIDER_CLAUDE:
      throw new AIError('Claude não transcreve áudio (sem entrada de áudio). Selecione Gemini, Groq ou OpenAI para transcrever; o Claude ainda pode gerar a ata a partir da transcrição.');
    default:
      throw new AIError(`Provider desconhecido: ${cfg.provider}`);
  }
}

/** Gemini: native audio in generateContent (inline base64, or Files API when large). */
async function geminiTranscribe(blob, cleanMime, cfg) {
  const model = cfg.model || 'gemini-2.5-flash';
  let audioPart;
  if (blob.size <= INLINE_MAX_BYTES) {
    audioPart = { inline_data: { mime_type: cleanMime, data: await blobToBase64(blob) } };
  } else {
    // Large / long audio (e.g. 1-hour meetings) -> Files API upload.
    const file = await geminiFilesUpload(blob, cleanMime, cfg.apiKey);
    audioPart = { file_data: { mime_type: file.mimeType || cleanMime, file_uri: file.uri } };
  }

  const url = `${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
  const genCfg = { response_mime_type: 'application/json', maxOutputTokens: 65536 };
  if (cfg.temperature != null) genCfg.temperature = cfg.temperature;
  const data = {
    contents: [{ parts: [{ text: TRANSCRIPTION_PROMPT + langHint(cfg.language) }, audioPart] }],
    generationConfig: genCfg,
  };
  const resp = await httpJson('POST', url, { 'Content-Type': 'application/json' }, data);
  const text = resp?.candidates?.[0]?.content?.parts?.[0]?.text;
  return asSegments(extractJson(text));
}

/**
 * OpenAI-compatible Whisper STT (OpenAI, Groq, Custom): multipart upload to
 * /v1/audio/transcriptions, verbose_json for segment timings. Whisper gives no
 * speaker labels, so every segment is tagged "Pessoa 1" (uniform with Gemini's
 * shape); the minutes step still summarizes correctly.
 */
async function whisperTranscribe(blob, cleanMime, cfg) {
  const base = resolvedBase(cfg);
  const model = STT_MODEL[cfg.provider] || cfg.model || 'whisper-1';
  const fields = { model, response_format: 'verbose_json' };
  if (cfg.language && cfg.language !== 'auto') fields.language = cfg.language;
  const filename = `audio.${extForMime(cleanMime)}`;
  const resp = await httpMultipart(
    `${base}/v1/audio/transcriptions`,
    { Authorization: `Bearer ${cfg.apiKey}` },
    fields, 'file', blob, cleanMime, filename,
  );
  const segs = resp?.segments;
  if (Array.isArray(segs) && segs.length) {
    return segs.map((s) => ({
      speaker: 'Pessoa 1',
      start: secsToHms(s.start),
      end: secsToHms(s.end),
      text: String(s.text || '').trim(),
    }));
  }
  const text = String(resp?.text || '').trim();
  if (!text) throw new AIError('Transcrição vazia do provedor.');
  return [{ speaker: 'Pessoa 1', start: '00:00:00', end: '00:00:00', text }];
}

/**
 * OpenRouter (and any OpenAI-compatible chat with audio): send the audio inline
 * as `input_audio` to an audio-capable chat model and ask for the transcription
 * JSON. The chosen model MUST accept audio input (e.g. google/gemini-2.5-flash,
 * gpt-4o-audio-preview), else the provider returns a clear error.
 */
async function chatAudioTranscribe(blob, cleanMime, cfg) {
  const base = resolvedBase(cfg);
  const model = cfg.model || 'google/gemini-2.5-flash';
  const body = {
    model,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: TRANSCRIPTION_PROMPT + langHint(cfg.language) },
        { type: 'input_audio', input_audio: { data: await blobToBase64(blob), format: audioFormatForChat(cleanMime) } },
      ],
    }],
    response_format: { type: 'json_object' },
  };
  if (cfg.temperature != null) body.temperature = cfg.temperature;
  const resp = await httpJson('POST', `${base}/v1/chat/completions`,
    { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' }, body);
  return asSegments(extractJson(resp?.choices?.[0]?.message?.content));
}

/** Coerce a parsed transcription response into a segment array. */
function asSegments(parsed) {
  const segments = Array.isArray(parsed) ? parsed : parsed?.transcription;
  if (!Array.isArray(segments)) throw new AIError("Resposta de transcrição sem o array 'transcription'.");
  return segments;
}

// --- timestamp stitching for segmented transcription ------------------------
/** Parse "HH:MM:SS" / "MM:SS" / "SS" (optionally with .ms) into seconds. */
function parseTs(ts) {
  if (ts == null) return null;
  const s = String(ts).trim();
  if (!s) return null;
  const parts = s.split(':').map((p) => parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return null;
  let sec = 0;
  for (const p of parts) sec = sec * 60 + p;
  return sec;
}

/** Format seconds back into "HH:MM:SS". */
function fmtTs(sec) {
  const t = Math.max(0, Math.round(sec));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const p = (n) => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}`;
}

/**
 * Shift every start/end timestamp in a segment transcription by offsetSec, so
 * chunk transcriptions line up on a single meeting-wide timeline.
 */
export function shiftTranscript(segments, offsetSec) {
  const off = offsetSec || 0;
  if (!off) return segments || [];
  return (segments || []).map((seg) => {
    const out = { ...seg };
    const st = parseTs(seg.start);
    const en = parseTs(seg.end);
    if (st != null) out.start = fmtTs(st + off);
    if (en != null) out.end = fmtTs(en + off);
    return out;
  });
}

const UPLOAD_BASE = 'https://generativelanguage.googleapis.com/upload/v1beta/files';

/**
 * Upload audio via the Gemini resumable Files API (handles large / long audio).
 * Uses fetch because it must send the raw Blob body and read the returned
 * upload-URL response header — Google's API is CORS-enabled for API-key use.
 */
async function geminiFilesUpload(blob, mime, apiKey) {
  const key = encodeURIComponent(apiKey);
  // 1) Start resumable session.
  const start = await fetch(`${UPLOAD_BASE}?key=${key}`, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(blob.size),
      'X-Goog-Upload-Header-Content-Type': mime,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: 'dote-audio' } }),
  });
  if (!start.ok) throw new AIError(`Falha ao iniciar upload (${start.status}): ${(await start.text()).slice(0, 300)}`);
  const uploadUrl = start.headers.get('x-goog-upload-url');
  if (!uploadUrl) throw new AIError('Gemini não retornou a URL de upload (possível bloqueio de CORS).');

  // 2) Upload bytes + finalize.
  const up = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(blob.size),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
    },
    body: blob,
  });
  if (!up.ok) throw new AIError(`Falha no upload do áudio (${up.status}): ${(await up.text()).slice(0, 300)}`);
  let file = (await up.json()).file;

  // 3) Wait until the file is ACTIVE (server-side processing of the audio).
  let waited = 0;
  while (file && file.state === 'PROCESSING') {
    if (waited >= 600) throw new AIError('Tempo esgotado no processamento do áudio pelo Gemini.');
    await new Promise((r) => setTimeout(r, 3000));
    waited += 3;
    const g = await fetch(`${GEMINI_BASE}/${file.name}?key=${key}`);
    if (!g.ok) throw new AIError(`Falha ao verificar o arquivo (${g.status}).`);
    file = await g.json();
  }
  if (!file || file.state === 'FAILED') throw new AIError('Gemini falhou ao processar o áudio enviado.');
  return file;
}

// ---------------------------------------------------------------------------
// Minutes (transcription -> ata)
// ---------------------------------------------------------------------------
export async function generateMinutes(transcription, cfg) {
  requireKey(cfg);
  const transcriptText = JSON.stringify({ transcription }, null, 2);

  if (cfg.provider === PROVIDER_GEMINI) {
    const model = cfg.model || 'gemini-2.5-flash';
    const url = `${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    const genCfg = { response_mime_type: 'application/json' };
    if (cfg.temperature != null) genCfg.temperature = cfg.temperature;
    const resp = await httpJson('POST', url, { 'Content-Type': 'application/json' }, {
      contents: [{ parts: [{ text: MINUTES_PROMPT + langHint(cfg.language) + '\n\nTranscription:\n' + transcriptText }] }],
      generationConfig: genCfg,
    });
    return extractJson(resp?.candidates?.[0]?.content?.parts?.[0]?.text);
  }

  if (cfg.provider === PROVIDER_OPENAI || cfg.provider === PROVIDER_GROQ
      || cfg.provider === PROVIDER_OPENROUTER || cfg.provider === PROVIDER_CUSTOM) {
    const body = {
      model: cfg.model || (cfg.provider === PROVIDER_GROQ ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini'),
      messages: [
        { role: 'system', content: MINUTES_PROMPT + langHint(cfg.language) },
        { role: 'user', content: 'Transcription:\n' + transcriptText },
      ],
      response_format: { type: 'json_object' },
    };
    if (cfg.temperature != null) body.temperature = cfg.temperature;
    const resp = await httpJson('POST', `${resolvedBase(cfg)}/v1/chat/completions`,
      { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' }, body);
    return extractJson(resp?.choices?.[0]?.message?.content);
  }

  if (cfg.provider === PROVIDER_CLAUDE) {
    const body = {
      model: cfg.model || 'claude-3-5-sonnet-20241022',
      max_tokens: 4096,
      system: MINUTES_PROMPT + langHint(cfg.language),
      messages: [{ role: 'user', content: 'Transcription:\n' + transcriptText }],
    };
    if (cfg.temperature != null) body.temperature = cfg.temperature;
    const resp = await httpJson('POST', `${resolvedBase(cfg)}/v1/messages`,
      { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' }, body);
    return extractJson(resp?.content?.[0]?.text);
  }

  throw new AIError(`Provider desconhecido: ${cfg.provider}`);
}

// ---------------------------------------------------------------------------
// Model discovery — list the provider's available models for a valid API key
// ---------------------------------------------------------------------------
function dedupeSort(arr) {
  return [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/**
 * Fetch the list of model ids available for the given provider + key.
 * Returns string[]. Throws AIError on auth/network failure so the caller can
 * fall back to the manual model text field.
 */
export async function listModels(cfg) {
  requireKey(cfg);

  if (cfg.provider === PROVIDER_GEMINI) {
    const url = `${GEMINI_BASE}/models?key=${encodeURIComponent(cfg.apiKey)}&pageSize=1000`;
    const resp = await httpJson('GET', url, { 'Content-Type': 'application/json' });
    const models = (resp?.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''));
    return dedupeSort(models);
  }

  if (cfg.provider === PROVIDER_CLAUDE) {
    const resp = await httpJson('GET', `${resolvedBase(cfg)}/v1/models`, {
      'x-api-key': cfg.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
      'Content-Type': 'application/json',
    });
    return dedupeSort((resp?.data || []).map((m) => m.id));
  }

  // openai / openrouter / custom — OpenAI-compatible /v1/models
  const resp = await httpJson('GET', `${resolvedBase(cfg)}/v1/models`,
    { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' });
  let models = (resp?.data || []).map((m) => m.id);
  if (cfg.provider === PROVIDER_OPENAI) {
    // Keep chat/completions-capable models; drop embeddings/audio/image/etc.
    models = models.filter((id) =>
      /^(gpt|o[0-9]|chatgpt)/i.test(id)
      && !/(embedding|whisper|tts|audio|dall-e|moderation|realtime|image|transcribe|search|codex)/i.test(id));
  }
  return dedupeSort(models);
}

// ---------------------------------------------------------------------------
// Connectivity / auth test
// ---------------------------------------------------------------------------
export async function ping(cfg) {
  requireKey(cfg);
  if (cfg.provider === PROVIDER_GEMINI) {
    const model = cfg.model || 'gemini-2.5-flash';
    const url = `${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    await httpJson('POST', url, { 'Content-Type': 'application/json' },
      { contents: [{ parts: [{ text: 'ping' }] }] });
    return;
  }
  if (cfg.provider === PROVIDER_CLAUDE) {
    await httpJson('POST', `${resolvedBase(cfg)}/v1/messages`,
      { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      { model: cfg.model || 'claude-3-5-sonnet-20241022', max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] });
    return;
  }
  // openai / groq / openrouter / custom
  const pingModel = cfg.model || (cfg.provider === PROVIDER_GROQ ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini');
  await httpJson('POST', `${resolvedBase(cfg)}/v1/chat/completions`,
    { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
    { model: pingModel, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1 });
}
