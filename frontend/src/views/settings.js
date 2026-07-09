/** Settings — configure the Backend URL (persisted locally). Reuses the dark theme. */
import { topBar, bottomNav, esc } from '../ui/shell.js';
import { navigate } from '../router.js';
import {
  getApiBase, getDefaultApiBase, getBackendUrlOverride, setBackendUrl, platform,
} from '../config.js';
import { checkHealth } from '../api.js';
import { getRetention, setRetention, RETENTION_KEEP, RETENTION_DELETE } from '../storage/localFiles.js';

export async function render(root) {
  const current = getApiBase();
  const override = getBackendUrlOverride();
  const fallback = getDefaultApiBase();
  const current_retention = getRetention();

  root.innerHTML = `
    ${topBar()}
    <main class="max-w-xl mx-auto px-container-padding pb-40">
      <button id="back" class="mt-6 mb-4 flex items-center gap-1 text-on-surface-variant hover:text-primary transition-colors font-label-sm uppercase tracking-widest">
        <span class="material-symbols-outlined text-[18px]">arrow_back</span> Voltar
      </button>

      <section class="mb-8">
        <h2 class="text-headline-md font-headline-md text-white uppercase tracking-tight mb-1">Configurações</h2>
        <p class="text-on-surface-variant">Endereço do backend usado em todas as chamadas.</p>
      </section>

      <div class="vader-card rounded-xl p-6 space-y-5">
        <div>
          <label class="text-label-sm text-primary uppercase font-bold tracking-widest">Backend URL</label>
          <input id="url" type="url" inputmode="url" autocomplete="off"
            value="${esc(override)}" placeholder="${esc(fallback)}"
            class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-code-md text-on-surface" />
          <p class="mt-2 text-on-surface-variant text-label-sm font-label-sm">
            Em uso agora: <span class="text-primary font-code-md">${esc(current)}</span>
          </p>
          <p class="text-on-secondary-container text-label-sm font-label-sm">
            Vazio = padrão automático (<span class="font-code-md">${esc(fallback)}</span>${platform === 'android' ? ' — emulador' : ''}).
          </p>
        </div>

        <div class="flex flex-wrap gap-3">
          <button id="save" class="bg-[#ff0000] text-white px-6 py-3 rounded-lg font-bold uppercase tracking-widest flex items-center gap-2 active:scale-95 transition-transform shadow-[0_0_20px_rgba(255,0,0,0.4)]">
            <span class="material-symbols-outlined text-[18px]">save</span> Salvar
          </button>
          <button id="test" class="border border-surface-container-highest text-on-surface-variant hover:text-primary hover:border-primary px-6 py-3 rounded-lg font-bold uppercase tracking-widest flex items-center gap-2 active:scale-95 transition-transform">
            <span class="material-symbols-outlined text-[18px]">wifi_tethering</span> Testar
          </button>
          <button id="reset" class="text-on-secondary-container hover:text-error px-4 py-3 rounded-lg uppercase tracking-widest font-label-sm">
            Limpar
          </button>
        </div>

        <p id="msg" class="text-label-sm font-label-sm hidden"></p>
      </div>

      <div class="vader-card rounded-xl p-6 mt-6 space-y-4">
        <div>
          <h4 class="text-label-sm text-primary uppercase font-bold tracking-widest">Áudio após transcrição</h4>
          <p class="text-on-surface-variant text-label-sm font-label-sm mt-1">O que fazer com o áudio no dispositivo depois que a transcrição é concluída com sucesso.</p>
        </div>
        <label class="flex items-start gap-3 cursor-pointer">
          <input type="radio" name="retention" value="${RETENTION_KEEP}" class="mt-1 accent-[#ff0000]" ${current_retention === RETENTION_KEEP ? 'checked' : ''} />
          <span>
            <span class="text-on-surface font-body-md">Manter áudio no dispositivo</span>
            <span class="block text-on-secondary-container text-label-sm font-label-sm">Padrão — nada é apagado.</span>
          </span>
        </label>
        <label class="flex items-start gap-3 cursor-pointer">
          <input type="radio" name="retention" value="${RETENTION_DELETE}" class="mt-1 accent-[#ff0000]" ${current_retention === RETENTION_DELETE ? 'checked' : ''} />
          <span>
            <span class="text-on-surface font-body-md">Excluir áudio após transcrição</span>
            <span class="block text-on-secondary-container text-label-sm font-label-sm">Remove o áudio só depois que transcrição e ata forem gerados e salvos. Transcrição e ata são mantidas.</span>
          </span>
        </label>
        <p id="retention-msg" class="text-label-sm font-label-sm text-primary hidden"></p>
      </div>

      <div class="vader-card rounded-xl p-5 mt-6">
        <h4 class="text-label-sm text-primary uppercase font-bold tracking-widest mb-2">Dicas</h4>
        <ul class="text-on-surface-variant text-body-md space-y-1 list-disc pl-5">
          <li>Navegador: <span class="font-code-md">http://localhost:8000</span></li>
          <li>Emulador Android: <span class="font-code-md">http://10.0.2.2:8000</span></li>
          <li>Celular físico: <span class="font-code-md">http://SEU_IP_LAN:8000</span> (mesma Wi-Fi)</li>
        </ul>
      </div>

      <a href="#/about" class="mt-6 flex items-center gap-1 text-on-surface-variant hover:text-primary transition-colors font-label-sm uppercase tracking-widest">
        <span class="material-symbols-outlined text-[18px]">info</span> Sobre
      </a>
    </main>
    ${bottomNav('history')}
  `;

  const msg = root.querySelector('#msg');
  const show = (text, ok) => {
    msg.textContent = text;
    msg.className = `text-label-sm font-label-sm ${ok ? 'text-primary' : 'text-error'}`;
  };

  root.querySelector('#back').addEventListener('click', () => navigate('#/'));

  const retMsg = root.querySelector('#retention-msg');
  root.querySelectorAll('input[name="retention"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      const val = setRetention(e.target.value);
      retMsg.textContent = val === RETENTION_DELETE
        ? 'Salvo: o áudio será excluído após a transcrição.'
        : 'Salvo: o áudio será mantido no dispositivo.';
      retMsg.classList.remove('hidden');
    });
  });

  root.querySelector('#save').addEventListener('click', () => {
    const val = setBackendUrl(root.querySelector('#url').value);
    show(val ? `Salvo: ${val}` : 'Limpo — usando padrão automático.', true);
  });

  root.querySelector('#reset').addEventListener('click', () => {
    setBackendUrl('');
    root.querySelector('#url').value = '';
    show('Limpo — usando padrão automático.', true);
  });

  root.querySelector('#test').addEventListener('click', async () => {
    const typed = root.querySelector('#url').value.trim();
    const target = (typed || fallback).replace(/\/$/, '');
    show(`Testando ${target} ...`, true);
    try {
      const h = await checkHealth(target);
      show(`OK — backend ativo. Gemini configurado: ${h.gemini_configured ? 'sim' : 'não'}.`, true);
    } catch (e) {
      show(`Falha ao conectar: ${e.message}`, false);
    }
  });
}
