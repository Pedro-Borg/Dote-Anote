/**
 * Bridge to the custom Android Capacitor plugin "Recording" (Kotlin).
 * The plugin runs a Foreground Service so recording survives minimize / screen-off.
 *
 * Plugin methods (see android/.../recording/RecordingPlugin.kt):
 *   startRecording()        -> { status }
 *   stopRecording()         -> { path, uri, mimeType, durationMs }
 *   getRecordingStatus()    -> { recording: boolean, durationMs, path }
 *   getLastRecordingFile()  -> { path, uri }
 */
import { registerPlugin, Capacitor } from '@capacitor/core';

const Recording = registerPlugin('Recording');

export async function start() {
  return Recording.startRecording();
}

export async function stop() {
  const r = await Recording.stopRecording();
  const uri = r.uri || (r.path ? `file://${r.path}` : null);
  const filename = (r.path || 'recording.m4a').split('/').pop();
  return {
    // native returns a file path/uri instead of a blob; converted lazily on upload
    path: r.path,
    uri,
    mimeType: r.mimeType || 'audio/mp4',
    filename,
    durationMs: r.durationMs || 0,
  };
}

export async function isRecording() {
  const s = await Recording.getRecordingStatus();
  return !!s.recording;
}

export async function getStatus() {
  return Recording.getRecordingStatus();
}

export async function getLastFile() {
  return Recording.getLastRecordingFile();
}

/** Turn a native file path/uri into a Blob the FormData upload can send. */
export async function toBlob(result) {
  const src = Capacitor.convertFileSrc(result.uri || result.path);
  const resp = await fetch(src);
  return resp.blob();
}
