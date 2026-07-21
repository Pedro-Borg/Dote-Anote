/**
 * Transcription/AI provider settings, stored locally on the device.
 *
 * Two INDEPENDENT provider configs are kept so you can transcribe with a fast,
 * cheap model (e.g. Groq Whisper) and formalize the minutes with a stronger one
 * (e.g. Claude / GPT / Gemini):
 *   - stt : audio -> text  (transcription)
 *   - ata : text  -> ata   (minutes)
 * The transcription language is shared between both.
 *
 * SECURITY: each API key is obfuscated at rest (not plaintext in localStorage),
 * masked in the UI, never written to logs, and sent only to the selected provider.
 */
const KEY = 'dote_provider_settings';

export const PROVIDER_GEMINI = 'gemini';
export const PROVIDER_OPENAI = 'openai';
export const PROVIDER_GROQ = 'groq';
export const PROVIDER_CLAUDE = 'claude';
export const PROVIDER_OPENROUTER = 'openrouter';
export const PROVIDER_CUSTOM = 'custom';

export const PROVIDERS = [
  { id: PROVIDER_GEMINI, label: 'Google Gemini' },
  { id: PROVIDER_OPENAI, label: 'OpenAI GPT' },
  { id: PROVIDER_GROQ, label: 'Groq (Whisper)' },
  { id: PROVIDER_CLAUDE, label: 'Claude' },
  { id: PROVIDER_OPENROUTER, label: 'OpenRouter' },
  { id: PROVIDER_CUSTOM, label: 'Custom API' },
];

/**
 * Providers able to transcribe audio (speech -> text) on-device. Everyone
 * except Claude, which has no audio input and can only generate the minutes
 * from an existing transcription.
 *   - gemini             : native audio in generateContent
 *   - openai/groq/custom : Whisper via /v1/audio/transcriptions (multipart)
 *   - openrouter         : audio-capable chat model via input_audio
 */
export const STT_PROVIDERS = new Set([
  PROVIDER_GEMINI, PROVIDER_OPENAI, PROVIDER_GROQ, PROVIDER_OPENROUTER, PROVIDER_CUSTOM,
]);

/** Providers offered in the transcription picker (Claude can't transcribe). */
export const STT_PROVIDER_LIST = PROVIDERS.filter((p) => STT_PROVIDERS.has(p.id));

/** True when the provider can transcribe audio itself. */
export function canTranscribe(provider) {
  return STT_PROVIDERS.has(provider);
}

export const LANGUAGES = [
  { id: 'auto', label: 'Automático' },
  { id: 'pt', label: 'Português' },
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Español' },
];

const DEFAULT_LANGUAGE = 'auto';
const STT_DEFAULTS = { provider: PROVIDER_GEMINI, apiKey: '', baseUrl: '', model: '' };
const ATA_DEFAULTS = { provider: PROVIDER_GEMINI, apiKey: '', baseUrl: '', model: '', temperature: 0.7 };

// --- light at-rest obfuscation (XOR + base64). Not strong crypto; keeps the
//     key out of plaintext in localStorage / devtools. ------------------------
const SALT = 'dote-anote-v1';
function obfuscate(str) {
  if (!str) return '';
  let out = '';
  for (let i = 0; i < str.length; i++) {
    out += String.fromCharCode(str.charCodeAt(i) ^ SALT.charCodeAt(i % SALT.length));
  }
  try { return btoa(unescape(encodeURIComponent(out))); } catch (_) { return ''; }
}
function deobfuscate(b64) {
  if (!b64) return '';
  let raw;
  try { raw = decodeURIComponent(escape(atob(b64))); } catch (_) { return ''; }
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    out += String.fromCharCode(raw.charCodeAt(i) ^ SALT.charCodeAt(i % SALT.length));
  }
  return out;
}

// --- storage plumbing -------------------------------------------------------
function readRaw() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }
  catch (_) { return {}; }
}

function writeRaw(raw) {
  try { localStorage.setItem(KEY, JSON.stringify(raw)); } catch (_) { /* storage unavailable */ }
}

/**
 * Normalize storage to the { language, stt, ata } shape. Migrates the previous
 * single-config flat shape ({ provider, apiKeyEnc, baseUrl, model, temperature,
 * language }) by seeding BOTH sections from it, so upgrading users keep working
 * with the same provider for transcription and minutes until they change one.
 */
function normalizeRaw(raw) {
  if (raw && (raw.stt || raw.ata)) return raw; // already dual-config
  const flat = raw || {};
  const shared = { provider: flat.provider, apiKeyEnc: flat.apiKeyEnc, baseUrl: flat.baseUrl, model: flat.model };
  return {
    language: flat.language || DEFAULT_LANGUAGE,
    stt: { ...shared },
    ata: { ...shared, temperature: flat.temperature },
  };
}

function decodeSection(sec, defaults, language) {
  const s = sec || {};
  const out = {
    provider: PROVIDERS.some((p) => p.id === s.provider) ? s.provider : defaults.provider,
    apiKey: s.apiKeyEnc ? deobfuscate(s.apiKeyEnc) : '',
    baseUrl: typeof s.baseUrl === 'string' ? s.baseUrl : '',
    model: typeof s.model === 'string' ? s.model : '',
    language,
  };
  if ('temperature' in defaults) {
    const t = typeof s.temperature === 'number' ? s.temperature : defaults.temperature;
    out.temperature = Math.min(2, Math.max(0, t));
  }
  return out;
}

function encodeSection(current, patch, includeTemp) {
  const next = { ...current, ...patch };
  const stored = {
    provider: PROVIDERS.some((p) => p.id === next.provider) ? next.provider : PROVIDER_GEMINI,
    apiKeyEnc: obfuscate(next.apiKey || ''),
    baseUrl: next.baseUrl || '',
    model: next.model || '',
  };
  if (includeTemp) stored.temperature = Math.min(2, Math.max(0, Number(next.temperature) || 0));
  return stored;
}

// --- shared language --------------------------------------------------------
export function getLanguage() {
  const raw = normalizeRaw(readRaw());
  return LANGUAGES.some((l) => l.id === raw.language) ? raw.language : DEFAULT_LANGUAGE;
}

export function setLanguage(lang) {
  const raw = normalizeRaw(readRaw());
  raw.language = LANGUAGES.some((l) => l.id === lang) ? lang : DEFAULT_LANGUAGE;
  writeRaw(raw);
  return raw.language;
}

// --- transcription (STT) config ---------------------------------------------
export function getSttSettings() {
  const raw = normalizeRaw(readRaw());
  return decodeSection(raw.stt, STT_DEFAULTS, getLanguage());
}

export function setSttSettings(patch) {
  const raw = normalizeRaw(readRaw());
  raw.stt = encodeSection(getSttSettings(), patch, false);
  if (patch.language) raw.language = patch.language;
  writeRaw(raw);
  return getSttSettings();
}

// --- minutes (Ata) config ---------------------------------------------------
export function getAtaSettings() {
  const raw = normalizeRaw(readRaw());
  return decodeSection(raw.ata, ATA_DEFAULTS, getLanguage());
}

export function setAtaSettings(patch) {
  const raw = normalizeRaw(readRaw());
  raw.ata = encodeSection(getAtaSettings(), patch, true);
  if (patch.language) raw.language = patch.language;
  writeRaw(raw);
  return getAtaSettings();
}

// --- guards -----------------------------------------------------------------
export function needsSttKey(s = getSttSettings()) {
  return !s.apiKey.trim();
}

export function needsAtaKey(s = getAtaSettings()) {
  return !s.apiKey.trim();
}

/** True when BOTH the transcription and the minutes provider have a key. */
export function isAiConfigured() {
  return !needsSttKey() && !needsAtaKey();
}

export function providerLabel(id) {
  return (PROVIDERS.find((p) => p.id === id) || {}).label || id;
}

export function languageLabel(id) {
  return (LANGUAGES.find((l) => l.id === id) || {}).label || id;
}

/**
 * Friendly "STT -> Ata" display for the Home indicator, e.g. "Groq → Claude",
 * collapsing to a single name when the same provider does both.
 */
export function activeProviderDisplay() {
  const stt = getSttSettings();
  const ata = getAtaSettings();
  if (stt.provider === ata.provider) {
    return ata.model ? `${providerLabel(ata.provider)} · ${ata.model}` : providerLabel(ata.provider);
  }
  return `${providerLabel(stt.provider)} → ${providerLabel(ata.provider)}`;
}
