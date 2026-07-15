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
  PROVIDER_GEMINI, PROVIDER_OPENAI, PROVIDER_OPENROUTER, PROVIDER_CLAUDE, PROVIDER_CUSTOM,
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
  [PROVIDER_CLAUDE]: 'https://api.anthropic.com',
  [PROVIDER_OPENROUTER]: 'https://openrouter.ai/api',
};

function resolvedBase(cfg) {
  if (cfg.baseUrl) return cfg.baseUrl.replace(/\/$/, '');
  const b = DEFAULT_BASE[cfg.provider];
  if (!b) throw new AIError('Base URL é obrigatória para o provider Custom.');
  return b;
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
  if (cfg.provider !== PROVIDER_GEMINI) {
    throw new AIError('Transcrição on-device disponível apenas com Google Gemini. Selecione Gemini em Configurações (os demais provedores geram a ata a partir de uma transcrição).');
  }
  if (!blob) throw new AIError('Áudio indisponível para transcrição.');
  const model = cfg.model || 'gemini-2.5-flash';
  const cleanMime = normalizeAudioMime(mime);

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
  const parsed = extractJson(text);
  const segments = Array.isArray(parsed) ? parsed : parsed.transcription;
  if (!Array.isArray(segments)) throw new AIError("Resposta de transcrição sem o array 'transcription'.");
  return segments;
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

  if (cfg.provider === PROVIDER_OPENAI || cfg.provider === PROVIDER_OPENROUTER || cfg.provider === PROVIDER_CUSTOM) {
    const body = {
      model: cfg.model || 'gpt-4o-mini',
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
  // openai / openrouter / custom
  await httpJson('POST', `${resolvedBase(cfg)}/v1/chat/completions`,
    { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
    { model: cfg.model || 'gpt-4o-mini', messages: [{ role: 'user', content: 'ping' }], max_tokens: 1 });
}
