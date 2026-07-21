/**
 * Import an existing audio file and transcribe it (device -> provider directly,
 * full-local). Small files (<= inline limit) are transcribed in one shot. Large
 * files are split on-device with ffmpeg.wasm into ~10-minute chunks, each
 * transcribed inline and stitched on a single timeline — so imports of any
 * length work without OOM or the single-request output-limit truncation.
 */
import { createMeeting, updateMeeting } from '../api.js';
import { saveAudioSegment } from '../storage/localFiles.js';
import { setMeetingMeta } from '../storage/meetingMeta.js';
import { providerLabel } from '../storage/providerSettings.js';
import { transcribe, generateMinutes, shiftTranscript } from '../ai/localAI.js';
import { segmentAudioFile } from './ffmpegSegment.js';

// Files at/under this size go inline (one request). Larger files are segmented.
const SEGMENT_THRESHOLD = 15 * 1024 * 1024; // 15 MB
const SEGMENT_SECONDS = 10 * 60;            // must match ffmpegSegment segment_time
// How many chunk transcriptions run at once. Kept low to stay under the
// provider's requests-per-minute limit while still cutting wall-clock ~3x.
const CONCURRENCY = 3;

function guessMime(name) {
  const ext = (name || '').toLowerCase().split('.').pop();
  const map = {
    m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mp3', mpeg: 'audio/mp3',
    wav: 'audio/wav', webm: 'audio/webm', ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac',
  };
  return map[ext] || 'audio/mp4';
}

/** Best-effort duration of an audio file, in seconds (0 if unknown). */
function audioDurationSec(file) {
  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(file);
      const a = new Audio();
      a.preload = 'metadata';
      a.onloadedmetadata = () => {
        const d = a.duration;
        URL.revokeObjectURL(url);
        resolve(Number.isFinite(d) && d > 0 ? d : 0);
      };
      a.onerror = () => { URL.revokeObjectURL(url); resolve(0); };
      a.src = url;
    } catch (_) { resolve(0); }
  });
}

/**
 * @param {File|Blob} file  the picked audio file
 * @param {object} sttCfg   transcription (audio -> text) provider settings
 * @param {object} ataCfg   minutes (text -> ata) provider settings
 * @param {(status:string)=>void} onStatus  progress callback
 * @returns {Promise<{id:string, done:Promise<void>}>} the created meeting id
 *          (available immediately) plus a promise that settles when the
 *          detached transcription finishes.
 */
export async function importAudioFile(file, sttCfg, ataCfg, onStatus = () => {}) {
  const rawName = file.name || 'Áudio importado';
  const title = rawName.replace(/\.[^.]+$/, '') || 'Áudio importado';
  const mimeType = file.type || guessMime(rawName);

  const meeting = await createMeeting(title);
  const id = meeting.id;

  try {
    setMeetingMeta(id, {
      provider: sttCfg.provider,
      providerLabel: providerLabel(sttCfg.provider),
      model: sttCfg.model || '',
      ataProvider: ataCfg.provider,
      ataProviderLabel: providerLabel(ataCfg.provider),
      ataModel: ataCfg.model || '',
      language: sttCfg.language,
      processedAt: new Date().toISOString(),
    });
  } catch (_) { /* best-effort */ }

  await updateMeeting(id, { status: 'processing' });

  // Run the heavy transcription detached so the caller can navigate away
  // immediately; the detail screen fills in live via its 3s status poll.
  const done = (async () => {
    try {
      // Segment on EITHER size or duration: a long meeting can be a small file
      // (compressed mp3/m4a) and would otherwise be sent as one block — which
      // truncates long transcriptions and skips the timeline stitching.
      const durationSec = await audioDurationSec(file);
      const longBySize = file.size > SEGMENT_THRESHOLD;
      const longByDuration = durationSec > SEGMENT_SECONDS; // > ~10 min
      if (longBySize || longByDuration) {
        try {
          await transcribeSegmented(id, file, mimeType, sttCfg, ataCfg, onStatus);
        } catch (segErr) {
          // ffmpeg.wasm can fail on some devices; fall back to a single request
          // so the import still yields a transcription instead of hard-failing.
          onStatus('Divisão indisponível — transcrevendo o arquivo inteiro...');
          await transcribeSingle(id, file, mimeType, sttCfg, ataCfg, onStatus);
        }
      } else {
        await transcribeSingle(id, file, mimeType, sttCfg, ataCfg, onStatus);
      }
    } catch (e) {
      await updateMeeting(id, { status: 'failed', error: String(e?.message || e).slice(0, 200) });
    }
  })();

  return { id, done };
}

/** Small file: one inline transcription. */
async function transcribeSingle(id, file, mimeType, sttCfg, ataCfg, onStatus) {
  try {
    await saveAudioSegment(id, { native: false, index: 0, filename: file.name || 'import.m4a', mimeType, blob: file });
  } catch (_) { /* best-effort */ }

  onStatus('Transcrevendo áudio...');
  const transcription = await transcribe(file, mimeType, sttCfg);

  onStatus('Gerando ata...');
  let minutes = null;
  try {
    minutes = await generateMinutes(transcription, ataCfg);
  } catch (e) {
    await updateMeeting(id, { status: 'completed', transcription, minutes: null, error: `Ata falhou: ${e.message}` });
    return;
  }
  await updateMeeting(id, { status: 'completed', transcription, minutes, error: null });
}

/** Large file: split on-device, transcribe chunks in parallel, stitch timeline. */
async function transcribeSegmented(id, file, mimeType, sttCfg, ataCfg, onStatus) {
  const segs = await segmentAudioFile(file, {
    segmentSec: SEGMENT_SECONDS,
    onStage: (t) => onStatus(t),
    onProgress: (r) => onStatus(`Dividindo o áudio... ${Math.round(r * 100)}%`),
  });

  const n = segs.length;
  const parts = new Array(n).fill(null); // per-index transcript arrays (kept in order)
  const errors = [];
  let done = 0;

  // Persist every chunk on-device for playback/export (best-effort, concurrent).
  await Promise.all(segs.map((seg) => saveAudioSegment(id, {
    native: false, index: seg.index, filename: seg.filename, mimeType: seg.mimeType, blob: seg.blob,
  }).catch(() => { /* best-effort */ })));

  onStatus(`Transcrevendo ${n} blocos...`);
  // parts is index-ordered, so flattening always yields a correct timeline even
  // while chunks finish out of order.
  const stitch = () => parts.flatMap((p) => p || []);

  async function runOne(seg) {
    try {
      const part = await transcribe(seg.blob, seg.mimeType, sttCfg);
      parts[seg.index] = shiftTranscript(part, seg.index * SEGMENT_SECONDS);
    } catch (e) {
      parts[seg.index] = [];
      errors.push(`bloco ${seg.index + 1}: ${String(e?.message || e).slice(0, 80)}`);
    } finally {
      done++;
      onStatus(`Transcrevendo... ${done}/${n} blocos`);
      // Incremental, ordered save so the detail screen fills in live.
      try { await updateMeeting(id, { status: 'processing', transcription: stitch() }); } catch (_) { /* noop */ }
    }
  }

  // Bounded-concurrency pool: CONCURRENCY workers drain a shared queue.
  const queue = segs.slice();
  const runners = Array.from({ length: Math.min(CONCURRENCY, n) }, async () => {
    while (queue.length) await runOne(queue.shift());
  });
  await Promise.all(runners);

  const fullTranscript = stitch();
  if (!fullTranscript.length) {
    throw new Error(errors.length ? errors.join(' | ') : 'Nenhum bloco transcrito.');
  }

  onStatus('Gerando ata...');
  let minutes = null;
  try {
    minutes = await generateMinutes(fullTranscript, ataCfg);
  } catch (e) {
    await updateMeeting(id, {
      status: 'completed', transcription: fullTranscript, minutes: null, error: `Ata falhou: ${e.message}`,
    });
    return;
  }

  const partialErr = errors.length ? `${errors.length} bloco(s) falharam: ${errors.join(' | ')}`.slice(0, 300) : null;
  await updateMeeting(id, { status: 'completed', transcription: fullTranscript, minutes, error: partialErr });
}
