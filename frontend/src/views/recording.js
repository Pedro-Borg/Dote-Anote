/** Live recording screen — records in ~10-min segments and transcribes each one
 *  live, as it closes, so meetings of any length work (no OOM, no output-limit
 *  truncation). Reuses the "Gravando..." mockup (timer + waveform). */
import { topBar, esc } from '../ui/shell.js';
import { navigate } from '../router.js';
import { startRecording, stopRecording, subscribeLevel, unsubscribeLevel } from '../recorder/index.js';
import { readSegmentBlob } from '../recorder/native-recorder.js';
import { createMeeting, updateMeeting } from '../api.js';
import { isNative } from '../config.js';
import { saveAudioSegment } from '../storage/localFiles.js';
import { getSttSettings, getAtaSettings, needsSttKey, needsAtaKey, providerLabel } from '../storage/providerSettings.js';
import { setMeetingMeta } from '../storage/meetingMeta.js';
import { transcribe, generateMinutes, shiftTranscript } from '../ai/localAI.js';

// Nominal segment length (matches the recorders). Used as a timestamp-offset
// fallback when a segment blob's real duration can't be measured.
const SEGMENT_SECONDS = 10 * 60;

/** Best-effort duration of an audio blob, in seconds (0 if unknown). */
function audioDurationSec(blob) {
  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(blob);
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

export async function render(root) {
  // Guard: transcription AND minutes providers each need an API key (full-local).
  const sttCfg = getSttSettings();
  const ataCfg = getAtaSettings();
  if (needsSttKey(sttCfg) || needsAtaKey(ataCfg)) {
    const missing = needsSttKey(sttCfg)
      ? `transcrição (${providerLabel(sttCfg.provider)})`
      : `ata (${providerLabel(ataCfg.provider)})`;
    root.innerHTML = `
      ${topBar()}
      <main class="max-w-xl mx-auto px-container-padding pt-16 text-center">
        <span class="material-symbols-outlined text-primary text-5xl">key_off</span>
        <h2 class="text-headline-md font-headline-md text-white uppercase tracking-tight mt-4 mb-2">API não configurada</h2>
        <p class="text-on-surface-variant mb-6">Configure a API Key de <span class="text-primary">${esc(missing)}</span> em Configurações › Artificial Intelligence antes de gravar.</p>
        <button id="to-settings" class="bg-[#ff1a1a] text-white px-6 py-3 rounded-lg font-bold uppercase tracking-widest">Abrir Configurações</button>
      </main>`;
    root.querySelector('#to-settings').addEventListener('click', () => navigate('#/settings'));
    return;
  }

  const defaultTitle = `Reunião ${new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`;

  root.innerHTML = `
    ${topBar({ pulse: true })}
    <main class="flex flex-col items-center justify-center px-6 pb-40 pt-6 min-h-[70vh]">
      <input id="title" value="${esc(defaultTitle)}"
        class="text-center bg-transparent border-b border-surface-container-highest focus:border-primary outline-none text-on-surface font-body-md py-2 mb-6 w-full max-w-xs" />

      <section class="text-center mb-8">
        <h2 id="timer" class="text-[72px] leading-none font-display-lg text-primary tracking-tighter">00:00</h2>
        <p class="font-label-sm text-label-sm text-on-secondary-container uppercase tracking-[0.2em] mt-3">SIGNAL PROCESSING ACTIVE</p>
      </section>

      <section id="waveform" class="w-full max-w-2xl h-40 flex items-center justify-center gap-1.5 mb-6"></section>

      <p id="seg-progress" class="text-primary text-label-sm font-label-sm uppercase tracking-widest mb-4 hidden"></p>

      <p id="hint" class="text-on-surface-variant text-body-md text-center max-w-xs mb-12">
        Gravando em blocos de 10 min — cada bloco é transcrito automaticamente durante a gravação. Pode minimizar o app; no Android continua em segundo plano.
      </p>

      <button id="stop" class="bg-[#ff0000] text-white px-12 py-4 rounded-lg font-bold uppercase tracking-widest flex items-center gap-3 active:scale-95 transition-transform shadow-[0_0_20px_rgba(255,0,0,0.4)]">
        <span class="material-symbols-outlined">stop</span> Terminar
      </button>
      <p id="error" class="text-error font-label-sm mt-6 hidden"></p>
    </main>

    <div id="overlay" class="fixed inset-0 bg-black/95 backdrop-blur-2xl z-[100] flex-col items-center justify-center hidden">
      <span class="material-symbols-outlined text-primary text-6xl animate-pulse-red">auto_awesome</span>
      <p id="overlay-text" class="text-primary font-label-sm uppercase tracking-widest mt-4">Finalizando...</p>
    </div>
  `;

  // --- Waveform bars (driven by the REAL mic level, not random) ---
  const wf = root.querySelector('#waveform');
  const bars = [];
  const BAR_COUNT = 45;
  for (let i = 0; i < BAR_COUNT; i++) {
    const b = document.createElement('div');
    b.className = 'waveform-bar w-1 bg-primary rounded-full shadow-[0_0_8px_rgba(255,0,0,0.4)] transition-[height] duration-75';
    b.style.height = '4%';
    wf.appendChild(b);
    bars.push(b);
  }
  // Scrolling level history: newest mic level enters at the right each tick, so
  // the waveform actually reacts to the voice instead of animating at random.
  const levels = new Array(BAR_COUNT).fill(0.04);
  let currentLevel = 0;
  subscribeLevel((lv) => { currentLevel = Number.isFinite(lv) ? lv : 0; });
  const wfInterval = setInterval(() => {
    levels.push(currentLevel);
    levels.shift();
    for (let i = 0; i < BAR_COUNT; i++) {
      bars[i].style.height = `${Math.max(4, Math.min(100, Math.round(levels[i] * 100)))}%`;
    }
  }, 60);

  // --- Timer ---
  let seconds = 0;
  const timerEl = root.querySelector('#timer');
  const timerInterval = setInterval(() => {
    seconds++;
    const m = String(Math.floor(seconds / 60)).padStart(2, '0');
    const s = String(seconds % 60).padStart(2, '0');
    timerEl.textContent = `${m}:${s}`;
  }, 1000);

  const errorEl = root.querySelector('#error');
  const showError = (msg) => { errorEl.textContent = msg; errorEl.classList.remove('hidden'); };

  const overlay = root.querySelector('#overlay');
  const overlayText = root.querySelector('#overlay-text');
  const showOverlay = (t) => {
    overlayText.textContent = t;
    overlay.classList.remove('hidden');
    overlay.classList.add('flex');
  };
  const segProgress = root.querySelector('#seg-progress');
  const showProgress = () => {
    if (transcribedCount + failedCount >= receivedCount && receivedCount === 0) return;
    segProgress.textContent = `Transcritos ${transcribedCount}/${receivedCount} bloco(s)`
      + (failedCount ? ` · ${failedCount} com erro` : '');
    segProgress.classList.remove('hidden');
  };

  // --- Live transcription state (sttCfg/ataCfg resolved in the guard above) ---
  let meetingId = null;
  const fullTranscript = [];
  let offsetSec = 0;
  let receivedCount = 0;      // segments handed to us
  let transcribedCount = 0;   // segments transcribed OK
  let failedCount = 0;        // segments that errored
  const processed = new Set(); // segment indices already enqueued
  const segErrors = [];
  let queue = Promise.resolve(); // serializes per-segment work in arrival order

  const handleSegment = async (seg) => {
    let blob;
    try {
      blob = await seg.getBlob();
    } catch (e) {
      failedCount++; segErrors.push(`bloco ${seg.index}: leitura falhou`); showProgress(); return;
    }
    if (!blob || !blob.size) { failedCount++; showProgress(); return; }

    // Persist the segment on-device (keep/open/delete) — best-effort.
    try {
      await saveAudioSegment(meetingId, {
        native: !!seg.native, index: seg.index, filename: seg.filename,
        mimeType: seg.mimeType, uri: seg.uri, path: seg.path, blob: seg.native ? undefined : blob,
      });
    } catch (_) { /* local persistence best-effort */ }

    // Advance the meeting-wide timeline by this segment's real duration.
    let dur = await audioDurationSec(blob);
    if (!dur || !Number.isFinite(dur)) dur = seg.last ? 0 : SEGMENT_SECONDS;

    try {
      const segs = await transcribe(blob, seg.mimeType, sttCfg);
      const shifted = shiftTranscript(segs, offsetSec);
      fullTranscript.push(...shifted);
      transcribedCount++;
      try {
        await updateMeeting(meetingId, { status: 'processing', transcription: fullTranscript.slice() });
      } catch (_) { /* keep going */ }
    } catch (e) {
      failedCount++;
      segErrors.push(`bloco ${seg.index}: ${String(e?.message || e).slice(0, 80)}`);
    } finally {
      offsetSec += dur;
      showProgress();
    }
  };

  const enqueueSegment = (seg) => {
    if (processed.has(seg.index)) return;
    processed.add(seg.index);
    receivedCount++;
    showProgress();
    queue = queue.then(() => handleSegment(seg));
  };

  // --- Start capture ---
  let started = false;
  try {
    const meeting = await createMeeting(root.querySelector('#title').value.trim() || defaultTitle);
    meetingId = meeting.id;
    await updateMeeting(meetingId, { status: 'recording' });
    try {
      setMeetingMeta(meetingId, {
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

    await startRecording((seg) => enqueueSegment(seg));
    started = true;
  } catch (e) {
    clearInterval(wfInterval);
    clearInterval(timerInterval);
    unsubscribeLevel();
    showError(`Não foi possível iniciar a gravação: ${e.message}. Verifique a permissão de microfone.`);
  }

  const stopBtn = root.querySelector('#stop');
  stopBtn.addEventListener('click', async () => {
    if (!started) { navigate('#/'); return; }
    stopBtn.disabled = true;
    clearInterval(wfInterval);
    clearInterval(timerInterval);
    unsubscribeLevel();
    showOverlay('Finalizando gravação...');

    try {
      const stopResult = await stopRecording();

      // Reconcile: make sure every segment the recorder reports gets processed,
      // even if a live "recordingSegment" event was missed (native event race).
      if (isNative && stopResult && Array.isArray(stopResult.segments)) {
        for (const s of stopResult.segments) {
          if (!processed.has(s.index)) {
            enqueueSegment({
              index: s.index, last: false, native: true,
              uri: s.uri, path: s.path, filename: s.filename,
              mimeType: stopResult.mimeType || 'audio/mp4',
              getBlob: () => readSegmentBlob(s.uri || s.path),
            });
          }
        }
      }

      showOverlay('Transcrevendo últimos blocos...');
      await queue; // wait for all per-segment transcription to finish

      const durationMs = (stopResult && stopResult.durationMs) || seconds * 1000;
      try { setMeetingMeta(meetingId, { durationMs }); } catch (_) { /* noop */ }

      // Pick up any title edited during the recording.
      const editedTitle = root.querySelector('#title')?.value.trim();
      if (editedTitle) { try { await updateMeeting(meetingId, { title: editedTitle }); } catch (_) { /* noop */ } }

      if (!fullTranscript.length) {
        const msg = segErrors.length ? segErrors.join(' | ') : 'Nenhum áudio transcrito.';
        await updateMeeting(meetingId, { status: 'failed', error: msg });
        navigate(`#/meeting/${meetingId}`);
        return;
      }

      showOverlay('Gerando ata...');
      let minutes = null;
      try {
        minutes = await generateMinutes(fullTranscript, ataCfg);
      } catch (minutesErr) {
        await updateMeeting(meetingId, {
          status: 'completed', transcription: fullTranscript, minutes: null,
          error: `Ata falhou: ${minutesErr.message}`,
        });
        navigate(`#/meeting/${meetingId}`);
        return;
      }

      const partialErr = failedCount ? `${failedCount} bloco(s) falharam: ${segErrors.join(' | ')}`.slice(0, 300) : null;
      await updateMeeting(meetingId, {
        status: 'completed', transcription: fullTranscript, minutes, error: partialErr,
      });
      navigate(`#/meeting/${meetingId}`);
    } catch (e) {
      if (meetingId) {
        try { await updateMeeting(meetingId, { status: 'failed', error: e.message }); } catch (_) { /* noop */ }
        navigate(`#/meeting/${meetingId}`);
      } else {
        overlay.classList.add('hidden');
        stopBtn.disabled = false;
        showError(`Falha inesperada: ${e.message}`);
      }
    }
  });

  // cleanup on leaving the route
  return () => {
    clearInterval(wfInterval);
    clearInterval(timerInterval);
    unsubscribeLevel();
  };
}
