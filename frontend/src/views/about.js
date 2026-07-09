/** About — product identity (name, version, description). Reuses the dark theme. */
import { topBar, bottomNav } from '../ui/shell.js';
import { navigate } from '../router.js';

export async function render(root) {
  root.innerHTML = `
    ${topBar()}
    <main class="max-w-xl mx-auto px-container-padding pb-40">
      <button id="back" class="mt-6 mb-4 flex items-center gap-1 text-on-surface-variant hover:text-primary transition-colors font-label-sm uppercase tracking-widest">
        <span class="material-symbols-outlined text-[18px]">arrow_back</span> Voltar
      </button>

      <section class="mb-8 text-center">
        <span class="material-symbols-outlined text-primary text-5xl">graphic_eq</span>
        <h1 class="mt-2 font-headline-lg text-headline-lg text-primary uppercase tracking-tighter">Dote-anote</h1>
        <p class="text-on-surface-variant font-label-sm uppercase tracking-widest mt-1">Grave. Transcreva. Organize.</p>
      </section>

      <div class="vader-card rounded-xl p-6 space-y-5">
        <div>
          <span class="text-label-sm text-primary uppercase font-bold tracking-widest">Aplicativo</span>
          <p class="text-on-surface font-body-md mt-1">Dote-anote</p>
        </div>
        <div>
          <span class="text-label-sm text-primary uppercase font-bold tracking-widest">Versão</span>
          <p class="text-on-surface font-code-md mt-1">1.0.0</p>
        </div>
        <div>
          <span class="text-label-sm text-primary uppercase font-bold tracking-widest">Descrição</span>
          <p class="text-on-surface-variant font-body-md mt-1 leading-relaxed">
            Dote-anote é um assistente inteligente para gravação de reuniões,
            transcrição automática, identificação de participantes e geração de
            atas utilizando Inteligência Artificial.
          </p>
        </div>
      </div>
    </main>
    ${bottomNav('history')}
  `;

  root.querySelector('#back').addEventListener('click', () => navigate('#/settings'));
}
