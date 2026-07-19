/**
 * Unified recorder facade.
 *  - Inside Capacitor (Android): native Foreground Service recorder (background-safe).
 *  - In the browser: MediaRecorder fallback.
 *
 * Both record into ~10-minute segments. startRecording(onSegment) invokes the
 * callback with each finished segment as it closes, so the app can transcribe
 * live. Segment payload (uniform across platforms):
 *   { index, last, native, mimeType, filename, path?, uri?, getBlob() }
 */
import { isNative } from '../config.js';
import * as web from './web-recorder.js';
import * as native from './native-recorder.js';

let nativeSegHandle = null;

export async function startRecording(onSegment) {
  if (isNative) {
    nativeSegHandle = await native.addSegmentListener((ev) => {
      onSegment({
        index: ev.index,
        last: ev.last,
        native: true,
        path: ev.path,
        uri: ev.uri,
        mimeType: ev.mimeType,
        filename: ev.filename,
        getBlob: () => native.readSegmentBlob(ev.uri || ev.path),
      });
    });
    return native.start();
  }
  web.onSegment((seg) => {
    onSegment({
      index: seg.index,
      last: seg.last,
      native: false,
      mimeType: seg.mimeType,
      filename: seg.filename,
      blob: seg.blob,
      getBlob: async () => seg.blob,
    });
  });
  return web.start();
}

export async function stopRecording() {
  if (isNative) {
    const r = await native.stop();
    if (nativeSegHandle) {
      try { await nativeSegHandle.remove(); } catch (_) { /* noop */ }
      nativeSegHandle = null;
    }
    return r; // { segments:[{path,uri,index,filename}], mimeType, durationMs }
  }
  return web.stop(); // { mimeType, durationMs }
}

export async function isRecording() {
  return isNative ? native.isRecording() : web.isRecording();
}
