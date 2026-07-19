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

function guessMime(name) {
  const ext = (name || '').toLowerCase().split('.').pop();
  const map = {
    m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mp3', mpeg: 'audio/mp3',
    wav: 'audio/wav', webm: 'audio/webm', ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac',
  };
  return map[ext] || 'audio/mp4';
}

/**
 * @param {File|Blob} file  the picked audio file
 * @param {object} cfg      provider settings
 * @param {(status:string)=>void} onStatus  progress callback
 * @returns {Promise<string>} the created meeting id (status completed|failed)
 */
export async function importAudioFile(file, cfg, onStatus = () => {}) {
  const rawName = file.name || 'Áudio importado';
  const title = rawName.replace(/\.[^.]+$/, '') || 'Áudio importado';
  const mimeType = file.type || guessMime(rawName);

  const meeting = await createMeeting(title);
  const id = meeting.id;

  try {
    setMeetingMeta(id, {
      provider: cfg.provider,
      providerLabel: providerLabel(cfg.provider),
      model: cfg.model || '',
      language: cfg.language,
      processedAt: new Date().toISOString(),
    });
  } catch (_) { /* best-effort */ }

  await updateMeeting(id, { status: 'processing' });

  try {
    if (file.size > SEGMENT_THRESHOLD) {
      await transcribeSegmented(id, file, mimeType, cfg, onStatus);
    } else {
      await transcribeSingle(id, file, mimeType, cfg, onStatus);
    }
  } catch (e) {
    await updateMeeting(id, { status: 'failed', error: String(e?.message || e).slice(0, 200) });
  }
  return id;
}

/** Small file: one inline transcription. */
async function transcribeSingle(id, file, mimeType, cfg, onStatus) {
  try {
    await saveAudioSegment(id, { native: false, index: 0, filename: file.name || 'import.m4a', mimeType, blob: file });
  } catch (_) { /* best-effort */ }

  onStatus('Transcrevendo áudio...');
  const transcription = await transcribe(file, mimeType, cfg);

  onStatus('Gerando ata...');
  let minutes = null;
  try {
    minutes = await generateMinutes(transcription, cfg);
  } catch (e) {
    await updateMeeting(id, { status: 'completed', transcription, minutes: null, error: `Ata falhou: ${e.message}` });
    return;
  }
  await updateMeeting(id, { status: 'completed', transcription, minutes, error: null });
}

/** Large file: split on-device, transcribe each chunk, stitch timeline. */
async function transcribeSegmented(id, file, mimeType, cfg, onStatus) {
  const segs = await segmentAudioFile(file, {
    segmentSec: SEGMENT_SECONDS,
    onStage: (t) => onStatus(t),
    onProgress: (r) => onStatus(`Dividindo o áudio... ${Math.round(r * 100)}%`),
  });

  const fullTranscript = [];
  const errors = [];
  const n = segs.length;

  for (let i = 0; i < n; i++) {
    const seg = segs[i];
    // Persist the chunk on-device for playback/export.
    try {
      await saveAudioSegment(id, {
        native: false, index: seg.index, filename: seg.filename, mimeType: seg.mimeType, blob: seg.blob,
      });
    } catch (_) { /* best-effort */ }

    onStatus(`Transcrevendo bloco ${i + 1}/${n}...`);
    try {
      const part = await transcribe(seg.blob, seg.mimeType, cfg);
      const shifted = shiftTranscript(part, seg.index * SEGMENT_SECONDS);
      fullTranscript.push(...shifted);
      // Incremental save so the detail screen fills in live.
      try { await updateMeeting(id, { status: 'processing', transcription: fullTranscript.slice() }); } catch (_) { /* noop */ }
    } catch (e) {
      errors.push(`bloco ${i + 1}: ${String(e?.message || e).slice(0, 80)}`);
    }
  }

  if (!fullTranscript.length) {
    throw new Error(errors.length ? errors.join(' | ') : 'Nenhum bloco transcrito.');
  }

  onStatus('Gerando ata...');
  let minutes = null;
  try {
    minutes = await generateMinutes(fullTranscript, cfg);
  } catch (e) {
    await updateMeeting(id, {
      status: 'completed', transcription: fullTranscript, minutes: null, error: `Ata falhou: ${e.message}`,
    });
    return;
  }

  const partialErr = errors.length ? `${errors.length} bloco(s) falharam: ${errors.join(' | ')}`.slice(0, 300) : null;
  await updateMeeting(id, { status: 'completed', transcription: fullTranscript, minutes, error: partialErr });
}
