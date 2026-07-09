/** Shared chrome (top app bar + bottom navigation) reused across screens. */

export function topBar({ pulse = false } = {}) {
  return `
  <header class="bg-surface sticky top-0 z-50 flex justify-between items-center px-margin py-4 w-full border-b border-surface-container-highest shadow-[0_0_12px_rgba(255,85,64,0.3)]">
    <a href="#/" class="flex items-center gap-3">
      <span class="material-symbols-outlined text-primary text-3xl">graphic_eq</span>
      <h1 class="font-headline-lg-mobile text-headline-lg-mobile tracking-tighter text-primary uppercase leading-none">Dote-anote</h1>
    </a>
    <div class="flex items-center gap-3">
      ${pulse ? '<span class="inline-block w-2.5 h-2.5 rounded-full bg-primary recording-pulse"></span>' : ''}
      <a href="#/settings" aria-label="Configurações" class="material-symbols-outlined text-on-surface-variant hover:text-primary-container transition-colors active:scale-95 duration-100">settings</a>
    </div>
  </header>`;
}

/** active: 'transcribe' | 'history' | 'analytics' | 'archive' */
export function bottomNav(active = 'history') {
  const item = (key, icon, label, href) => {
    const on = active === key;
    const cls = on
      ? 'text-primary drop-shadow-[0_0_8px_rgba(255,85,64,0.6)]'
      : 'text-on-secondary-container opacity-60 hover:opacity-100';
    return `<a data-nav="${key}" href="${href}" class="flex flex-col items-center justify-center ${cls} active:brightness-125 transition-all">
      <span class="material-symbols-outlined">${icon}</span>
      <span class="font-label-sm text-label-sm uppercase mt-1">${label}</span>
    </a>`;
  };
  return `
  <nav class="fixed bottom-0 left-0 w-full z-50 flex justify-around items-center px-4 py-3 bg-surface-container/80 backdrop-blur-md border-t border-surface-container-highest shadow-[0_-4px_12px_rgba(255,85,64,0.2)]">
    ${item('transcribe', 'mic', 'Transcribe', '#/rec')}
    ${item('history', 'history', 'History', '#/')}
    ${item('analytics', 'query_stats', 'Analytics', '#/')}
    ${item('archive', 'inventory_2', 'Archive', '#/')}
  </nav>`;
}

const STATUS_LABEL = {
  created: 'Criada',
  recording: 'Gravando',
  audio_uploaded: 'Áudio enviado',
  processing: 'Processando',
  completed: 'Concluída',
  failed: 'Falhou',
};

export function statusLabel(status) {
  return STATUS_LABEL[status] || status;
}

export function statusChip(status) {
  const color =
    status === 'completed'
      ? 'text-primary border-primary/50'
      : status === 'failed'
        ? 'text-error border-error/50'
        : 'text-on-secondary-container border-surface-container-highest';
  return `<span class="px-2 py-0.5 rounded border ${color} font-label-sm text-label-sm uppercase tracking-widest">${statusLabel(status)}</span>`;
}

export function fmtDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('pt-BR', {
      day: '2-digit', month: 'short', year: 'numeric',
    });
  } catch (_) {
    return iso;
  }
}

/** Escape user/model text before injecting into innerHTML. */
export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
