/**
 * Transcription/AI provider settings, stored locally on the device.
 *
 * SECURITY: the API key is obfuscated at rest (not plaintext in localStorage),
 * masked in the UI, never written to logs, and sent only to the user's own
 * backend which forwards it to the selected provider.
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

const DEFAULTS = {
  provider: PROVIDER_GEMINI,
  apiKey: '',
  baseUrl: '',
  model: '',
  temperature: 0.7,
  language: 'auto',
};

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

/** Current settings, always a full object (defaults filled in). */
export function getProviderSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    const temp = typeof raw.temperature === 'number' ? raw.temperature : DEFAULTS.temperature;
    return {
      provider: raw.provider || DEFAULTS.provider,
      apiKey: raw.apiKeyEnc ? deobfuscate(raw.apiKeyEnc) : '',
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : '',
      model: typeof raw.model === 'string' ? raw.model : '',
      temperature: Math.min(2, Math.max(0, temp)),
      language: LANGUAGES.some((l) => l.id === raw.language) ? raw.language : DEFAULTS.language,
    };
  } catch (_) {
    return { ...DEFAULTS };
  }
}

/** Persist settings (partial merge). Returns the stored object. */
export function setProviderSettings(patch) {
  const next = { ...getProviderSettings(), ...patch };
  next.provider = PROVIDERS.some((p) => p.id === next.provider) ? next.provider : PROVIDER_GEMINI;
  const stored = {
    provider: next.provider,
    apiKeyEnc: obfuscate(next.apiKey || ''),
    baseUrl: next.baseUrl || '',
    model: next.model || '',
    temperature: Math.min(2, Math.max(0, Number(next.temperature) || 0)),
    language: next.language || 'auto',
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(stored));
  } catch (_) { /* storage unavailable */ }
  return next;
}

/** Payload sent to the backend (snake_case matching ProviderSettingsIn). */
export function toRequestPayload(s = getProviderSettings()) {
  return {
    provider: s.provider,
    api_key: s.apiKey,
    base_url: s.baseUrl,
    model: s.model,
    temperature: s.temperature,
    language: s.language,
  };
}

/**
 * True when no API key is configured. In full-local mode every provider needs
 * the user's own key (there is no backend to fall back to).
 */
export function needsApiKey(s = getProviderSettings()) {
  return !s.apiKey.trim();
}

/** True when the app has a usable AI config (own key, or Gemini default). */
export function isAiConfigured(s = getProviderSettings()) {
  return !needsApiKey(s);
}

export function providerLabel(id) {
  return (PROVIDERS.find((p) => p.id === id) || {}).label || id;
}

export function languageLabel(id) {
  return (LANGUAGES.find((l) => l.id === id) || {}).label || id;
}

/**
 * A friendly "Provider + model" display name for the Home screen indicator,
 * e.g. "Google Gemini", "OpenAI GPT-4.1", "Claude Sonnet".
 */
export function activeProviderDisplay(s = getProviderSettings()) {
  const base = providerLabel(s.provider);
  return s.model ? `${base} · ${s.model}` : base;
}
