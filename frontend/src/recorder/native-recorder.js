/**
 * Bridge to the custom Android Capacitor plugin "Recording" (Java).
 * The plugin runs a Foreground Service so recording survives minimize / screen-off,
 * and splits long meetings into ~10-minute segments.
 *
 * Plugin methods (see android/.../recording/RecordingPlugin.java):
 *   startRecording()        -> { status }
 *   stopRecording()         -> { segments:[{path,uri,index}], mimeType, durationMs }
 *   getRecordingStatus()    -> { recording, durationMs, path }
 *   getSegments()           -> { segments:[{path,uri,index}] }
 *   getLastRecordingFile()  -> { path, uri }
 *
 * Events:
 *   "recordingSegment" -> { path, uri, index, last, mimeType } fired as each
 *   segment file finalizes, so the app can transcribe it live.
 */
import { registerPlugin, Capacitor } from '@capacitor/core';

const Recording = registerPlugin('Recording');

function normSegment(s) {
  const uri = s.uri || (s.path ? `file://${s.path}` : null);
  const filename = (s.path || `segment-${s.index || 0}.m4a`).split('/').pop();
  return { path: s.path, uri, index: s.index || 0, filename };
}

export async function start() {
  return Recording.startRecording();
}

export async function stop() {
  const r = await Recording.stopRecording();
  return {
    segments: (r.segments || []).map(normSegment),
    mimeType: r.mimeType || 'audio/mp4',
    durationMs: r.durationMs || 0,
  };
}

/** Subscribe to live segment-finished events. Returns a handle with .remove(). */
export async function addSegmentListener(cb) {
  return Recording.addListener('recordingSegment', (ev) => cb({
    ...normSegment(ev),
    last: !!ev.last,
    mimeType: ev.mimeType || 'audio/mp4',
  }));
}

/**
 * Subscribe to live mic level events (0..1), emitted by the service from
 * MediaRecorder.getMaxAmplitude(). Returns a handle with .remove().
 */
export async function subscribeAmplitude(cb) {
  return Recording.addListener('recordingAmplitude', (ev) => cb(Number(ev.level) || 0));
}

export async function isRecording() {
  const s = await Recording.getRecordingStatus();
  return !!s.recording;
}

export async function getStatus() {
  return Recording.getRecordingStatus();
}

export async function getSegments() {
  const r = await Recording.getSegments();
  return (r.segments || []).map(normSegment);
}

export async function getLastFile() {
  return Recording.getLastRecordingFile();
}

/**
 * Turn a native segment file path/uri into a Blob. Segments are small (~3.6 MB
 * for 10 minutes), so this never risks the OOM that loading a whole long
 * recording would.
 */
export async function readSegmentBlob(uriOrPath) {
  const src = Capacitor.convertFileSrc(uriOrPath);
  const resp = await fetch(src);
  return resp.blob();
}
