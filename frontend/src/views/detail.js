/** Meeting detail — transcription + minutes tabs, live status polling, copy actions.
 *  Reuses markup from the "Detalhes da Transcrição" and "Resumo da IA" mockups. */
import { getMeeting, updateMeeting, removeMeeting, processAudioBackend, splitProcessAudioBackend } from '../api.js';
import { topBar, bottomNav, statusLabel, fmtDate, esc } from '../ui/shell.js';
import { navigate } from '../router.js';
import {
  audioAvailable, audioDeleted, getPlayableSrcs, deleteAudio,
  getRetention, RETENTION_DELETE, getAudioBlob, getAudioMeta,
} from '../storage/localFiles.js';
import { exportMeeting, EXPORT_FORMATS } from '../export/index.js';
import {
  getMeetingMeta, setTags, setFolder, listFolders, addFolder,
  allKnownTags, fmtDuration,
} from '../storage/meetingMeta.js';
import { transcribe, generateMinutes } from '../ai/localAI.js';
import { getSttSettings, getAtaSettings } from '../storage/providerSettings.js';

const IN_PROGRESS = new Set(['created', 'recording', 'audio_uploaded', 'processing']);

function segmentHtml(seg, i) {
  const accent = i % 2 === 0 ? 'border-primary/40' : 'border-surface-container-highest';
  const time = seg.start ? `${esc(seg.start)}${seg.end ? ' → ' + esc(seg.end) : ''}` : '';
  return `
  <div class="flex flex-col gap-2">
    <div class="flex items-center justify-between">
      <span class="text-label-sm font-bold text-secondary uppercase tracking-[0.2em]">${esc(seg.speaker || 'Pessoa')}</span>
      <span class="text-label-sm text-secondary/60 font-mono">${time}</span>
    </div>
    <div class="border-l-2 ${accent} pl-6">
      <p class="text-body-md text-white leading-relaxed">${esc(seg.text || '')}</p>
    </div>
  </div>`;
}

function listBlock(title, icon, items) {
  const arr = (items || []).filter((x) => x && String(x).trim());
  if (!arr.length) return '';
  return `
  <section class="vader-card rounded-xl p-6">
    <div class="flex items-center gap-3 mb-4">
      <span class="material-symbols-outlined text-primary">${icon}</span>
      <h3 class="text-headline-lg-mobile font-headline-lg-mobile text-on-surface uppercase">${esc(title)}</h3>
    </div>
    <ul class="space-y-3">
      ${arr.map((p) => `<li class="flex gap-4 items-start"><div class="mt-1.5 w-1.5 h-1.5 rounded-full bg-primary flex-shrink-0"></div><p class="text-body-md text-on-surface-variant">${esc(p)}</p></li>`).join('')}
    </ul>
  </section>`;
}

function actionItemsBlock(items) {
  const arr = (items || []).filter((a) => a && (a.task || a.responsible || a.deadline));
  if (!arr.length) return '';
  return `
  <section class="vader-card rounded-xl p-6">
    <div class="flex items-center gap-3 mb-4">
      <span class="material-symbols-outlined text-primary">task_alt</span>
      <h3 class="text-headline-lg-mobile font-headline-lg-mobile text-on-surface uppercase">Ações</h3>
    </div>
    <div class="space-y-3">
      ${arr.map((a) => `
        <div class="p-3 rounded-lg bg-surface-container-highest/20 border-l-2 border-primary">
          <p class="text-body-md text-on-surface font-medium">${esc(a.task || 'Não mencionado')}</p>
          <div class="flex gap-4 mt-1 text-label-sm text-on-surface-variant font-label-sm uppercase tracking-wider">
            <span>Resp.: ${esc(a.responsible || 'Não mencionado')}</span>
            <span>Prazo: ${esc(a.deadline || 'Não mencionado')}</span>
          </div>
        </div>`).join('')}
    </div>
  </section>`;
}

function minutesHtml(min) {
  if (!min) return `<p class="text-on-surface-variant">Ata ainda não gerada.</p>`;
  return `
  <div class="space-y-6">
    <section class="vader-card rounded-xl p-6 relative overflow-hidden">
      <div class="absolute -top-12 -right-12 w-32 h-32 bg-primary/10 rounded-full blur-3xl animate-pulse-red"></div>
      <div class="flex items-center gap-2 mb-3">
        <span class="material-symbols-outlined text-primary" style="font-variation-settings:'FILL' 1;">auto_awesome</span>
        <h2 class="text-label-sm font-label-sm text-primary uppercase tracking-widest">Resumo Executivo</h2>
      </div>
      <h3 class="text-headline-md font-headline-md text-white uppercase tracking-tight mb-3">${esc(min.title || 'Ata da Reunião')}</h3>
      <p class="text-body-md text-on-surface leading-relaxed">${esc(min.summary || 'Não mencionado')}</p>
      ${min.objective ? `<p class="text-body-md text-on-surface-variant leading-relaxed mt-3"><span class="text-primary font-label-sm uppercase tracking-widest">Objetivo:</span> ${esc(min.objective)}</p>` : ''}
    </section>
    ${min.participants?.length ? `<section class="vader-card rounded-xl p-5"><h4 class="text-label-sm text-primary uppercase font-bold tracking-widest mb-3">Participantes</h4><div class="flex flex-wrap gap-2">${min.participants.map((p) => `<span class="px-3 py-1 rounded-full bg-surface-container-highest text-on-surface text-label-sm">${esc(p)}</span>`).join('')}</div></section>` : ''}
    ${listBlock('Pontos Chave', 'lightbulb', min.key_points)}
    ${listBlock('Decisões', 'gavel', min.decisions)}
    ${actionItemsBlock(min.action_items)}
    ${listBlock('Riscos', 'warning', min.risks)}
    ${listBlock('Pendências', 'pending', min.pending_items)}
  </div>`;
}

function statusBanner(m) {
  if (m.status === 'failed') {
    return `<div class="mb-6 p-4 rounded-xl border border-error/50 bg-error-container/20"><div class="flex items-center gap-2 text-error"><span class="material-symbols-outlined">error</span><span class="font-label-sm uppercase tracking-widest">Falha no processamento</span></div><p class="text-on-surface-variant text-body-md mt-2">${esc(m.error || 'Erro desconhecido.')}</p><div class="mt-3 flex flex-wrap gap-2"><button id="retry-btn" class="flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-black font-label-sm uppercase tracking-widest hover:bg-primary/80"><span class="material-symbols-outlined text-[18px]">refresh</span> Tentar Novamente</button><button id="split-btn" class="flex items-center gap-2 px-4 py-2 rounded-lg border border-primary text-primary font-label-sm uppercase tracking-widest hover:bg-primary/10"><span class="material-symbols-outlined text-[18px]">cut</span> Dividir e Tentar</button></div></div>`;
  }
  if (IN_PROGRESS.has(m.status)) {
    return `<div class="mb-6 p-4 rounded-xl border border-surface-container-highest bg-surface-container-low flex items-center gap-3"><span class="material-symbols-outlined text-primary animate-spin">progress_activity</span><span class="font-label-sm text-on-surface uppercase tracking-widest">${esc(statusLabel(m.status))}...</span></div>`;
  }
  return '';
}

function transcriptText(m) {
  return (m.transcription || [])
    .map((s) => `[${s.start || ''}] ${s.speaker || ''}: ${s.text || ''}`)
    .join('\n');
}

function minutesText(m) {
  const x = m.minutes;
  if (!x) return '';
  const L = [];
  L.push(x.title || 'Ata da Reunião', '');
  if (x.objective) L.push(`Objetivo: ${x.objective}`);
  if (x.summary) L.push(`Resumo: ${x.summary}`, '');
  if (x.participants?.length) L.push(`Participantes: ${x.participants.join(', ')}`);
  if (x.key_points?.length) L.push('', 'Pontos-chave:', ...x.key_points.map((p) => `- ${p}`));
  if (x.decisions?.length) L.push('', 'Decisões:', ...x.decisions.map((p) => `- ${p}`));
  if (x.action_items?.length)
    L.push('', 'Ações:', ...x.action_items.map((a) => `- ${a.task} (resp: ${a.responsible || '-'}, prazo: ${a.deadline || '-'})`));
  if (x.risks?.length) L.push('', 'Riscos:', ...x.risks.map((p) => `- ${p}`));
  if (x.pending_items?.length) L.push('', 'Pendências:', ...x.pending_items.map((p) => `- ${p}`));
  return L.join('\n');
}

function actionBtn(id, icon, label, disabled = false) {
  return `<button id="${id}" ${disabled ? 'disabled' : ''} class="flex items-center gap-2 px-4 py-2 rounded-lg border border-surface-container-highest text-on-surface-variant hover:text-primary hover:border-primary transition-colors font-label-sm uppercase tracking-widest disabled:opacity-40 disabled:pointer-events-none">
    <span class="material-symbols-outlined text-[18px]">${icon}</span> ${label}
  </button>`;
}

/** Toolbar: audio open/delete/export + export (PDF/DOCX/MD/TXT with Android share). */
function actionsHtml(hasData, aAvail, aDeleted) {
  let audioBlock = '';
  if (aAvail) {
    audioBlock = actionBtn('open-audio', 'play_circle', 'Abrir áudio')
      + actionBtn('export-audio', 'download', 'Exportar áudio')
      + actionBtn('del-audio', 'delete', 'Excluir áudio');
  } else if (aDeleted) {
    audioBlock = `<span class="flex items-center gap-2 text-on-secondary-container font-label-sm uppercase tracking-widest">
      <span class="material-symbols-outlined text-[18px]">music_off</span> Áudio excluído após transcrição.
    </span>`;
  }
  const exportBlock = hasData
    ? EXPORT_FORMATS.map((f) => `<button data-export="${f.id}" class="flex items-center gap-2 px-4 py-2 rounded-lg border border-surface-container-highest text-on-surface-variant hover:text-primary hover:border-primary transition-colors font-label-sm uppercase tracking-widest">
        <span class="material-symbols-outlined text-[18px]">${f.icon}</span> ${f.label}
      </button>`).join('')
    : '';
  if (!audioBlock && !exportBlock) return '';
  return `
    <section class="vader-card rounded-xl p-4 mb-6">
      <div class="flex flex-wrap gap-3 items-center">${audioBlock}</div>
      ${exportBlock ? `<div class="mt-3"><p class="text-label-sm text-on-secondary-container uppercase tracking-widest mb-2">Exportar / Compartilhar</p><div class="flex flex-wrap gap-3">${exportBlock}</div></div>` : ''}
      <div id="audio-player" class="mt-4 hidden"></div>
      <p id="action-msg" class="text-label-sm font-label-sm mt-3 hidden"></p>
    </section>`;
}

/** "Processed with" metadata footer (client-side per-meeting meta). */
function metaFooterHtml(meetingId, m) {
  const meta = getMeetingMeta(meetingId);
  const row = (label, value) => `
    <div>
      <div class="text-label-sm text-on-secondary-container uppercase tracking-widest">${esc(label)}</div>
      <div class="text-body-md text-on-surface mt-0.5">${esc(value || '—')}</div>
    </div>`;
  const processed = meta.processedAt || m.created_at;
  let processedStr = '—';
  if (processed) {
    try {
      processedStr = new Date(processed).toLocaleString('pt-BR', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
      });
    } catch (_) { processedStr = processed; }
  }
  return `
    <section class="vader-card rounded-xl p-6 mt-8">
      <h3 class="text-label-sm text-primary uppercase font-bold tracking-widest mb-4">Processado com</h3>
      <div class="grid grid-cols-2 gap-4">
        ${row('Provider', meta.providerLabel || 'Google Gemini')}
        ${row('Model', meta.model || '—')}
        ${row('Idioma', meta.language || 'Automático')}
        ${row('Duração', fmtDuration(meta.durationMs))}
        ${row('Processado', processedStr)}
      </div>
    </section>`;
}

/** Tags + folder organization editor (auto-saves). */
function orgHtml(meetingId) {
  const meta = getMeetingMeta(meetingId);
  const tags = allKnownTags();
  const folders = listFolders();
  const tagChips = tags.map((t) => {
    const on = meta.tags.includes(t);
    return `<button data-tag="${esc(t)}" class="tag-chip px-3 py-1 rounded-full text-label-sm border ${on ? 'bg-primary/20 text-primary border-primary' : 'text-on-surface-variant border-surface-container-highest hover:border-primary'}">${esc(t)}</button>`;
  }).join('');
  const folderOpts = ['<option value="">— sem pasta —</option>']
    .concat(folders.map((f) => `<option value="${esc(f)}" ${meta.folder === f ? 'selected' : ''}>${esc(f)}</option>`))
    .join('');
  return `
    <section class="vader-card rounded-xl p-6 mt-6">
      <h3 class="text-label-sm text-primary uppercase font-bold tracking-widest mb-3">Organização</h3>
      <div class="mb-4">
        <label class="text-label-sm text-on-secondary-container uppercase tracking-widest">Tags</label>
        <div id="tag-chips" class="flex flex-wrap gap-2 mt-2">${tagChips}</div>
        <div class="flex gap-2 mt-3">
          <input id="new-tag" type="text" placeholder="Nova tag" class="flex-1 bg-black border border-outline-variant rounded-lg py-2 px-3 outline-none text-on-surface text-body-md focus:border-primary" />
          <button id="add-tag" class="px-3 rounded-lg border border-surface-container-highest text-on-surface-variant hover:text-primary hover:border-primary"><span class="material-symbols-outlined text-[20px]">add</span></button>
        </div>
      </div>
      <div>
        <label class="text-label-sm text-on-secondary-container uppercase tracking-widest">Pasta</label>
        <div class="flex gap-2 mt-2">
          <select id="folder-sel" class="flex-1 bg-black border border-outline-variant rounded-lg py-2 px-3 outline-none text-on-surface text-body-md focus:border-primary">${folderOpts}</select>
          <input id="new-folder" type="text" placeholder="Nova pasta" class="flex-1 bg-black border border-outline-variant rounded-lg py-2 px-3 outline-none text-on-surface text-body-md focus:border-primary" />
          <button id="add-folder" class="px-3 rounded-lg border border-surface-container-highest text-on-surface-variant hover:text-primary hover:border-primary"><span class="material-symbols-outlined text-[20px]">create_new_folder</span></button>
        </div>
      </div>
      <p id="org-msg" class="text-label-sm font-label-sm text-primary mt-3 hidden">Salvo.</p>
    </section>`;
}

export async function render(root, params) {
  const meetingId = params[0];
  let alive = true;
  let autoDeleteChecked = false;

  /**
   * Delete device audio only after a fully successful transcription, when the
   * user chose "delete after transcription". Safety: never on failure, never
   * before transcription + minutes exist, and it never touches the text.
   */
  const maybeAutoDeleteAudio = async (m) => {
    if (autoDeleteChecked || m.status !== 'completed') return false;
    autoDeleteChecked = true;
    const hasTranscript = (m.transcription || []).length > 0;
    const hasMinutes = !!m.minutes;
    if (getRetention() === RETENTION_DELETE && hasTranscript && hasMinutes && audioAvailable(meetingId)) {
      try {
        await deleteAudio(meetingId);
        return true;
      } catch (_) { /* keep audio if deletion failed */ }
    }
    return false;
  };

  const paint = (m) => {
    if (!alive) return;
    const hasData = m.status === 'completed';
    const aAvail = audioAvailable(meetingId);
    const aDeleted = audioDeleted(meetingId);
    root.innerHTML = `
      ${topBar()}
      <main class="max-w-3xl mx-auto px-container-padding pb-40">
        <button id="back" class="mt-6 mb-4 flex items-center gap-1 text-on-surface-variant hover:text-primary transition-colors font-label-sm uppercase tracking-widest">
          <span class="material-symbols-outlined text-[18px]">arrow_back</span> Voltar
        </button>

        <section class="mb-6">
          <div class="flex items-center gap-2 text-label-sm font-label-sm text-secondary mb-2">
            <span class="bg-surface-container px-2 py-0.5 rounded border border-surface-container-highest">MEETING_NOTE</span>
            <span>•</span><span>${fmtDate(m.created_at)}</span>
          </div>
          <div class="flex items-start justify-between gap-4">
            <h2 class="text-headline-md font-headline-md text-white uppercase tracking-tight">${esc(m.title)}</h2>
            <button id="del-meeting" title="Excluir reunião" class="flex-shrink-0 flex items-center gap-2 px-3 py-2 rounded-lg border border-error/50 text-error hover:bg-error/10 transition-colors font-label-sm uppercase tracking-widest">
              <span class="material-symbols-outlined text-[18px]">delete_forever</span> <span class="hidden sm:inline">Excluir</span>
            </button>
          </div>
        </section>

        ${statusBanner(m)}

        <nav class="flex border-b border-surface-container-highest mb-8">
          <button data-tab="transcription" class="tab px-6 py-3 text-label-sm font-bold text-primary border-b-2 border-primary uppercase tracking-widest">Transcrição</button>
          <button data-tab="summary" class="tab px-6 py-3 text-label-sm font-normal text-on-secondary-container hover:text-white uppercase tracking-widest">Ata</button>
        </nav>

        ${actionsHtml(hasData, aAvail, aDeleted)}

        <div class="flex justify-end mb-4">
          <button id="copy" class="flex items-center gap-2 px-4 py-2 rounded-lg border border-surface-container-highest text-on-surface-variant hover:text-primary hover:border-primary transition-colors font-label-sm uppercase tracking-widest ${hasData ? '' : 'hidden'}">
            <span class="material-symbols-outlined text-[18px]">content_copy</span> <span id="copy-label">Copiar transcrição</span>
          </button>
        </div>

        <div id="content-transcription" class="space-y-8">
          ${hasData ? (m.transcription?.length ? m.transcription.map(segmentHtml).join('') : '<p class="text-on-surface-variant">Transcrição vazia.</p>') : '<p class="text-on-surface-variant">Aguardando processamento...</p>'}
        </div>
        <div id="content-summary" class="hidden">
          ${hasData ? minutesHtml(m.minutes) : '<p class="text-on-surface-variant">Aguardando processamento...</p>'}
        </div>

        ${hasData ? orgHtml(meetingId) : ''}
        ${hasData ? metaFooterHtml(meetingId, m) : ''}
      </main>
      ${bottomNav('history')}
    `;

    root.querySelector('#back').addEventListener('click', () => navigate('#/'));

    const delMeetingBtn = root.querySelector('#del-meeting');
    delMeetingBtn?.addEventListener('click', async () => {
      const ok = window.confirm(`Excluir a reunião "${m.title}"? Transcrição, ata e áudio serão apagados do dispositivo. Esta ação não pode ser desfeita.`);
      if (!ok) return;
      delMeetingBtn.disabled = true;
      alive = false; // stop any polling loop before we navigate away
      try {
        await removeMeeting(meetingId);
        navigate('#/');
      } catch (e) {
        delMeetingBtn.disabled = false;
        alive = true;
        window.alert(`Falha ao excluir: ${e.message}`);
      }
    });

    let current = 'transcription';
    const transEl = root.querySelector('#content-transcription');
    const sumEl = root.querySelector('#content-summary');
    const copyLabel = root.querySelector('#copy-label');
    root.querySelectorAll('.tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        current = btn.dataset.tab;
        const isT = current === 'transcription';
        transEl.classList.toggle('hidden', !isT);
        sumEl.classList.toggle('hidden', isT);
        root.querySelectorAll('.tab').forEach((b) => {
          const on = b.dataset.tab === current;
          b.classList.toggle('text-primary', on);
          b.classList.toggle('border-b-2', on);
          b.classList.toggle('border-primary', on);
          b.classList.toggle('font-bold', on);
          b.classList.toggle('text-on-secondary-container', !on);
          b.classList.toggle('font-normal', !on);
        });
        if (copyLabel) copyLabel.textContent = isT ? 'Copiar transcrição' : 'Copiar ata';
      });
    });

    const copyBtn = root.querySelector('#copy');
    copyBtn?.addEventListener('click', async () => {
      const text = current === 'transcription' ? transcriptText(m) : minutesText(m);
      try {
        await navigator.clipboard.writeText(text);
        copyLabel.textContent = 'Copiado!';
        setTimeout(() => (copyLabel.textContent = current === 'transcription' ? 'Copiar transcrição' : 'Copiar ata'), 1500);
      } catch (_) {
        copyLabel.textContent = 'Falha ao copiar';
      }
    });

    // --- split and retry for large audio ---
    const splitBtn = root.querySelector('#split-btn');
    splitBtn?.addEventListener('click', async () => {
      splitBtn.disabled = true;
      try {
        const audioMeta = audioAvailable(meetingId) ? getAudioMeta(meetingId) : null;

        // For native Android with large files, can't load into memory
        if (audioMeta?.native) {
          throw new Error('Áudio nativo grande demais pra processar no device. Use backend (opção 1: ativar internet + backend rodando).');
        }

        const blob = await getAudioBlob(meetingId, true);  // forBackend=true
        if (!blob) throw new Error('Áudio indisponível.');

        const meta = getMeetingMeta(meetingId);
        const sttSettings = getSttSettings();

        if (!sttSettings.apiKey || !sttSettings.apiKey.trim()) {
          throw new Error('API Key de transcrição não configurada em Configurações › Artificial Intelligence.');
        }

        // Backend transcribes with one provider config — use the STT provider.
        const providerSettings = {
          provider: meta.provider || sttSettings.provider,
          apiKey: sttSettings.apiKey,
          model: meta.model || sttSettings.model || '',
          language: meta.language || sttSettings.language || 'auto',
          temperature: sttSettings.temperature,
          baseUrl: sttSettings.baseUrl || '',
        };

        try {
          await updateMeeting(meetingId, { status: 'processing', error: null });
          meeting.status = 'processing';
          meeting.error = null;
          paint(meeting);
        } catch (e) {
          console.error('Paint error:', e);
        }

        const mimeType = audioMeta?.mimeType || 'audio/webm';

        // Split and process via backend
        try {
          const result = await splitProcessAudioBackend(blob, mimeType, providerSettings);
          const transcription = result.transcription;
          const minutes = result.minutes;
          if (result.error) throw new Error(result.error);

          try {
            await updateMeeting(meetingId, { status: 'completed', transcription, minutes, error: null });
            meeting.status = 'completed';
            meeting.transcription = transcription;
            meeting.minutes = minutes;
            meeting.error = null;
            paint(meeting);
          } catch (e) {
            console.error('Paint error on success:', e);
          }
        } catch (e) {
          throw new Error(`Backend split: ${e.message}`);
        }
      } catch (e) {
        const errorMsg = String(e?.message || e || 'Erro desconhecido').slice(0, 200);
        try {
          await updateMeeting(meetingId, { status: 'failed', error: errorMsg });
        } catch (_) { /* noop */ }
        meeting.status = 'failed';
        meeting.error = errorMsg;
        try {
          paint(meeting);
        } catch (paintErr) {
          console.error('Paint error on failure:', paintErr);
        }
      } finally {
        splitBtn.disabled = false;
      }
    });

    // --- retry transcription on failed status ---
    const retryBtn = root.querySelector('#retry-btn');
    retryBtn?.addEventListener('click', async () => {
      retryBtn.disabled = true;
      try {
        const audioMeta = audioAvailable(meetingId) ? getAudioMeta(meetingId) : null;

        // For native Android, can't load into memory - must use backend
        if (audioMeta?.native) {
          throw new Error('Áudio nativo. Clique "Dividir e Tentar" pra usar backend, ou re-grave em arquivo menor.');
        }

        const isLargeFile = audioMeta?.size && audioMeta.size > 150 * 1024 * 1024;
        const blob = await getAudioBlob(meetingId, isLargeFile);
        if (!blob) throw new Error('Áudio indisponível.');

        const meta = getMeetingMeta(meetingId);
        const sttSettings = getSttSettings();
        const ataSettings = getAtaSettings();

        // Validate both keys are configured (transcription + minutes).
        if (!sttSettings.apiKey.trim()) {
          throw new Error('API Key de transcrição não configurada em Configurações › Artificial Intelligence.');
        }
        if (!ataSettings.apiKey.trim()) {
          throw new Error('API Key da ata não configurada em Configurações › Artificial Intelligence.');
        }

        // Transcription provider (also used by the backend large-file path).
        const providerSettings = {
          provider: meta.provider || sttSettings.provider,
          apiKey: sttSettings.apiKey,
          model: meta.model || sttSettings.model || '',
          language: meta.language || sttSettings.language || 'auto',
          temperature: sttSettings.temperature,
          baseUrl: sttSettings.baseUrl || '',
        };

        try {
          await updateMeeting(meetingId, { status: 'processing', error: null });
          meeting.status = 'processing';
          meeting.error = null;
          paint(meeting);
        } catch (e) {
          console.error('Paint error:', e);
        }

        const mimeType = audioMeta?.mimeType || 'audio/webm';

        // Route based on file size: device <150MB, backend >150MB
        let transcription, minutes;

        if (isLargeFile) {
          // Use backend for large files
          try {
            const result = await processAudioBackend(blob, mimeType, providerSettings);
            transcription = result.transcription;
            minutes = result.minutes;
            if (result.error) throw new Error(result.error);
          } catch (e) {
            throw new Error(`Backend: ${e.message}`);
          }
        } else {
          // Use device for small files: transcribe with STT provider, minutes with Ata provider.
          transcription = await transcribe(blob, mimeType, providerSettings);
          minutes = await generateMinutes(transcription, ataSettings);
        }

        try {
          await updateMeeting(meetingId, { status: 'completed', transcription, minutes, error: null });
          meeting.status = 'completed';
          meeting.transcription = transcription;
          meeting.minutes = minutes;
          meeting.error = null;
          paint(meeting);
        } catch (e) {
          console.error('Paint error on success:', e);
        }
      } catch (e) {
        const errorMsg = String(e?.message || e || 'Erro desconhecido').slice(0, 200);
        try {
          await updateMeeting(meetingId, { status: 'failed', error: errorMsg });
        } catch (_) { /* noop */ }
        meeting.status = 'failed';
        meeting.error = errorMsg;
        try {
          paint(meeting);
        } catch (paintErr) {
          console.error('Paint error on failure:', paintErr);
        }
      } finally {
        retryBtn.disabled = false;
      }
    });

    // --- audio + PDF actions ---
    const actionMsg = root.querySelector('#action-msg');
    const showActionMsg = (text, ok = true) => {
      if (!actionMsg) return;
      actionMsg.textContent = text;
      actionMsg.className = `text-label-sm font-label-sm mt-3 ${ok ? 'text-primary' : 'text-error'}`;
    };

    root.querySelector('#open-audio')?.addEventListener('click', async () => {
      const holder = root.querySelector('#audio-player');
      try {
        const srcs = await getPlayableSrcs(meetingId);
        if (!srcs.length) { showActionMsg('Áudio indisponível.', false); return; }
        // Single player that advances through the segments as a playlist.
        holder.innerHTML = `<audio id="seg-audio" controls autoplay class="w-full"></audio>${srcs.length > 1 ? `<p id="seg-audio-label" class="text-label-sm text-on-secondary-container mt-2"></p>` : ''}`;
        const audio = holder.querySelector('#seg-audio');
        const label = holder.querySelector('#seg-audio-label');
        let idx = 0;
        const load = (i) => {
          audio.src = srcs[i];
          if (label) label.textContent = `Bloco ${i + 1}/${srcs.length}`;
          audio.play?.().catch(() => { /* autoplay may be blocked; controls remain */ });
        };
        audio.addEventListener('ended', () => { if (idx < srcs.length - 1) { idx++; load(idx); } });
        load(0);
        holder.classList.remove('hidden');
      } catch (e) {
        showActionMsg(`Falha ao abrir áudio: ${e.message}`, false);
      }
    });

    root.querySelector('#export-audio')?.addEventListener('click', async () => {
      try {
        const srcs = await getPlayableSrcs(meetingId);
        if (!srcs.length) { showActionMsg('Áudio indisponível.', false); return; }
        const audioMeta = getAudioMeta(meetingId);
        const ext = (audioMeta?.mimeType || 'audio/mp4').includes('webm') ? 'webm' : 'm4a';
        srcs.forEach((src, i) => {
          const link = document.createElement('a');
          link.href = src;
          link.download = srcs.length > 1
            ? `audio_${meetingId}_bloco${i + 1}.${ext}`
            : (audioMeta?.filename || `audio_${meetingId}.${ext}`);
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        });
        showActionMsg(srcs.length > 1 ? `${srcs.length} blocos exportados.` : 'Áudio exportado.', true);
      } catch (e) {
        showActionMsg(`Falha ao exportar: ${e.message}`, false);
      }
    });

    root.querySelector('#del-audio')?.addEventListener('click', async () => {
      const ok = window.confirm('Excluir o áudio deste dispositivo? A transcrição e a ata serão mantidas. Esta ação não pode ser desfeita.');
      if (!ok) return;
      try {
        await deleteAudio(meetingId);
        paint(m); // reflect the "audio excluído" state
      } catch (e) {
        showActionMsg(`Falha ao excluir áudio: ${e.message}`, false);
      }
    });

    root.querySelectorAll('[data-export]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const fmt = btn.dataset.export;
        try {
          showActionMsg('Gerando arquivo...');
          const { shared } = await exportMeeting(m, fmt);
          showActionMsg(shared ? 'Compartilhado.' : 'Arquivo gerado / baixado.');
        } catch (e) {
          showActionMsg(`Falha ao exportar: ${e.message}`, false);
        }
      });
    });

    // --- organization (tags + folder), auto-save ---
    const orgMsg = root.querySelector('#org-msg');
    const flashOrg = () => {
      if (!orgMsg) return;
      orgMsg.classList.remove('hidden');
      clearTimeout(flashOrg._t);
      flashOrg._t = setTimeout(() => orgMsg.classList.add('hidden'), 1200);
    };
    const currentTags = () => Array.from(root.querySelectorAll('.tag-chip'))
      .filter((c) => c.classList.contains('border-primary'))
      .map((c) => c.dataset.tag);

    root.querySelectorAll('.tag-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const on = chip.classList.toggle('border-primary');
        chip.classList.toggle('bg-primary/20', on);
        chip.classList.toggle('text-primary', on);
        chip.classList.toggle('text-on-surface-variant', !on);
        setTags(meetingId, currentTags());
        flashOrg();
      });
    });

    root.querySelector('#add-tag')?.addEventListener('click', () => {
      const input = root.querySelector('#new-tag');
      const val = input.value.trim();
      if (!val) return;
      setTags(meetingId, [...currentTags(), val]);
      paint(m); // re-render chips with the new tag active
    });

    root.querySelector('#folder-sel')?.addEventListener('change', (e) => {
      setFolder(meetingId, e.target.value);
      flashOrg();
    });

    root.querySelector('#add-folder')?.addEventListener('click', () => {
      const input = root.querySelector('#new-folder');
      const val = input.value.trim();
      if (!val) return;
      addFolder(val);
      setFolder(meetingId, val);
      paint(m);
    });
  };

  // initial load + poll while in progress
  let meeting;
  try {
    meeting = await getMeeting(meetingId);
  } catch (e) {
    root.innerHTML = `${topBar()}<main class="max-w-3xl mx-auto px-container-padding pt-10"><p class="text-error">Erro ao carregar: ${esc(e.message)}</p><button id="back" class="mt-4 text-primary">Voltar</button></main>`;
    root.querySelector('#back').addEventListener('click', () => navigate('#/'));
    return () => { alive = false; };
  }
  paint(meeting);
  if (await maybeAutoDeleteAudio(meeting)) paint(meeting);

  if (IN_PROGRESS.has(meeting.status)) {
    (async () => {
      while (alive && IN_PROGRESS.has(meeting.status)) {
        await new Promise((r) => setTimeout(r, 3000));
        if (!alive) return;
        try {
          meeting = await getMeeting(meetingId);
          paint(meeting);
          if (await maybeAutoDeleteAudio(meeting)) paint(meeting);
        } catch (_) { /* keep polling */ }
      }
    })();
  }

  return () => { alive = false; };
}
