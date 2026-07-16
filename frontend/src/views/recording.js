/** Live recording screen — reuses the "Gravando..." mockup (timer + waveform). */
import { topBar, esc } from '../ui/shell.js';
import { navigate } from '../router.js';
import { startRecording, stopRecording, getRecordingBlob } from '../recorder/index.js';
import { createMeeting, updateMeeting } from '../api.js';
import { isNative } from '../config.js';
import { saveAudioRef } from '../storage/localFiles.js';
import { getProviderSettings, needsApiKey, providerLabel, languageLabel } from '../storage/providerSettings.js';
import { setMeetingMeta } from '../storage/meetingMeta.js';
import { transcribe, generateMinutes } from '../ai/localAI.js';

export async function render(root) {
  // Guard: a non-Gemini provider requires an API key configured in Settings.
  // Don't start a recording the backend can't process.
  const providerSettings = getProviderSettings();
  if (needsApiKey(providerSettings)) {
    root.innerHTML = `
      ${topBar()}
      <main class="max-w-xl mx-auto px-container-padding pt-16 text-center">
        <span class="material-symbols-outlined text-primary text-5xl">key_off</span>
        <h2 class="text-headline-md font-headline-md text-white uppercase tracking-tight mt-4 mb-2">API não configurada</h2>
        <p class="text-on-surface-variant mb-6">Configure a API Key de <span class="text-primary">${esc(providerLabel(providerSettings.provider))}</span> em Configurações › Artificial Intelligence antes de gravar.</p>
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

      <section id="waveform" class="w-full max-w-2xl h-40 flex items-center justify-center gap-1.5 mb-10"></section>

      <p id="hint" class="text-on-surface-variant text-body-md text-center max-w-xs mb-12">
        Gravando o áudio. Pode minimizar o app — no Android a gravação continua em segundo plano. A transcrição é gerada ao finalizar.
      </p>

      <button id="stop" class="bg-[#ff0000] text-white px-12 py-4 rounded-lg font-bold uppercase tracking-widest flex items-center gap-3 active:scale-95 transition-transform shadow-[0_0_20px_rgba(255,0,0,0.4)]">
        <span class="material-symbols-outlined">stop</span> Terminar
      </button>
      <p id="error" class="text-error font-label-sm mt-6 hidden"></p>
    </main>

    <div id="overlay" class="fixed inset-0 bg-black/95 backdrop-blur-2xl z-[100] flex-col items-center justify-center hidden">
      <span class="material-symbols-outlined text-primary text-6xl animate-pulse-red">cloud_upload</span>
      <p id="overlay-text" class="text-primary font-label-sm uppercase tracking-widest mt-4">Enviando áudio...</p>
    </div>
  `;

  // --- Waveform bars ---
  const wf = root.querySelector('#waveform');
  const bars = [];
  for (let i = 0; i < 45; i++) {
    const b = document.createElement('div');
    b.className = 'waveform-bar w-1 bg-primary rounded-full shadow-[0_0_8px_rgba(255,0,0,0.4)]';
    b.style.height = `${Math.floor(Math.random() * 80) + 10}%`;
    wf.appendChild(b);
    bars.push(b);
  }
  const wfInterval = setInterval(() => {
    bars.forEach((b) => (b.style.height = `${Math.floor(Math.random() * 90) + 5}%`));
  }, 120);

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
  const showError = (msg) => {
    errorEl.textContent = msg;
    errorEl.classList.remove('hidden');
  };

  // --- Start capture ---
  let started = false;
  try {
    await startRecording();
    started = true;
  } catch (e) {
    clearInterval(wfInterval);
    clearInterval(timerInterval);
    showError(`Não foi possível iniciar a gravação: ${e.message}. Verifique a permissão de microfone.`);
  }

  const overlay = root.querySelector('#overlay');
  const overlayText = root.querySelector('#overlay-text');
  const showOverlay = (t) => {
    overlayText.textContent = t;
    overlay.classList.remove('hidden');
    overlay.classList.add('flex');
  };

  const stopBtn = root.querySelector('#stop');
  stopBtn.addEventListener('click', async () => {
    if (!started) {
      navigate('#/');
      return;
    }
    stopBtn.disabled = true;
    clearInterval(wfInterval);
    clearInterval(timerInterval);
    let meetingId = null;
    try {
      const stopResult = await stopRecording();
      showOverlay('Preparando áudio...');
      const { blob, filename, mimeType } = await getRecordingBlob(stopResult);

      const title = root.querySelector('#title').value.trim() || 'Reunião sem título';
      const meeting = await createMeeting(title);
      meetingId = meeting.id;

      // Keep a device-local copy linked to this meeting (open / keep / delete).
      try {
        if (isNative) {
          await saveAudioRef(meeting.id, {
            native: true,
            path: stopResult.path,
            uri: stopResult.uri,
            mimeType: stopResult.mimeType,
            filename: stopResult.filename,
            durationMs: stopResult.durationMs,
          });
        } else {
          await saveAudioRef(meeting.id, { native: false, blob, mimeType, filename });
        }
      } catch (_) { /* local persistence is best-effort */ }

      // Record which AI is processing this meeting (kept on device).
      const durationMs = stopResult.durationMs || seconds * 1000;
      try {
        setMeetingMeta(meeting.id, {
          provider: providerSettings.provider,
          providerLabel: providerLabel(providerSettings.provider),
          model: providerSettings.model || '',
          language: providerSettings.language,
          durationMs,
          processedAt: new Date().toISOString(),
        });
      } catch (_) { /* best-effort */ }

      await updateMeeting(meeting.id, { status: 'processing' });

      // On-device AI: device -> provider directly (no backend / localhost).
      overlayText.textContent = 'Transcrevendo com IA...';
      let transcription;
      try {
        transcription = await transcribe(blob, mimeType, providerSettings);
      } catch (transcribeErr) {
        await updateMeeting(meeting.id, { status: 'failed', error: transcribeErr.message });
        navigate(`#/meeting/${meeting.id}`);
        return;
      }

      overlayText.textContent = 'Gerando ata...';
      let minutes = null;
      try {
        minutes = await generateMinutes(transcription, providerSettings);
      } catch (minutesErr) {
        // Keep transcription even if minutes fail
        await updateMeeting(meeting.id, { status: 'completed', transcription, minutes: null, error: `Ata falhou: ${minutesErr.message}` });
        navigate(`#/meeting/${meeting.id}`);
        return;
      }

      await updateMeeting(meeting.id, { status: 'completed', transcription, minutes, error: null });
      navigate(`#/meeting/${meeting.id}`);
    } catch (e) {
      // Fallback for unexpected errors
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
  };
}
