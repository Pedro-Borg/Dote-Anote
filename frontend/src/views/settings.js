/** Settings — Artificial Intelligence + Storage. Full-local: no backend/server. */
import { topBar, bottomNav, esc } from '../ui/shell.js';
import { navigate } from '../router.js';
import { testTranscription, listModels } from '../api.js';
import { getRetention, setRetention, RETENTION_KEEP, RETENTION_DELETE } from '../storage/localFiles.js';
import {
  getProviderSettings, setProviderSettings,
  PROVIDERS, PROVIDER_CUSTOM, LANGUAGES, canTranscribe,
} from '../storage/providerSettings.js';

const MODEL_PLACEHOLDER = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  groq: 'llama-3.3-70b-versatile',
  claude: 'claude-3-5-sonnet-20241022',
  openrouter: 'openai/gpt-4o-mini',
  custom: 'nome-do-modelo',
};

// How each provider transcribes audio, shown as a hint under the picker.
const STT_NOTE = {
  gemini: 'Transcreve áudio nativamente (recomendado).',
  openai: 'Transcreve via Whisper (whisper-1). O campo Model define só a ata.',
  groq: 'Transcreve via Whisper (whisper-large-v3-turbo), rápido. O Model define só a ata.',
  openrouter: 'Só transcreve com um modelo que aceite áudio (ex.: google/gemini-2.5-flash).',
  custom: 'Transcreve via Whisper no seu endpoint (/v1/audio/transcriptions).',
  claude: 'Não transcreve áudio — gera apenas a ata a partir de uma transcrição.',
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
          <p class="text-on-surface-variant text-label-sm font-label-sm mt-1">O dispositivo fala direto com o provedor escolhido. Transcrição via Gemini, Groq, OpenAI, OpenRouter ou endpoint Custom; a ata pode ser gerada por qualquer provedor.</p>
        </div>

        <div>
          <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">Provider</label>
          <select id="ai-provider" class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-body-md text-on-surface">
            ${PROVIDERS.map((p) => `<option value="${p.id}" ${prov.provider === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
          </select>
          <p id="ai-stt-note" class="text-label-sm font-label-sm mt-2 flex items-start gap-1"></p>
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

        <div id="ai-baseurl-row" class="${prov.provider === PROVIDER_CUSTOM ? '' : 'hidden'}">
          ${field('ai-baseurl', 'Base URL <span class="opacity-60 normal-case font-normal">(endpoint OpenAI-compatível)</span>', prov.baseUrl, 'https://seu-endpoint (sem /v1)', 'url', 'inputmode="url" autocomplete="off"')}
        </div>

        <div>
          <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">Model <span id="ai-model-status" class="opacity-60 normal-case font-normal">(opcional)</span></label>
          <select id="ai-model-select" class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-body-md text-on-surface hidden"></select>
          <input id="ai-model" type="text" value="${esc(prov.model)}" placeholder="${esc(MODEL_PLACEHOLDER[prov.provider] || '')}" autocomplete="off"
            class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-code-md text-on-surface" />
          <p id="ai-model-hint" class="text-label-sm font-label-sm text-on-secondary-container mt-2 hidden"></p>
        </div>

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
  const aiBaseUrlRow = root.querySelector('#ai-baseurl-row');
  const aiModel = root.querySelector('#ai-model');
  const aiModelSelect = root.querySelector('#ai-model-select');
  const aiModelStatus = root.querySelector('#ai-model-status');
  const aiModelHint = root.querySelector('#ai-model-hint');
  const aiTemp = root.querySelector('#ai-temp');
  const aiTempVal = root.querySelector('#ai-temp-val');
  const aiLang = root.querySelector('#ai-lang');
  const aiMsg = root.querySelector('#ai-msg');
  const aiSttNote = root.querySelector('#ai-stt-note');
  const aiShow = (t, ok) => { aiMsg.textContent = t; aiMsg.className = `text-label-sm font-label-sm ${ok ? 'text-primary' : 'text-error'}`; aiMsg.classList.remove('hidden'); };

  // Show how the selected provider handles audio (transcription vs minutes-only).
  const renderSttNote = (provider) => {
    const ok = canTranscribe(provider);
    const icon = ok ? 'graphic_eq' : 'info';
    aiSttNote.className = `text-label-sm font-label-sm mt-2 flex items-start gap-1 ${ok ? 'text-on-secondary-container' : 'text-error'}`;
    aiSttNote.innerHTML = `<span class="material-symbols-outlined text-[14px] leading-4">${icon}</span><span>${esc(STT_NOTE[provider] || '')}</span>`;
  };
  renderSttNote(prov.provider);

  const aiForm = () => ({
    provider: aiProvider.value,
    apiKey: aiKey.value.trim(),
    baseUrl: aiBaseUrl.value.trim(),
    model: aiModel.value.trim(),
    temperature: parseFloat(aiTemp.value),
    language: aiLang.value,
  });

  aiTemp.addEventListener('input', () => { aiTempVal.textContent = parseFloat(aiTemp.value).toFixed(1); });

  // --- Model dropdown: auto-populated once the API key is recognized ---
  const OTHER = '__other__';
  let modelReqSeq = 0; // guards against out-of-order async responses

  const showModelManual = (hint) => {
    aiModelSelect.classList.add('hidden');
    aiModel.classList.remove('hidden');
    if (hint) { aiModelHint.textContent = hint; aiModelHint.classList.remove('hidden'); }
    else aiModelHint.classList.add('hidden');
  };

  const populateModels = (models) => {
    const saved = aiModel.value.trim();
    const inList = saved && models.includes(saved);
    const opts = models.map((m) => `<option value="${esc(m)}" ${m === saved ? 'selected' : ''}>${esc(m)}</option>`);
    opts.push(`<option value="${OTHER}" ${saved && !inList ? 'selected' : ''}>✎ Outro (digitar manualmente)…</option>`);
    aiModelSelect.innerHTML = opts.join('');
    aiModelSelect.classList.remove('hidden');
    aiModelHint.classList.add('hidden');
    if (saved && !inList) {
      // A previously-saved custom model that isn't in the list -> keep manual field.
      aiModel.classList.remove('hidden');
    } else {
      if (!saved) aiModel.value = aiModelSelect.value; // adopt the first model
      aiModel.classList.add('hidden');
    }
  };

  const loadModels = async () => {
    const cfg = aiForm();
    if (!cfg.apiKey) { showModelManual(); aiModelStatus.textContent = '(opcional)'; return; }
    if (cfg.provider === PROVIDER_CUSTOM && !cfg.baseUrl) {
      showModelManual('Informe a Base URL para listar modelos.');
      aiModelStatus.textContent = '(opcional)';
      return;
    }
    const seq = ++modelReqSeq;
    aiModelStatus.textContent = '(carregando modelos…)';
    try {
      const models = await listModels(cfg);
      if (seq !== modelReqSeq) return; // a newer request superseded this one
      if (!models.length) {
        showModelManual('Nenhum modelo retornado — digite manualmente.');
        aiModelStatus.textContent = '(opcional)';
        return;
      }
      populateModels(models);
      aiModelStatus.textContent = `(${models.length} modelo${models.length > 1 ? 's' : ''})`;
    } catch (e) {
      if (seq !== modelReqSeq) return;
      showModelManual('Não foi possível listar modelos — digite manualmente.');
      aiModelStatus.textContent = '(opcional)';
    }
  };

  aiModelSelect.addEventListener('change', () => {
    if (aiModelSelect.value === OTHER) {
      aiModel.classList.remove('hidden');
      aiModel.value = '';
      aiModel.focus();
    } else {
      aiModel.value = aiModelSelect.value;
      aiModel.classList.add('hidden');
    }
  });

  let keyDebounce;
  aiKey.addEventListener('input', () => {
    clearTimeout(keyDebounce);
    keyDebounce = setTimeout(loadModels, 700);
  });
  aiBaseUrl.addEventListener('change', loadModels);

  aiProvider.addEventListener('change', () => {
    renderSttNote(aiProvider.value);
    aiModel.placeholder = MODEL_PLACEHOLDER[aiProvider.value] || '';
    // Base URL only applies to Custom; hide it for providers with a fixed endpoint.
    const isCustom = aiProvider.value === PROVIDER_CUSTOM;
    aiBaseUrlRow.classList.toggle('hidden', !isCustom);
    if (isCustom) aiBaseUrl.placeholder = 'https://seu-endpoint (sem /v1)';
    // Provider changed -> old model list is stale.
    aiModelSelect.classList.add('hidden');
    aiModel.classList.remove('hidden');
    loadModels();
  });

  // Auto-load models on entry if a key is already saved.
  if (prov.apiKey) loadModels();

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
      loadModels(); // refresh the model dropdown now that the key is confirmed
    } catch (e) {
      aiShow(`Falha: ${e.message}`, false);
    }
  });
}
