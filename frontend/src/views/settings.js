/** Settings — Artificial Intelligence (two providers: transcription + minutes)
 *  + Storage. Full-local: no backend/server. */
import { topBar, bottomNav, esc } from '../ui/shell.js';
import { navigate } from '../router.js';
import { testTranscription, listModels } from '../api.js';
import { getRetention, setRetention, RETENTION_KEEP, RETENTION_DELETE } from '../storage/localFiles.js';
import {
  getSttSettings, setSttSettings, getAtaSettings, setAtaSettings,
  getLanguage, setLanguage,
  PROVIDERS, STT_PROVIDER_LIST, PROVIDER_CUSTOM, LANGUAGES,
} from '../storage/providerSettings.js';

const MODEL_PLACEHOLDER = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  groq: 'llama-3.3-70b-versatile',
  claude: 'claude-3-5-sonnet-20241022',
  openrouter: 'openai/gpt-4o-mini',
  custom: 'nome-do-modelo',
};

// Short capability note per provider, shown under the transcription picker.
const STT_NOTE = {
  gemini: 'Áudio nativo. Recomendado.',
  openai: 'Whisper (whisper-1). O campo Model define apenas o teste/ata.',
  groq: 'Whisper large-v3-turbo — rápido e barato. Ideal pra transcrever.',
  openrouter: 'Só transcreve com um modelo que aceite áudio (ex.: google/gemini-2.5-flash).',
  custom: 'Whisper no seu endpoint (/v1/audio/transcriptions).',
};

export async function render(root) {
  const retention = getRetention();
  const stt = getSttSettings();
  const ata = getAtaSettings();
  const language = getLanguage();

  // A full provider card (provider, key, base URL, model, optional temperature,
  // test + save). `prefix` namespaces the DOM ids so we can render it twice.
  const providerCard = (prefix, title, subtitle, cfg, providerList, opts = {}) => `
    <div class="vader-card rounded-[18px] p-6 space-y-5">
      <div>
        <h3 class="text-label-sm text-primary uppercase font-bold tracking-widest">${title}</h3>
        <p class="text-on-surface-variant text-label-sm font-label-sm mt-1">${subtitle}</p>
      </div>

      <div>
        <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">Provider</label>
        <select id="${prefix}-provider" class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-body-md text-on-surface">
          ${providerList.map((p) => `<option value="${p.id}" ${cfg.provider === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
        </select>
        ${opts.notes ? `<p id="${prefix}-note" class="text-label-sm font-label-sm text-on-secondary-container mt-2"></p>` : ''}
      </div>

      <div>
        <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">API Key</label>
        <div class="mt-2 flex gap-2">
          <input id="${prefix}-key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"
            value="${esc(cfg.apiKey)}" placeholder="••••••••••••"
            class="flex-1 bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-code-md text-on-surface" />
          <button id="${prefix}-reveal" type="button" aria-label="Mostrar/ocultar" class="px-3 rounded-lg border border-surface-container-highest text-on-surface-variant hover:text-primary hover:border-primary"><span class="material-symbols-outlined text-[20px]">visibility</span></button>
        </div>
      </div>

      <div id="${prefix}-baseurl-row" class="${cfg.provider === PROVIDER_CUSTOM ? '' : 'hidden'}">
        <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">Base URL <span class="opacity-60 normal-case font-normal">(endpoint OpenAI-compatível)</span></label>
        <input id="${prefix}-baseurl" type="url" inputmode="url" autocomplete="off" value="${esc(cfg.baseUrl)}" placeholder="https://seu-endpoint (sem /v1)"
          class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-code-md text-on-surface" />
      </div>

      <div>
        <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">Model <span id="${prefix}-model-status" class="opacity-60 normal-case font-normal">(opcional)</span></label>
        <select id="${prefix}-model-select" class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-body-md text-on-surface hidden"></select>
        <input id="${prefix}-model" type="text" value="${esc(cfg.model)}" placeholder="${esc(MODEL_PLACEHOLDER[cfg.provider] || '')}" autocomplete="off"
          class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-code-md text-on-surface" />
        <p id="${prefix}-model-hint" class="text-label-sm font-label-sm text-on-secondary-container mt-2 hidden"></p>
      </div>

      ${opts.temperature ? `
      <div>
        <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">Temperature <span id="${prefix}-temp-val" class="text-primary">${cfg.temperature.toFixed(1)}</span></label>
        <input id="${prefix}-temp" type="range" min="0" max="2" step="0.1" value="${cfg.temperature}" class="mt-3 w-full accent-[#ff1a1a]" />
        <div class="flex justify-between text-label-sm text-on-secondary-container font-label-sm"><span>0.0</span><span>2.0</span></div>
      </div>` : ''}

      <div class="flex flex-wrap gap-3">
        <button id="${prefix}-save" class="bg-[#ff1a1a] text-white px-6 py-3 rounded-lg font-bold uppercase tracking-widest flex items-center gap-2 active:scale-95 transition-transform shadow-[0_0_20px_rgba(255,26,26,0.4)]"><span class="material-symbols-outlined text-[18px]">save</span> Salvar</button>
        <button id="${prefix}-test" class="border border-surface-container-highest text-on-surface-variant hover:text-primary hover:border-primary px-6 py-3 rounded-lg font-bold uppercase tracking-widest flex items-center gap-2 active:scale-95 transition-transform"><span class="material-symbols-outlined text-[18px]">wifi_tethering</span> Testar</button>
      </div>
      <p id="${prefix}-msg" class="text-label-sm font-label-sm hidden"></p>
    </div>`;

  root.innerHTML = `
    ${topBar()}
    <main class="max-w-xl mx-auto px-container-padding pb-40">
      <button id="back" class="mt-6 mb-4 flex items-center gap-1 text-on-surface-variant hover:text-primary transition-colors font-label-sm uppercase tracking-widest">
        <span class="material-symbols-outlined text-[18px]">arrow_back</span> Voltar
      </button>

      <section class="mb-8">
        <h2 class="text-headline-md font-headline-md text-white uppercase tracking-tight mb-1">Configurações</h2>
        <p class="text-on-surface-variant text-label-sm font-label-sm">App local — nenhum servidor necessário. Só as suas APIs.</p>
      </section>

      <div class="vader-card rounded-[18px] p-6 mb-6">
        <h3 class="text-label-sm text-primary uppercase font-bold tracking-widest">Artificial Intelligence</h3>
        <p class="text-on-surface-variant text-label-sm font-label-sm mt-1">Duas IAs separadas: uma transcreve o áudio (rápida), outra formaliza a ata (a que julgar melhor). O dispositivo fala direto com cada provedor.</p>
        <div class="mt-4">
          <label class="text-label-sm text-on-surface-variant uppercase font-bold tracking-widest">Idioma da transcrição</label>
          <select id="ai-lang" class="mt-2 w-full bg-black border border-outline-variant rounded-lg py-3 px-4 focus:ring-1 focus:ring-primary focus:border-primary outline-none font-body-md text-on-surface">
            ${LANGUAGES.map((l) => `<option value="${l.id}" ${language === l.id ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="space-y-6">
        ${providerCard('stt', '1 · Transcrição (áudio → texto)',
          'Converte a fala em texto. Whisper (Groq/OpenAI) é rápido; Gemini transcreve nativamente.',
          stt, STT_PROVIDER_LIST, { notes: true })}
        ${providerCard('ata', '2 · Ata (texto → ata)',
          'Gera a ata formal a partir da transcrição. Qualquer provedor serve (Claude/GPT/Gemini/…).',
          ata, PROVIDERS, { temperature: true })}
      </div>

      <p class="text-on-secondary-container text-label-sm font-label-sm mt-4 flex items-start gap-1">
        <span class="material-symbols-outlined text-[14px] leading-4">lock</span>
        <span>As chaves são cifradas localmente e enviadas apenas ao provedor selecionado.</span>
      </p>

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

  // --- Shared transcription language (auto-save) ---
  const aiLang = root.querySelector('#ai-lang');
  aiLang.addEventListener('change', () => setLanguage(aiLang.value));

  // --- Storage (auto-save) ---
  const retMsg = root.querySelector('#retention-msg');
  root.querySelectorAll('input[name="retention"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      const val = setRetention(e.target.value);
      retMsg.textContent = val === RETENTION_DELETE ? 'Salvo: excluir após transcrição.' : 'Salvo: manter áudio.';
      retMsg.classList.remove('hidden');
    });
  });

  // Wire both provider cards with identical behaviour (key reveal, model
  // dropdown auto-populate, provider switch, save, test).
  wireProviderCard(root, {
    prefix: 'stt', getCfg: getSttSettings, setCfg: setSttSettings, includeTemp: false, notes: STT_NOTE,
  });
  wireProviderCard(root, {
    prefix: 'ata', getCfg: getAtaSettings, setCfg: setAtaSettings, includeTemp: true, notes: null,
  });
}

/** Attach all listeners for one provider card. */
function wireProviderCard(root, { prefix, setCfg, includeTemp, notes }) {
  const q = (id) => root.querySelector(`#${prefix}-${id}`);
  const provider = q('provider');
  const key = q('key');
  const baseUrl = q('baseurl');
  const baseUrlRow = q('baseurl-row');
  const model = q('model');
  const modelSelect = q('model-select');
  const modelStatus = q('model-status');
  const modelHint = q('model-hint');
  const temp = includeTemp ? q('temp') : null;
  const tempVal = includeTemp ? q('temp-val') : null;
  const note = q('note');
  const msg = q('msg');

  const show = (t, ok) => { msg.textContent = t; msg.className = `text-label-sm font-label-sm ${ok ? 'text-primary' : 'text-error'}`; msg.classList.remove('hidden'); };
  const renderNote = () => { if (note && notes) note.textContent = notes[provider.value] || ''; };
  renderNote();

  const form = () => {
    const cfg = {
      provider: provider.value,
      apiKey: key.value.trim(),
      baseUrl: baseUrl.value.trim(),
      model: model.value.trim(),
    };
    if (includeTemp) cfg.temperature = parseFloat(temp.value);
    return cfg;
  };

  if (temp) temp.addEventListener('input', () => { tempVal.textContent = parseFloat(temp.value).toFixed(1); });

  // --- Model dropdown: auto-populated once the API key is recognized ---
  const OTHER = '__other__';
  let modelReqSeq = 0;

  const showModelManual = (hint) => {
    modelSelect.classList.add('hidden');
    model.classList.remove('hidden');
    if (hint) { modelHint.textContent = hint; modelHint.classList.remove('hidden'); }
    else modelHint.classList.add('hidden');
  };

  const populateModels = (models) => {
    const saved = model.value.trim();
    const inList = saved && models.includes(saved);
    const opts = models.map((m) => `<option value="${esc(m)}" ${m === saved ? 'selected' : ''}>${esc(m)}</option>`);
    opts.push(`<option value="${OTHER}" ${saved && !inList ? 'selected' : ''}>✎ Outro (digitar manualmente)…</option>`);
    modelSelect.innerHTML = opts.join('');
    modelSelect.classList.remove('hidden');
    modelHint.classList.add('hidden');
    if (saved && !inList) {
      model.classList.remove('hidden');
    } else {
      if (!saved) model.value = modelSelect.value;
      model.classList.add('hidden');
    }
  };

  const loadModels = async () => {
    const cfg = form();
    if (!cfg.apiKey) { showModelManual(); modelStatus.textContent = '(opcional)'; return; }
    if (cfg.provider === PROVIDER_CUSTOM && !cfg.baseUrl) {
      showModelManual('Informe a Base URL para listar modelos.');
      modelStatus.textContent = '(opcional)';
      return;
    }
    const seq = ++modelReqSeq;
    modelStatus.textContent = '(carregando modelos…)';
    try {
      const models = await listModels(cfg);
      if (seq !== modelReqSeq) return;
      if (!models.length) {
        showModelManual('Nenhum modelo retornado — digite manualmente.');
        modelStatus.textContent = '(opcional)';
        return;
      }
      populateModels(models);
      modelStatus.textContent = `(${models.length} modelo${models.length > 1 ? 's' : ''})`;
    } catch (e) {
      if (seq !== modelReqSeq) return;
      showModelManual('Não foi possível listar modelos — digite manualmente.');
      modelStatus.textContent = '(opcional)';
    }
  };

  modelSelect.addEventListener('change', () => {
    if (modelSelect.value === OTHER) {
      model.classList.remove('hidden');
      model.value = '';
      model.focus();
    } else {
      model.value = modelSelect.value;
      model.classList.add('hidden');
    }
  });

  let keyDebounce;
  key.addEventListener('input', () => {
    clearTimeout(keyDebounce);
    keyDebounce = setTimeout(loadModels, 700);
  });
  baseUrl.addEventListener('change', loadModels);

  provider.addEventListener('change', () => {
    renderNote();
    model.placeholder = MODEL_PLACEHOLDER[provider.value] || '';
    const isCustom = provider.value === PROVIDER_CUSTOM;
    baseUrlRow.classList.toggle('hidden', !isCustom);
    modelSelect.classList.add('hidden');
    model.classList.remove('hidden');
    loadModels();
  });

  if (key.value.trim()) loadModels();

  q('reveal').addEventListener('click', () => {
    const icon = root.querySelector(`#${prefix}-reveal .material-symbols-outlined`);
    if (key.type === 'password') { key.type = 'text'; icon.textContent = 'visibility_off'; }
    else { key.type = 'password'; icon.textContent = 'visibility'; }
  });

  q('save').addEventListener('click', () => {
    setCfg(form());
    key.type = 'password';
    root.querySelector(`#${prefix}-reveal .material-symbols-outlined`).textContent = 'visibility';
    show(`Salvo. Provider: ${provider.options[provider.selectedIndex].text}.`, true);
  });

  q('test').addEventListener('click', async () => {
    show('Testando conexão com o provedor...', true);
    try {
      const res = await testTranscription(form());
      show(`Conexão OK (${res.provider}).`, true);
      loadModels();
    } catch (e) {
      show(`Falha: ${e.message}`, false);
    }
  });
}
