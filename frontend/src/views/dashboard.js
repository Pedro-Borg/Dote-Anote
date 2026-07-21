/** Dashboard / Home — stat cards, active AI, quick actions, search + filters. */
import { listMeetings, removeMeeting } from '../api.js';
import { topBar, bottomNav, fmtDate, statusChip, esc } from '../ui/shell.js';
import { navigate } from '../router.js';
import { isAiConfigured, activeProviderDisplay, getSttSettings, getAtaSettings } from '../storage/providerSettings.js';
import { importAudioFile } from '../import/importAudio.js';
import {
  getAllMeetingMeta, getMeetingMeta, listFolders, allKnownTags, fmtDuration,
} from '../storage/meetingMeta.js';
import { audioStats, getRetention, RETENTION_DELETE } from '../storage/localFiles.js';

function escRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Escape text, then wrap query matches in <mark>. */
function highlight(text, q) {
  const safe = esc(text || '');
  if (!q) return safe;
  try {
    return safe.replace(new RegExp(escRegex(esc(q)), 'gi'), (m) => `<mark class="bg-primary/30 text-white rounded px-0.5">${m}</mark>`);
  } catch (_) {
    return safe;
  }
}

function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
}

/** Searchable text blob for a meeting (title + transcription + summary + actions). */
function searchBlob(m) {
  const parts = [m.title || ''];
  (m.transcription || []).forEach((s) => parts.push(s.text || ''));
  if (m.minutes) {
    parts.push(m.minutes.summary || '', m.minutes.objective || '');
    (m.minutes.key_points || []).forEach((p) => parts.push(p));
    (m.minutes.action_items || []).forEach((a) => parts.push(a.task || '', a.responsible || ''));
  }
  return parts.join(' \n ').toLowerCase();
}

/** First matching snippet for the preview, or the default preview. */
function previewFor(m, q) {
  const fallback = m.transcription?.[0]?.text || m.minutes?.summary || 'Sem prévia disponível ainda.';
  if (!q) return { text: fallback, q: '' };
  const needle = q.toLowerCase();
  const pool = [m.minutes?.summary, ...(m.transcription || []).map((s) => s.text)].filter(Boolean);
  for (const t of pool) {
    const idx = t.toLowerCase().indexOf(needle);
    if (idx !== -1) {
      const start = Math.max(0, idx - 40);
      return { text: (start > 0 ? '…' : '') + t.slice(start, idx + needle.length + 60), q };
    }
  }
  return { text: fallback, q };
}

function statCard(icon, label, value, sub = '') {
  return `
    <div class="vader-card rounded-[18px] p-4">
      <div class="flex items-center gap-2 text-on-secondary-container">
        <span class="material-symbols-outlined text-primary text-[20px]">${icon}</span>
        <span class="text-label-sm uppercase tracking-widest font-label-sm">${esc(label)}</span>
      </div>
      <div class="text-headline-md font-headline-md text-white mt-2 leading-tight">${esc(value)}</div>
      ${sub ? `<div class="text-label-sm text-on-secondary-container font-label-sm mt-1">${esc(sub)}</div>` : ''}
    </div>`;
}

function card(m, q) {
  const pv = previewFor(m, q);
  const meta = getMeetingMeta(m.id);
  const chips = [];
  if (meta.folder) chips.push(`<span class="px-2 py-0.5 rounded bg-surface-container-high text-on-surface-variant text-label-sm">📁 ${esc(meta.folder)}</span>`);
  meta.tags.slice(0, 3).forEach((t) => chips.push(`<span class="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-label-sm">${esc(t)}</span>`));
  return `
  <div class="obsidian-card rounded-[18px] p-5 cursor-pointer active:scale-[0.98]" data-id="${esc(m.id)}">
    <div class="flex justify-between items-start mb-2 gap-3">
      <div class="min-w-0">
        <h3 class="font-headline-lg-mobile text-on-surface mb-1">${highlight(m.title, q)}</h3>
        <div class="flex items-center gap-3 flex-wrap text-on-surface-variant font-label-sm text-label-sm">
          <span class="flex items-center gap-1"><span class="material-symbols-outlined text-[16px] text-primary">calendar_today</span> ${fmtDate(m.created_at)}</span>
          ${statusChip(m.status)}
          ${meta.providerLabel ? `<span class="flex items-center gap-1"><span class="material-symbols-outlined text-[14px]">smart_toy</span>${esc(meta.providerLabel)}</span>` : ''}
          ${meta.durationMs ? `<span>${esc(fmtDuration(meta.durationMs))}</span>` : ''}
        </div>
      </div>
      <button data-del="${esc(m.id)}" title="Excluir reunião" class="flex-shrink-0 p-2 -m-1 rounded-lg text-on-surface-variant hover:text-error hover:bg-error/10 transition-colors">
        <span class="material-symbols-outlined text-[20px]">delete</span>
      </button>
    </div>
    <p class="font-body-md text-on-surface-variant line-clamp-2 italic opacity-80">${highlight(pv.text, pv.q)}</p>
    ${chips.length ? `<div class="flex flex-wrap gap-2 mt-3">${chips.join('')}</div>` : ''}
  </div>`;
}

export async function render(root) {
  const aiOk = isAiConfigured();
  const providerDisp = activeProviderDisplay();
  const retention = getRetention();

  root.innerHTML = `
    ${topBar()}
    <main class="px-margin pb-40 max-w-container-max mx-auto">
      <!-- Active AI -->
      <button id="ai-indicator" class="w-full text-left mt-6 mb-5 vader-card rounded-[18px] p-4 flex items-center justify-between active:scale-[0.99] transition-transform">
        <div>
          <div class="text-label-sm text-on-secondary-container uppercase tracking-widest font-label-sm">Current AI</div>
          ${aiOk
            ? `<div class="text-headline-sm font-headline-sm text-white mt-1">${esc(providerDisp)}</div>
               <div class="flex items-center gap-2 mt-1 text-primary text-label-sm font-label-sm"><span class="w-2 h-2 rounded-full bg-primary"></span> Connected</div>`
            : `<div class="text-headline-sm font-headline-sm text-white mt-1">⚠ No AI configured</div>
               <div class="mt-1 text-on-secondary-container text-label-sm font-label-sm">Tap to configure.</div>`}
        </div>
        <span class="material-symbols-outlined text-on-secondary-container">chevron_right</span>
      </button>

      <!-- Stat cards -->
      <div id="stats" class="grid grid-cols-2 gap-3 mb-5"></div>

      <!-- Quick actions -->
      <div class="grid grid-cols-4 gap-3 mb-6">
        ${[['New', 'mic', 'qa-rec'], ['History', 'history', 'qa-hist'], ['Search', 'search', 'qa-search'], ['Settings', 'settings', 'qa-set']]
          .map(([l, i, id]) => `<button id="${id}" class="vader-card rounded-[18px] py-4 flex flex-col items-center gap-1 text-on-surface-variant hover:text-primary active:scale-95 transition-all">
            <span class="material-symbols-outlined text-primary">${i}</span>
            <span class="text-label-sm uppercase tracking-widest font-label-sm">${l}</span>
          </button>`).join('')}
      </div>

      <!-- Import audio -->
      <button id="qa-import" class="w-full vader-card rounded-[18px] py-3 mb-6 flex items-center justify-center gap-2 text-on-surface-variant hover:text-primary active:scale-[0.99] transition-all">
        <span class="material-symbols-outlined text-primary">upload_file</span>
        <span class="text-label-sm uppercase tracking-widest font-label-sm">Importar áudio para transcrição</span>
      </button>
      <input id="import-file" type="file" accept="audio/*" class="hidden" />

      <!-- Search -->
      <div class="relative mb-4">
        <div class="absolute inset-y-0 left-4 flex items-center pointer-events-none"><span class="material-symbols-outlined text-primary">search</span></div>
        <input id="search" class="w-full bg-surface-container-low border border-outline-variant rounded-xl py-3 pl-12 pr-4 focus:ring-1 focus:ring-primary focus:border-primary transition-all outline-none font-body-md text-on-surface placeholder:text-on-secondary-container/50" placeholder="Buscar título, transcrição, resumo, ações..." type="text" />
      </div>

      <!-- Filters / sort -->
      <details class="vader-card rounded-[18px] p-4 mb-5">
        <summary class="cursor-pointer text-label-sm text-primary uppercase tracking-widest font-label-sm flex items-center gap-2"><span class="material-symbols-outlined text-[18px]">tune</span> Ordenar & Filtrar</summary>
        <div class="grid grid-cols-2 gap-3 mt-4">
          <div>
            <label class="text-label-sm text-on-secondary-container uppercase tracking-widest">Ordenar</label>
            <select id="f-sort" class="mt-1 w-full bg-black border border-outline-variant rounded-lg py-2 px-3 text-on-surface text-body-md outline-none focus:border-primary">
              <option value="newest">Mais recentes</option>
              <option value="oldest">Mais antigas</option>
              <option value="duration">Duração</option>
              <option value="title">Título</option>
              <option value="provider">Provider</option>
              <option value="folder">Pasta</option>
            </select>
          </div>
          <div>
            <label class="text-label-sm text-on-secondary-container uppercase tracking-widest">Provider</label>
            <select id="f-provider" class="mt-1 w-full bg-black border border-outline-variant rounded-lg py-2 px-3 text-on-surface text-body-md outline-none focus:border-primary"></select>
          </div>
          <div>
            <label class="text-label-sm text-on-secondary-container uppercase tracking-widest">Pasta</label>
            <select id="f-folder" class="mt-1 w-full bg-black border border-outline-variant rounded-lg py-2 px-3 text-on-surface text-body-md outline-none focus:border-primary"></select>
          </div>
          <div>
            <label class="text-label-sm text-on-secondary-container uppercase tracking-widest">De</label>
            <input id="f-from" type="date" class="mt-1 w-full bg-black border border-outline-variant rounded-lg py-2 px-3 text-on-surface text-body-md outline-none focus:border-primary" />
          </div>
          <div>
            <label class="text-label-sm text-on-secondary-container uppercase tracking-widest">Até</label>
            <input id="f-to" type="date" class="mt-1 w-full bg-black border border-outline-variant rounded-lg py-2 px-3 text-on-surface text-body-md outline-none focus:border-primary" />
          </div>
        </div>
        <div class="mt-3">
          <label class="text-label-sm text-on-secondary-container uppercase tracking-widest">Tags</label>
          <div id="f-tags" class="flex flex-wrap gap-2 mt-2"></div>
        </div>
      </details>

      <div id="list" class="grid grid-cols-1 gap-4">
        <p class="text-on-surface-variant font-label-sm">Carregando...</p>
      </div>
    </main>

    <div class="fixed bottom-28 left-1/2 -translate-x-1/2 z-[60]">
      <button id="fab" class="flex items-center justify-center w-20 h-20 bg-[#ff1a1a] text-white rounded-full glow-red active:scale-90 transition-all duration-300" aria-label="Gravar">
        <span class="material-symbols-outlined text-[40px]">mic</span>
      </button>
    </div>

    <div id="import-overlay" class="fixed inset-0 bg-black/95 backdrop-blur-2xl z-[100] flex-col items-center justify-center hidden">
      <span class="material-symbols-outlined text-primary text-6xl animate-pulse-red">auto_awesome</span>
      <p id="import-overlay-text" class="text-primary font-label-sm uppercase tracking-widest mt-4">Transcrevendo...</p>
    </div>
    ${bottomNav('history')}
  `;

  // static wiring
  root.querySelector('#ai-indicator').addEventListener('click', () => navigate('#/settings'));
  root.querySelector('#fab').addEventListener('click', () => navigate('#/rec'));
  root.querySelector('#qa-rec').addEventListener('click', () => navigate('#/rec'));
  root.querySelector('#qa-set').addEventListener('click', () => navigate('#/settings'));
  const searchEl = root.querySelector('#search');
  root.querySelector('#qa-search').addEventListener('click', () => { searchEl.focus(); searchEl.scrollIntoView({ behavior: 'smooth' }); });
  root.querySelector('#qa-hist').addEventListener('click', () => root.querySelector('#list').scrollIntoView({ behavior: 'smooth' }));

  // --- Import audio -> transcribe ---
  const importInput = root.querySelector('#import-file');
  root.querySelector('#qa-import').addEventListener('click', () => {
    if (!isAiConfigured()) { navigate('#/settings'); return; }
    importInput.click();
  });
  importInput.addEventListener('change', async () => {
    const file = importInput.files && importInput.files[0];
    if (!file) return;
    if (!isAiConfigured()) { navigate('#/settings'); return; }
    const sttCfg = getSttSettings();
    const ataCfg = getAtaSettings();
    const ov = root.querySelector('#import-overlay');
    const ovText = root.querySelector('#import-overlay-text');
    ov.classList.remove('hidden'); ov.classList.add('flex');
    ovText.textContent = 'Preparando áudio...';
    try {
      // Returns as soon as the meeting exists; transcription runs in the
      // background. Jump to the detail screen, which fills in live.
      const { id } = await importAudioFile(file, sttCfg, ataCfg, (s) => { ovText.textContent = s; });
      navigate(`#/meeting/${id}`);
    } catch (e) {
      window.alert(`Falha ao importar: ${e.message}`);
    } finally {
      ov.classList.add('hidden'); ov.classList.remove('flex');
      importInput.value = '';
    }
  });

  const list = root.querySelector('#list');
  let meetings = [];
  try {
    meetings = await listMeetings();
  } catch (e) {
    list.innerHTML = `<div class="obsidian-card rounded-[18px] p-5"><p class="text-error font-label-sm">Erro ao carregar reuniões: ${esc(e.message)}</p></div>`;
    renderStats([]);
    return;
  }

  // --- stats ---
  function renderStats(items) {
    const metaMap = getAllMeetingMeta();
    const totalMs = Object.values(metaMap).reduce((a, m) => a + (m.durationMs || 0), 0);
    const audio = audioStats();
    const last = items[0];
    root.querySelector('#stats').innerHTML = [
      statCard('event', 'Total meetings', String(items.length)),
      statCard('schedule', 'Transcription time', fmtDuration(totalMs)),
      statCard('sd_card', 'Storage used', audio.totalBytes ? fmtBytes(audio.totalBytes) : `${audio.retainedCount} áudio(s)`),
      statCard('smart_toy', 'AI provider', aiOk ? providerDisp : 'Não configurado'),
      statCard('graphic_eq', 'Audio retained', String(audio.retainedCount), retention === RETENTION_DELETE ? 'auto-excluir ativo' : 'manter ativo'),
      statCard('history', 'Last meeting', last ? (last.title || 'Sem título') : '—', last ? fmtDate(last.created_at) : ''),
    ].join('');
  }
  renderStats(meetings);

  // --- populate filter option lists ---
  const providersPresent = [...new Set(meetings.map((m) => getMeetingMeta(m.id).providerLabel).filter(Boolean))];
  root.querySelector('#f-provider').innerHTML = '<option value="">Todos</option>' + providersPresent.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
  root.querySelector('#f-folder').innerHTML = '<option value="">Todas</option>' + listFolders().map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join('');
  const activeTags = new Set();
  root.querySelector('#f-tags').innerHTML = allKnownTags().map((t) => `<button data-ftag="${esc(t)}" class="ftag px-3 py-1 rounded-full text-label-sm border text-on-surface-variant border-surface-container-highest hover:border-primary">${esc(t)}</button>`).join('');

  // --- filtering + sorting ---
  const state = { q: '', sort: 'newest', provider: '', folder: '', from: '', to: '' };

  function applyAndDraw() {
    let items = meetings.slice();
    const q = state.q.trim();
    const ql = q.toLowerCase();

    items = items.filter((m) => {
      const meta = getMeetingMeta(m.id);
      if (q && !searchBlob(m).includes(ql)) return false;
      if (state.provider && meta.providerLabel !== state.provider) return false;
      if (state.folder && meta.folder !== state.folder) return false;
      if (activeTags.size && !([...activeTags].every((t) => meta.tags.includes(t)))) return false;
      if (state.from && new Date(m.created_at) < new Date(state.from)) return false;
      if (state.to && new Date(m.created_at) > new Date(state.to + 'T23:59:59')) return false;
      return true;
    });

    const meta = (m) => getMeetingMeta(m.id);
    const cmp = {
      newest: (a, b) => new Date(b.created_at) - new Date(a.created_at),
      oldest: (a, b) => new Date(a.created_at) - new Date(b.created_at),
      duration: (a, b) => (meta(b).durationMs || 0) - (meta(a).durationMs || 0),
      title: (a, b) => (a.title || '').localeCompare(b.title || ''),
      provider: (a, b) => (meta(a).providerLabel || '').localeCompare(meta(b).providerLabel || ''),
      folder: (a, b) => (meta(a).folder || '').localeCompare(meta(b).folder || ''),
    }[state.sort] || cmpNewest;
    items.sort(cmp);

    if (!items.length) {
      list.innerHTML = `<div class="obsidian-card rounded-[18px] p-8 text-center"><span class="material-symbols-outlined text-primary text-4xl">search_off</span><p class="text-on-surface mt-3 font-headline-lg-mobile">Nada encontrado</p><p class="text-on-surface-variant mt-1">Ajuste a busca ou os filtros.</p></div>`;
      return;
    }
    list.innerHTML = items.map((m) => card(m, q)).join('');
    list.querySelectorAll('[data-id]').forEach((el) => el.addEventListener('click', () => navigate(`#/meeting/${el.dataset.id}`)));
    list.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation(); // don't open the card
        const id = btn.dataset.del;
        const target = meetings.find((x) => x.id === id);
        const ok = window.confirm(`Excluir a reunião "${target?.title || ''}"? Transcrição, ata e áudio serão apagados do dispositivo. Esta ação não pode ser desfeita.`);
        if (!ok) return;
        btn.disabled = true;
        try {
          await removeMeeting(id);
          meetings = meetings.filter((x) => x.id !== id);
          renderStats(meetings);
          applyAndDraw();
        } catch (e) {
          btn.disabled = false;
          window.alert(`Falha ao excluir: ${e.message}`);
        }
      });
    });
  }
  function cmpNewest(a, b) { return new Date(b.created_at) - new Date(a.created_at); }

  applyAndDraw();

  // --- wire controls ---
  searchEl.addEventListener('input', (e) => { state.q = e.target.value; applyAndDraw(); });
  root.querySelector('#f-sort').addEventListener('change', (e) => { state.sort = e.target.value; applyAndDraw(); });
  root.querySelector('#f-provider').addEventListener('change', (e) => { state.provider = e.target.value; applyAndDraw(); });
  root.querySelector('#f-folder').addEventListener('change', (e) => { state.folder = e.target.value; applyAndDraw(); });
  root.querySelector('#f-from').addEventListener('change', (e) => { state.from = e.target.value; applyAndDraw(); });
  root.querySelector('#f-to').addEventListener('change', (e) => { state.to = e.target.value; applyAndDraw(); });
  root.querySelectorAll('.ftag').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.ftag;
      const on = btn.classList.toggle('border-primary');
      btn.classList.toggle('bg-primary/20', on);
      btn.classList.toggle('text-primary', on);
      if (on) activeTags.add(t); else activeTags.delete(t);
      applyAndDraw();
    });
  });
}
