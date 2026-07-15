/** Settings — Artificial Intelligence + Storage. Full-local: no backend/server. */
import { topBar, bottomNav, esc } from '../ui/shell.js';
import { navigate } from '../router.js';
import { testTranscription } from '../api.js';
import { getRetention, setRetention, RETENTION_KEEP, RETENTION_DELETE } from '../storage/localFiles.js';
import {
  getProviderSettings, setProviderSettings,
  PROVIDERS, PROVIDER_CUSTOM, LANGUAGES,
} from '../storage/providerSettings.js';

const MODEL_PLACEHOLDER = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  claude: 'claude-3-5-sonnet-20241022',
  openrouter: 'openai/gpt-4o-mini',
  custom: 'nome-do-modelo',
};

export async function render(root) {
  const retention = getRetention();
  const prov = getProviderSettings();

  const field = (id, label, value, placeholder, type = 'text', extra = '') => `
    <div>
      <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">${label}</label>
      <input id="${id}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${extra}
        class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-code-md text-on-surface" />
    </div>`;

  root.innerHTML = `
    ${topBar()}
    <main class="max-w-xl mx-auto px-container-padding pb-40">
      <button id="back" class="mt-6 mb-4 flex items-center gap-1 text-on-surface-variant hover:text-primary transition-colors font-label-sm uppercase tracking-widest">
        <span class="material-symbols-outlined text-[18px]">arrow_back</span> Voltar
      </button>

      <section class="mb-8">
        <h2 class="text-headline-md font-headline-md text-white uppercase tracking-tight mb-1">Configurações</h2>
        <p class="text-on-surface-variant text-label-sm font-label-sm">App local — nenhum servidor necessário. Só a sua API.</p>
      </section>

      <!-- ========== ARTIFICIAL INTELLIGENCE ========== -->
      <div class="vader-card rounded-[18px] p-6 space-y-5">
        <div>
          <h3 class="text-label-sm text-primary uppercase font-bold tracking-widest">Artificial Intelligence</h3>
          <p class="text-on-surface-variant text-label-sm font-label-sm mt-1">O dispositivo fala direto com o provedor escolhido. Transcrição on-device usa Google Gemini; a ata pode ser gerada por qualquer provedor.</p>
        </div>

        <div>
          <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">Provider</label>
          <select id="ai-provider" class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-body-md text-on-surface">
            ${PROVIDERS.map((p) => `<option value="${p.id}" ${prov.provider === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
          </select>
        </div>

        <div>
          <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">API Key</label>
          <div class="mt-2 flex gap-2">
            <input id="ai-key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"
              value="${esc(prov.apiKey)}" placeholder="••••••••••••"
              class="flex-1 bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-code-md text-on-surface" />
            <button id="ai-reveal" type="button" aria-label="Mostrar/ocultar" class="px-3 rounded-lg border border-surface-container-highest text-on-surface-variant hover:text-primary hover:border-primary"><span class="material-symbols-outlined text-[20px]">visibility</span></button>
          </div>
        </div>

        ${field('ai-baseurl', 'Base URL <span class="opacity-60 normal-case font-normal">(opcional)</span>', prov.baseUrl, 'https://api.openai.com', 'url', 'inputmode="url" autocomplete="off"')}
        ${field('ai-model', 'Model <span class="opacity-60 normal-case font-normal">(opcional)</span>', prov.model, MODEL_PLACEHOLDER[prov.provider] || '', 'text', 'autocomplete="off"')}

        <div>
          <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">Temperature <span id="ai-temp-val" class="text-primary">${prov.temperature.toFixed(1)}</span></label>
          <input id="ai-temp" type="range" min="0" max="2" step="0.1" value="${prov.temperature}" class="mt-3 w-full accent-[#ff1a1a]" />
          <div class="flex justify-between text-label-sm text-on-secondary-container font-label-sm"><span>0.0</span><span>2.0</span></div>
        </div>

        <div>
          <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">Transcription language</label>
          <select id="ai-lang" class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-body-md text-on-surface">
            ${LANGUAGES.map((l) => `<option value="${l.id}" ${prov.language === l.id ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}
          </select>
        </div>

        <div class="flex flex-wrap gap-3">
          <button id="ai-save" class="bg-[#ff1a1a] text-white px-6 py-3 rounded-lg font-bold uppercase tracking-widest flex items-center gap-2 active:scale-95 transition-transform shadow-[0_0_20px_rgba(255,26,26,0.4)]"><span class="material-symbols-outlined text-[18px]">save</span> Save AI Settings</button>
          <button id="ai-test" class="border border-surface-container-highest text-on-surface-variant hover:text-primary hover:border-primary px-6 py-3 rounded-lg font-bold uppercase tracking-widest flex items-center gap-2 active:scale-95 transition-transform"><span class="material-symbols-outlined text-[18px]">wifi_tethering</span> Test Connection</button>
        </div>
        <p id="ai-msg" class="text-label-sm font-label-sm hidden"></p>
        <p class="text-on-secondary-container text-label-sm font-label-sm border-t border-surface-container-highest pt-4">
          <span class="material-symbols-outlined text-[14px] align-middle">lock</span>
          Your API key is encrypted locally and never sent anywhere except the selected provider.
        </p>
      </div>

      <!-- ========== STORAGE ========== -->
      <div class="vader-card rounded-[18px] p-6 mt-6 space-y-4">
        <div>
          <h3 class="text-label-sm text-primary uppercase font-bold tracking-widest">Storage</h3>
          <p class="text-on-surface-variant text-label-sm font-label-sm mt-1">Audio retention</p>
        </div>
        <label class="flex items-start gap-3 cursor-pointer">
          <input type="radio" name="retention" value="${RETENTION_KEEP}" class="mt-1 accent-[#ff1a1a]" ${retention === RETENTION_KEEP ? 'checked' : ''} />
          <span><span class="text-on-surface font-body-md">Keep audio after transcription</span><span class="block text-on-secondary-container text-label-sm font-label-sm">Default</span></span>
        </label>
        <label class="flex items-start gap-3 cursor-pointer">
          <input type="radio" name="retention" value="${RETENTION_DELETE}" class="mt-1 accent-[#ff1a1a]" ${retention === RETENTION_DELETE ? 'checked' : ''} />
          <span><span class="text-on-surface font-body-md">Delete audio after successful transcription</span></span>
        </label>
        <p class="text-on-secondary-container text-label-sm font-label-sm">O áudio só será excluído depois que a transcrição e a ata forem geradas com sucesso. Nada mais é removido.</p>
        <p id="retention-msg" class="text-label-sm font-label-sm text-primary hidden"></p>
      </div>

      <a href="#/about" class="mt-6 flex items-center gap-1 text-on-surface-variant hover:text-primary transition-colors font-label-sm uppercase tracking-widest">
        <span class="material-symbols-outlined text-[18px]">info</span> Sobre
      </a>
    </main>
    ${bottomNav('history')}
  `;

  root.querySelector('#back').addEventListener('click', () => navigate('#/'));

  // --- Storage (auto-save) ---
  const retMsg = root.querySelector('#retention-msg');
  root.querySelectorAll('input[name="retention"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      const val = setRetention(e.target.value);
      retMsg.textContent = val === RETENTION_DELETE ? 'Salvo: excluir após transcrição.' : 'Salvo: manter áudio.';
      retMsg.classList.remove('hidden');
    });
  });

  // --- AI ---
  const aiProvider = root.querySelector('#ai-provider');
  const aiKey = root.querySelector('#ai-key');
  const aiBaseUrl = root.querySelector('#ai-baseurl');
  const aiModel = root.querySelector('#ai-model');
  const aiTemp = root.querySelector('#ai-temp');
  const aiTempVal = root.querySelector('#ai-temp-val');
  const aiLang = root.querySelector('#ai-lang');
  const aiMsg = root.querySelector('#ai-msg');
  const aiShow = (t, ok) => { aiMsg.textContent = t; aiMsg.className = `text-label-sm font-label-sm ${ok ? 'text-primary' : 'text-error'}`; aiMsg.classList.remove('hidden'); };

  const aiForm = () => ({
    provider: aiProvider.value,
    apiKey: aiKey.value.trim(),
    baseUrl: aiBaseUrl.value.trim(),
    model: aiModel.value.trim(),
    temperature: parseFloat(aiTemp.value),
    language: aiLang.value,
  });

  aiTemp.addEventListener('input', () => { aiTempVal.textContent = parseFloat(aiTemp.value).toFixed(1); });
  aiProvider.addEventListener('change', () => {
    aiModel.placeholder = MODEL_PLACEHOLDER[aiProvider.value] || '';
    aiBaseUrl.placeholder = aiProvider.value === PROVIDER_CUSTOM ? 'https://seu-endpoint/v1 (obrigatório)' : (aiProvider.value === 'claude' ? 'https://api.anthropic.com' : 'https://api.openai.com');
  });

  root.querySelector('#ai-reveal').addEventListener('click', () => {
    const icon = root.querySelector('#ai-reveal .material-symbols-outlined');
    if (aiKey.type === 'password') { aiKey.type = 'text'; icon.textContent = 'visibility_off'; }
    else { aiKey.type = 'password'; icon.textContent = 'visibility'; }
  });

  root.querySelector('#ai-save').addEventListener('click', () => {
    setProviderSettings(aiForm());
    aiKey.type = 'password';
    root.querySelector('#ai-reveal .material-symbols-outlined').textContent = 'visibility';
    aiShow(`Salvo. Provider: ${aiProvider.options[aiProvider.selectedIndex].text}.`, true);
  });

  root.querySelector('#ai-test').addEventListener('click', async () => {
    aiShow('Testando conexão com o provedor...', true);
    try {
      const res = await testTranscription(aiForm());
      aiShow(`Conexão OK (${res.provider}).`, true);
    } catch (e) {
      aiShow(`Falha: ${e.message}`, false);
    }
  });
}
