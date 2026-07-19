/**
 * On-device audio segmentation with ffmpeg.wasm. Splits an imported audio File
 * into small, uniform ~10-minute chunks (mono 16 kHz AAC), so each can be
 * transcribed inline — exactly like live recording segments. This avoids both
 * the Gemini Files API (flaky in the WebView) and the single-request output
 * limit that truncates long transcriptions.
 *
 * ffmpeg is loaded lazily (its wasm is ~30 MB) only when a large file is
 * imported, so it never affects normal app startup.
 */
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';

// The single-thread core (js + 30 MB wasm) is shipped as static files under
// public/ffmpeg/ so it works offline in the Capacitor WebView. Resolve them
// relative to the current document (handles Vite base './' and file:// alike),
// then load via same-origin blob URLs so the ffmpeg worker can import them.
function ffmpegAssetUrl(name) {
  return new URL(`ffmpeg/${name}`, document.baseURI).href;
}

let ffmpegPromise = null;

async function getFFmpeg(onLog) {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const ff = new FFmpeg();
      if (onLog) ff.on('log', ({ message }) => onLog(message));
      await ff.load({
        coreURL: await toBlobURL(ffmpegAssetUrl('ffmpeg-core.js'), 'text/javascript'),
        wasmURL: await toBlobURL(ffmpegAssetUrl('ffmpeg-core.wasm'), 'application/wasm'),
      });
      return ff;
    })().catch((e) => { ffmpegPromise = null; throw e; });
  }
  return ffmpegPromise;
}

/** True once ffmpeg has been requested (used only for messaging). */
export function ffmpegPrimed() {
  return !!ffmpegPromise;
}

/**
 * Split an audio File into ~segmentSec chunks on-device.
 * Re-encodes to mono 16 kHz AAC (small, uniform, ideal for ASR).
 *
 * @param {File|Blob} file
 * @param {object} opts { segmentSec=600, onProgress(ratio 0..1), onStage(text) }
 * @returns {Promise<Array<{blob:Blob, index:number, mimeType:string, filename:string}>>}
 */
export async function segmentAudioFile(file, opts = {}) {
  const segmentSec = opts.segmentSec || 600;
  const onProgress = opts.onProgress || (() => {});
  const onStage = opts.onStage || (() => {});

  onStage('Carregando conversor...');
  const ff = await getFFmpeg();

  ff.on('progress', ({ progress }) => {
    if (typeof progress === 'number' && progress >= 0 && progress <= 1) onProgress(progress);
  });

  const inName = 'input.dat';
  onStage('Lendo arquivo...');
  await ff.writeFile(inName, await fetchFile(file));

  onStage('Dividindo o áudio em blocos...');
  // -vn: ignore any cover art / video. Re-encode to mono 16 kHz AAC and cut into
  // fixed-length segments in a single streaming pass (low peak memory).
  await ff.exec([
    '-i', inName,
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-c:a', 'aac',
    '-b:a', '48k',
    '-f', 'segment',
    '-segment_time', String(segmentSec),
    '-reset_timestamps', '1',
    'seg%03d.m4a',
  ]);

  // Free the input to reclaim memory before reading segments back out.
  try { await ff.deleteFile(inName); } catch (_) { /* noop */ }

  const entries = await ff.listDir('/');
  const names = entries
    .filter((e) => !e.isDir && /^seg\d+\.m4a$/.test(e.name))
    .map((e) => e.name)
    .sort();

  if (!names.length) throw new Error('Falha ao dividir o áudio (nenhum bloco gerado).');

  const segments = [];
  for (let i = 0; i < names.length; i++) {
    const data = await ff.readFile(names[i]); // Uint8Array
    segments.push({
      blob: new Blob([data], { type: 'audio/mp4' }),
      index: i,
      mimeType: 'audio/mp4',
      filename: names[i],
    });
    try { await ff.deleteFile(names[i]); } catch (_) { /* noop */ }
  }
  return segments;
}
