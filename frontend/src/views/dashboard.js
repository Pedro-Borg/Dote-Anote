/** Dashboard / "Painel de Gravações" — reuses the Stitch mockup markup. */
import { listMeetings } from '../api.js';
import { topBar, bottomNav, fmtDate, statusChip, esc } from '../ui/shell.js';
import { navigate } from '../router.js';

function card(m) {
  const preview = m.transcription?.[0]?.text || m.minutes?.summary || 'Sem prévia disponível ainda.';
  return `
  <div class="obsidian-card rounded-lg p-5 cursor-pointer active:scale-[0.98]" data-id="${esc(m.id)}">
    <div class="flex justify-between items-start mb-3">
      <div>
        <h3 class="font-headline-lg-mobile text-on-surface mb-1">${esc(m.title)}</h3>
        <div class="flex items-center gap-4 text-on-surface-variant font-label-sm text-label-sm">
          <span class="flex items-center gap-1"><span class="material-symbols-outlined text-[16px] text-primary">calendar_today</span> ${fmtDate(m.created_at)}</span>
          ${statusChip(m.status)}
        </div>
      </div>
      <span class="material-symbols-outlined text-on-secondary-container">more_vert</span>
    </div>
    <p class="font-body-md text-on-surface-variant line-clamp-2 italic opacity-80">${esc(preview)}</p>
  </div>`;
}

export async function render(root) {
  root.innerHTML = `
    ${topBar()}
    <main class="px-margin pb-40 max-w-container-max mx-auto">
      <section class="mt-8 mb-6">
        <h2 class="font-headline-lg text-headline-lg text-on-background mb-1">Dote-anote</h2>
        <p class="font-body-md text-on-surface-variant">Grave reuniões com inteligência artificial.</p>
      </section>
      <div class="relative mb-margin">
        <div class="absolute inset-y-0 left-4 flex items-center pointer-events-none">
          <span class="material-symbols-outlined text-primary">search</span>
        </div>
        <input id="search" class="w-full bg-surface-container-low border border-outline-variant rounded-xl py-3 pl-12 pr-4 focus:ring-1 focus:ring-primary focus:border-primary transition-all outline-none font-body-md text-on-surface placeholder:text-on-secondary-container/50" placeholder="Buscar nas transcrições..." type="text" />
      </div>
      <div id="list" class="grid grid-cols-1 gap-4">
        <p class="text-on-surface-variant font-label-sm">Carregando...</p>
      </div>
    </main>

    <div class="fixed bottom-28 left-1/2 -translate-x-1/2 z-[60]">
      <button id="fab" class="flex items-center justify-center w-20 h-20 bg-[#ff0000] text-white rounded-full glow-red active:scale-90 transition-all duration-300" aria-label="Gravar">
        <span class="material-symbols-outlined text-[40px]">mic</span>
      </button>
    </div>
    ${bottomNav('history')}
  `;

  const list = root.querySelector('#list');
  let meetings = [];
  try {
    meetings = await listMeetings();
  } catch (e) {
    list.innerHTML = `<div class="obsidian-card rounded-lg p-5"><p class="text-error font-label-sm">Backend inacessível: ${esc(e.message)}</p><p class="text-on-surface-variant text-body-md mt-2">Verifique se o backend está rodando e o endereço configurado.</p></div>`;
    wireStatic(root);
    return;
  }

  const draw = (items) => {
    if (!items.length) {
      list.innerHTML = `<div class="obsidian-card rounded-lg p-8 text-center"><span class="material-symbols-outlined text-primary text-4xl">graphic_eq</span><p class="text-on-surface mt-3 font-headline-lg-mobile">Nenhuma gravação ainda</p><p class="text-on-surface-variant mt-1">Toque no microfone para iniciar.</p></div>`;
      return;
    }
    list.innerHTML = items.map(card).join('');
    list.querySelectorAll('[data-id]').forEach((el) => {
      el.addEventListener('click', () => navigate(`#/meeting/${el.dataset.id}`));
    });
  };
  draw(meetings);

  root.querySelector('#search').addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    draw(
      meetings.filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          (m.transcription || []).some((t) => (t.text || '').toLowerCase().includes(q)),
      ),
    );
  });

  wireStatic(root);
}

function wireStatic(root) {
  root.querySelector('#fab')?.addEventListener('click', () => navigate('#/rec'));
}
