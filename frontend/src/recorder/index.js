/**
 * Unified recorder facade.
 *  - Inside Capacitor (Android): native Foreground Service recorder (background-safe).
 *  - In the browser: MediaRecorder fallback.
 *
 * stopRecording() always resolves to an object usable by getRecordingBlob().
 */
import { isNative } from '../config.js';
import * as web from './web-recorder.js';
import * as native from './native-recorder.js';

export async function startRecording() {
  return isNative ? native.start() : web.start();
}

export async function stopRecording() {
  return isNative ? native.stop() : web.stop();
}

export async function isRecording() {
  return isNative ? native.isRecording() : web.isRecording();
}

/** Normalize the stop() result into { blob, filename, mimeType }. */
export async function getRecordingBlob(result) {
  if (result.blob) {
    return { blob: result.blob, filename: result.filename, mimeType: result.mimeType };
  }
  const blob = await native.toBlob(result);
  return { blob, filename: result.filename, mimeType: result.mimeType };
}
