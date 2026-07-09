import { Capacitor } from '@capacitor/core';

export const isNative = Capacitor.isNativePlatform();
export const platform = Capacitor.getPlatform(); // 'web' | 'android' | 'ios'

const STORAGE_KEY = 'ata_ia_backend_url';

/**
 * Backend base URL resolution (highest priority first):
 *   1. Runtime override set in the in-app Settings screen (localStorage).
 *   2. VITE_API_BASE build-time env var.
 *   3. Smart default: emulator -> 10.0.2.2, web -> localhost.
 * The physical-device case is handled by (1): the user types the LAN URL in Settings.
 */
export function getDefaultApiBase() {
  const fromEnv = import.meta.env.VITE_API_BASE;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim().replace(/\/$/, '');
  if (platform === 'android') return 'http://10.0.2.2:8000';
  return 'http://localhost:8000';
}

/** User-configured override from the Settings screen, or '' when unset. */
export function getBackendUrlOverride() {
  try {
    return (localStorage.getItem(STORAGE_KEY) || '').trim();
  } catch (_) {
    return '';
  }
}

/** The effective base URL used for every API call. */
export function getApiBase() {
  return getBackendUrlOverride() || getDefaultApiBase();
}

/** Persist (or clear, when empty) the backend URL override. Returns the cleaned value. */
export function setBackendUrl(url) {
  const clean = (url || '').trim().replace(/\/$/, '');
  try {
    if (clean) localStorage.setItem(STORAGE_KEY, clean);
    else localStorage.removeItem(STORAGE_KEY);
  } catch (_) { /* storage unavailable */ }
  return clean;
}
