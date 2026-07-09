/** Meeting detail — transcription + minutes tabs, live status polling, copy actions.
 *  Reuses markup from the "Detalhes da Transcrição" and "Resumo da IA" mockups. */
import { getMeeting } from '../api.js';
import { topBar, bottomNav, statusLabel, fmtDate, esc } from '../ui/shell.js';
import { navigate } from '../router.js';
import {
  audioAvailable, audioDeleted, getPlayableSrc, deleteAudio,
  getRetention, RETENTION_DELETE,
} from '../storage/localFiles.js';
import { buildAtaPdf, buildTranscriptionPdf, savePdf } from '../export/pdf.js';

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
    return `<div class="mb-6 p-4 rounded-xl border border-error/50 bg-error-container/20"><div class="flex items-center gap-2 text-error"><span class="material-symbols-outlined">error</span><span class="font-label-sm uppercase tracking-widest">Falha no processamento</span></div><p class="text-on-surface-variant text-body-md mt-2">${esc(m.error || 'Erro desconhecido.')}</p></div>`;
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

/** Toolbar: audio open/delete + PDF exports. Depends on completion + local audio state. */
function actionsHtml(hasData, aAvail, aDeleted) {
  let audioBlock = '';
  if (aAvail) {
    audioBlock = actionBtn('open-audio', 'play_circle', 'Abrir áudio')
      + actionBtn('del-audio', 'delete', 'Excluir áudio');
  } else if (aDeleted) {
    audioBlock = `<span class="flex items-center gap-2 text-on-secondary-container font-label-sm uppercase tracking-widest">
      <span class="material-symbols-outlined text-[18px]">music_off</span> Áudio excluído após transcrição.
    </span>`;
  }
  const pdfBlock = hasData
    ? actionBtn('pdf-ata', 'picture_as_pdf', 'Ata PDF') + actionBtn('pdf-trans', 'description', 'Transcrição PDF')
    : '';
  if (!audioBlock && !pdfBlock) return '';
  return `
    <section class="vader-card rounded-xl p-4 mb-6">
      <div class="flex flex-wrap gap-3 items-center">${audioBlock}${pdfBlock}</div>
      <div id="audio-player" class="mt-4 hidden"></div>
      <p id="action-msg" class="text-label-sm font-label-sm mt-3 hidden"></p>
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
          <h2 class="text-headline-md font-headline-md text-white uppercase tracking-tight">${esc(m.title)}</h2>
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
      </main>
      ${bottomNav('history')}
    `;

    root.querySelector('#back').addEventListener('click', () => navigate('#/'));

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
        const src = await getPlayableSrc(meetingId);
        if (!src) { showActionMsg('Áudio indisponível.', false); return; }
        holder.innerHTML = `<audio controls autoplay src="${esc(src)}" class="w-full"></audio>`;
        holder.classList.remove('hidden');
      } catch (e) {
        showActionMsg(`Falha ao abrir áudio: ${e.message}`, false);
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

    root.querySelector('#pdf-ata')?.addEventListener('click', async () => {
      try {
        showActionMsg('Gerando Ata PDF...');
        const { doc, filename } = buildAtaPdf(m);
        await savePdf(doc, filename);
        showActionMsg('Ata PDF gerada.');
      } catch (e) {
        showActionMsg(`Falha ao gerar PDF: ${e.message}`, false);
      }
    });

    root.querySelector('#pdf-trans')?.addEventListener('click', async () => {
      try {
        showActionMsg('Gerando Transcrição PDF...');
        const { doc, filename } = buildTranscriptionPdf(m);
        await savePdf(doc, filename);
        showActionMsg('Transcrição PDF gerada.');
      } catch (e) {
        showActionMsg(`Falha ao gerar PDF: ${e.message}`, false);
      }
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
