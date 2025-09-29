const form = document.getElementById("upload-form");
const fileInput = document.getElementById("file-input");
const providerSelect = document.getElementById("provider-select");
const voiceInput = document.getElementById("voice-input");
const voiceSelect = document.getElementById("voice-select");
const voiceHelp = document.getElementById("voice-help");
const modelInput = document.getElementById("model-input");
const modelSelect = document.getElementById("model-select");
const modelHelp = document.getElementById("model-help");
const languageInput = document.getElementById("language-input");
const textInput = document.getElementById("text-input");
const submitBtn = document.getElementById("submit-btn");
const resultSection = document.getElementById("result");
const summary = document.getElementById("summary");
const audioPlayer = document.getElementById("audio-player");
const previewText = document.getElementById("preview-text");
const errorBanner = document.getElementById("error-banner");
const fileLabel = document.querySelector(".custom-file-label");
const providerBanner = document.getElementById("provider-banner");
const providerDetails = document.getElementById("provider-details");
const providerLabel = document.getElementById("provider-label");
const providerDescription = document.getElementById("provider-description");
const providerDocs = document.getElementById("provider-docs");
const segmentationNotice = document.getElementById("segmentation-notice");
const segmentsList = document.getElementById("segments-list");
const analysisCard = document.getElementById("analysis-card");
const analysisDetails = document.getElementById("analysis-details");
const generationStatus = document.getElementById("generation-status");
const stopBtn = document.getElementById("stop-btn");
const prevBtn = document.getElementById("prev-btn");
const nextBtn = document.getElementById("next-btn");
const speedSelect = document.getElementById("speed-select");
const downloadAllBtn = document.getElementById("download-all-btn");
const segmentTextDisplay = document.getElementById("segment-text");
const promptInput = document.getElementById("prompt-input");
const templateSelect = document.getElementById("template-select");
const applyTemplateBtn = document.getElementById("apply-template-btn");
const saveTemplateBtn = document.getElementById("save-template-btn");
const deleteTemplateBtn = document.getElementById("delete-template-btn");

let backendBaseUrl = "http://localhost:8000";
let providerMetadata = null;
let metadataLoadError = null;
let metadataWarningMessage = null;
const defaultVoiceHelpText = voiceHelp?.textContent ?? "";
const defaultModelHelpText = modelHelp?.textContent ?? "";
let segmentPlaylist = [];
let currentSegmentIndex = -1;
let lastSynthesisMeta = null;
let analysisAbortController = null;
let analysisDebounce = null;
let totalPlannedSegments = 0;
let currentStreamAbortController = null;
let lastAnalysisFullText = "";
let promptTemplates = [];
let userPromptTemplates = [];
const TEMPLATE_STORAGE_KEY = "ttsPromptTemplates";
let currentJobId = null;
let currentCombinedDownload = null;
let currentLanguage = null;

function truncateText(value, max = 80) {
  if (!value) return "";
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

function loadUserPromptTemplates() {
  try {
    const raw = localStorage.getItem(TEMPLATE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.name === "string" && typeof item.prompt === "string")
      .map((item) => ({ name: item.name.trim(), prompt: item.prompt }));
  } catch (error) {
    console.warn("Impossibile leggere i template personalizzati", error);
    return [];
  }
}

function persistUserPromptTemplates() {
  try {
    localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(userPromptTemplates));
  } catch (error) {
    console.warn("Impossibile salvare i template personalizzati", error);
  }
}

function getAllTemplates() {
  const map = new Map();
  promptTemplates.forEach((template) => {
    if (!template || !template.name) return;
    map.set(template.name, { ...template, type: "default" });
  });
  userPromptTemplates.forEach((template) => {
    if (!template || !template.name) return;
    map.set(template.name, { ...template, type: "user" });
  });
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, "it"));
}

function renderPromptTemplates(selectedName = "") {
  if (!templateSelect) return;
  const all = getAllTemplates();
  templateSelect.innerHTML = "";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Seleziona un template";
  templateSelect.appendChild(placeholder);

  all.forEach((template) => {
    const option = document.createElement("option");
    option.value = template.name;
    option.textContent = template.name;
    option.dataset.prompt = template.prompt;
    option.dataset.type = template.type;
    if (template.name === selectedName) {
      option.selected = true;
    }
    templateSelect.appendChild(option);
  });
}

function findTemplateByName(name) {
  if (!name) return null;
  const all = getAllTemplates();
  return all.find((template) => template.name === name) || null;
}

function applySelectedTemplate() {
  if (!templateSelect || !promptInput) return;
  const name = templateSelect.value;
  const template = findTemplateByName(name);
  if (!template) {
    return;
  }
  promptInput.value = template.prompt || "";
  scheduleAnalysis();
}

function saveCurrentPromptAsTemplate() {
  if (!promptInput) return;
  const promptValue = promptInput.value.trim();
  if (!promptValue) {
    window.alert("Scrivi un prompt prima di salvarlo come template.");
    return;
  }

  const suggestedName = templateSelect?.value || "";
  const nameInput = window.prompt("Nome del template", suggestedName || "Nuovo template");
  if (!nameInput) return;
  const normalized = nameInput.trim();
  if (!normalized) {
    window.alert("Il nome del template non può essere vuoto.");
    return;
  }

  userPromptTemplates = userPromptTemplates.filter((template) => template.name !== normalized);
  userPromptTemplates.push({ name: normalized, prompt: promptValue });
  persistUserPromptTemplates();
  renderPromptTemplates(normalized);
  if (templateSelect) {
    templateSelect.value = normalized;
  }
  window.alert("Template salvato.");
}

function deleteSelectedTemplate() {
  if (!templateSelect) return;
  const name = templateSelect.value;
  if (!name) {
    window.alert("Seleziona un template personale da eliminare.");
    return;
  }

  const template = findTemplateByName(name);
  if (!template || template.type !== "user") {
    window.alert("Puoi eliminare solo i template personalizzati.");
    return;
  }

  userPromptTemplates = userPromptTemplates.filter((item) => item.name !== name);
  persistUserPromptTemplates();
  renderPromptTemplates("");
  if (templateSelect) templateSelect.value = "";
  window.alert("Template eliminato.");
}

const PROVIDER_ALIASES = {
  openai: "openai",
  "openai-tts": "openai",
  elevenlabs: "elevenlabs",
  "11labs": "elevenlabs",
  "edge-tts": "edge-tts",
  edge: "edge-tts",
  "tts-edge": "edge-tts",
};

const STATIC_PROVIDER_METADATA = {
  openai: {
    label: "OpenAI TTS",
    available: true,
    description: "Sintesi neurale di OpenAI. Configura il backend per caricare metadati reali.",
    voices: [
      { id: "alloy", name: "Alloy" },
      { id: "verse", name: "Verse" },
      { id: "lumen", name: "Lumen" },
      { id: "ember", name: "Ember" },
      { id: "horizon", name: "Horizon" },
    ],
    models: [
      { id: "gpt-4o-mini-tts", name: "GPT-4o mini TTS" },
      { id: "gpt-4o-tts-2024-04-09", name: "GPT-4o TTS (2024-04-09)" },
    ],
    default_voice: "alloy",
    default_model: "gpt-4o-mini-tts",
    docs_url: "https://platform.openai.com/docs/guides/text-to-speech",
  },
  elevenlabs: {
    label: "ElevenLabs",
    available: false,
    description: "Catalogo voci ElevenLabs. Avvia il backend per ottenere le voci del tuo account.",
    voices: [],
    models: [
      { id: "eleven_multilingual_v2", name: "Eleven Multilingual v2" },
      { id: "eleven_monolingual_v1", name: "Eleven Monolingual v1" },
      { id: "eleven_multilingual_v1", name: "Eleven Multilingual v1 (legacy)" },
      { id: "eleven_turbo_v2_5", name: "Eleven Turbo v2.5" },
      { id: "eleven_turbo_v2", name: "Eleven Turbo v2" },
    ],
    default_voice: null,
    default_model: "eleven_multilingual_v2",
    docs_url: "https://docs.elevenlabs.io/",
  },
  "edge-tts": {
    label: "Microsoft Edge TTS",
    available: true,
    description: "Voci neural Microsoft disponibili tramite edge-tts.",
    voices: [
      { id: "en-US-JennyNeural", name: "Jenny (en-US)" },
      { id: "en-GB-LibbyNeural", name: "Libby (en-GB)" },
      { id: "it-IT-ElsaNeural", name: "Elsa (it-IT)" },
      { id: "es-ES-ElviraNeural", name: "Elvira (es-ES)" },
      { id: "fr-FR-DeniseNeural", name: "Denise (fr-FR)" },
    ],
    models: [],
    default_voice: "en-US-JennyNeural",
    default_model: null,
    docs_url: "https://learn.microsoft.com/azure/ai-services/speech-service/",
  },
};

function normaliseProviderKey(value) {
  if (!value) return null;
  const key = String(value).toLowerCase();
  return PROVIDER_ALIASES[key] ?? key;
}

function getProviderConfig(providerKey) {
  if (!providerMetadata) return null;
  const key = normaliseProviderKey(providerKey);
  if (!key) return null;
  return providerMetadata[key] ?? null;
}

async function loadConfig() {
  try {
    const response = await fetch("/config.json");
    if (!response.ok) {
      throw new Error(`Config response not ok (${response.status})`);
    }
    const data = await response.json();
    if (data.backendBaseUrl) {
      backendBaseUrl = String(data.backendBaseUrl).replace(/\/$/, "");
    }
  } catch (error) {
    console.warn("Impossibile caricare la configurazione, uso backend di default", error);
  }
}

async function ensureProviderMetadata() {
  if (providerMetadata || metadataLoadError) {
    return providerMetadata;
  }

  try {
    const response = await fetch(`${backendBaseUrl}/providers/metadata`);
    if (!response.ok) {
      let message = `Errore ${response.status}`;
      try {
        const payload = await response.json();
        message = payload.detail || JSON.stringify(payload);
      } catch (parseError) {
        message = await response.text();
      }
      throw new Error(message);
    }
    const payload = await response.json();
    providerMetadata = payload.providers || {};
    return providerMetadata;
  } catch (error) {
    metadataLoadError = error;
    metadataWarningMessage = `Impossibile caricare i metadati dei provider: ${error.message}`;
    console.error("Errore durante il caricamento dei metadati TTS", error);
    providerMetadata = { ...STATIC_PROVIDER_METADATA };
    return providerMetadata;
  }
}

function updateFileLabel() {
  if (!fileLabel) return;
  if (fileInput.files && fileInput.files.length > 0) {
    fileLabel.textContent = fileInput.files[0].name;
  } else {
    fileLabel.textContent = "Scegli file…";
  }
}

async function loadDefaultPromptTemplates() {
  try {
    const response = await fetch(`${backendBaseUrl}/prompts/templates`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const payload = await response.json();
    if (payload && Array.isArray(payload.templates)) {
      promptTemplates = payload.templates
        .filter((template) => template && typeof template.name === "string")
        .map((template) => ({ name: template.name, prompt: template.prompt || "" }));
    }
  } catch (error) {
    console.warn("Impossibile caricare i template predefiniti", error);
    promptTemplates = [];
  }

  userPromptTemplates = loadUserPromptTemplates();
  renderPromptTemplates();
}

function setLoading(isLoading) {
  if (isLoading) {
    submitBtn.setAttribute("disabled", "disabled");
    submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm mr-2" role="status"></span>Generazione in corso…';
  } else {
    submitBtn.removeAttribute("disabled");
    submitBtn.innerHTML = '<span class="btn-inner--icon mr-2"><i class="ni ni-controller"></i></span>Genera audio';
  }
}

function showError(message) {
  errorBanner.textContent = message;
  errorBanner.classList.remove("d-none");
  resultSection.classList.add("d-none");
}

function clearError() {
  errorBanner.classList.add("d-none");
  errorBanner.textContent = "";
}

function updateProviderDetailsDisplay(providerKey) {
  const config = getProviderConfig(providerKey);

  providerDetails?.classList.add("d-none");
  providerBanner?.classList.add("d-none");
  providerBanner?.classList.remove("alert-warning", "alert-danger", "alert-info");

  if (!config) {
    return;
  }

  if (providerLabel) {
    providerLabel.textContent = config.label || providerKey;
  }
  if (providerDescription) {
    providerDescription.textContent = config.description || "";
  }
  if (providerDocs) {
    providerDocs.href = config.docs_url || "#";
    providerDocs.classList.toggle("d-none", !config.docs_url);
  }
  providerDetails?.classList.remove("d-none");

  if (config.error) {
    providerBanner.textContent = typeof config.error === "string" ? config.error : JSON.stringify(config.error);
    providerBanner.classList.add("alert-warning");
    providerBanner.classList.remove("d-none");
  } else if (config.available === false) {
    providerBanner.textContent = "Configura le credenziali del provider nel backend per abilitarlo.";
    providerBanner.classList.add("alert-info");
    providerBanner.classList.remove("d-none");
  }
}

function resetVoiceControls() {
  voiceSelect.classList.add("d-none");
  voiceSelect.setAttribute("disabled", "disabled");
  voiceSelect.innerHTML = "";
  voiceInput.classList.remove("d-none");
  voiceInput.value = "";
  if (voiceHelp) {
    voiceHelp.textContent = defaultVoiceHelpText;
  }
}

function resetModelControls() {
  modelSelect.classList.add("d-none");
  modelSelect.setAttribute("disabled", "disabled");
  modelSelect.innerHTML = "";
  modelInput.classList.remove("d-none");
  if (modelHelp) {
    modelHelp.textContent = defaultModelHelpText;
  }
}

function setDefaultSelectValue(selectElement, defaultValue) {
  if (!defaultValue) return;
  const options = Array.from(selectElement.options);
  const match = options.find((option) => {
    const value = option.value;
    const voiceId = option.dataset.voiceId;
    return value === defaultValue || voiceId === defaultValue;
  });
  if (match) {
    selectElement.value = match.value;
  }
}

function configureVoiceControls(providerKey) {
  resetVoiceControls();
  const config = getProviderConfig(providerKey);
  if (!config) return;

  const voices = Array.isArray(config.voices) ? config.voices : [];
  if (!voices.length || config.available === false) {
    if (config.available === false && voiceHelp) {
      voiceHelp.textContent = "Voce manuale: il provider non è configurato oppure non è disponibile.";
    }
    if (config.error && voiceHelp) {
      voiceHelp.textContent = `Errore provider: ${typeof config.error === "string" ? config.error : JSON.stringify(config.error)}`;
    }
    return;
  }

  voiceSelect.innerHTML = "";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Seleziona una voce";
  placeholder.disabled = true;
  placeholder.selected = true;
  voiceSelect.appendChild(placeholder);

  voices.forEach((voice) => {
    if (!voice) return;
    const option = document.createElement("option");
    option.value = voice.id || voice.name || "";
    option.dataset.voiceId = voice.id || "";
    option.dataset.displayName = voice.name || option.value;
    const category = voice.category ? ` • ${voice.category}` : "";
    option.textContent = `${voice.name || voice.id}${category}`;
    voiceSelect.appendChild(option);
  });

  const customOption = document.createElement("option");
  customOption.value = "__custom";
  customOption.textContent = "Voce personalizzata…";
  voiceSelect.appendChild(customOption);

  voiceSelect.classList.remove("d-none");
  voiceSelect.removeAttribute("disabled");
  if (voiceHelp) {
    voiceHelp.textContent = "Scegli una voce dal catalogo oppure seleziona \"Voce personalizzata…\" per inserirla manualmente.";
  }

  setDefaultSelectValue(voiceSelect, config.default_voice);
  handleVoiceSelectChange();
}

function configureModelControls(providerKey) {
  resetModelControls();
  const config = getProviderConfig(providerKey);
  if (!config) return;

  const models = Array.isArray(config.models) ? config.models : [];
  if (!models.length || config.available === false) {
    if (config.available === false && modelHelp) {
      modelHelp.textContent = "Modello manuale: il provider non è configurato oppure non è disponibile.";
    }
    return;
  }

  modelSelect.innerHTML = "";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Seleziona un modello";
  placeholder.disabled = true;
  placeholder.selected = true;
  modelSelect.appendChild(placeholder);

  models.forEach((model) => {
    if (!model) return;
    const option = document.createElement("option");
    option.value = model.id || model.name || "";
    option.dataset.displayName = model.name || option.value;
    option.textContent = model.name || model.id;
    modelSelect.appendChild(option);
  });

  const customOption = document.createElement("option");
  customOption.value = "__custom";
  customOption.textContent = "Modello personalizzato…";
  modelSelect.appendChild(customOption);

  modelSelect.classList.remove("d-none");
  modelSelect.removeAttribute("disabled");
  if (modelHelp) {
    modelHelp.textContent = "Scegli un modello suggerito oppure inseriscine uno personalizzato.";
  }

  setDefaultSelectValue(modelSelect, config.default_model);
  handleModelSelectChange();
}

function handleVoiceSelectChange() {
  if (voiceSelect.classList.contains("d-none")) return;
  const selected = voiceSelect.value;
  if (selected === "__custom") {
    voiceInput.classList.remove("d-none");
    voiceInput.value = "";
    voiceInput.focus();
    if (voiceHelp) {
      voiceHelp.textContent = "Inserisci una voce supportata dal provider scelto (es. ID o nome pubblico).";
    }
  } else if (selected) {
    voiceInput.classList.add("d-none");
    voiceInput.value = "";
    if (voiceHelp) {
      const option = voiceSelect.options[voiceSelect.selectedIndex];
      const label = option?.dataset?.displayName || selected;
      voiceHelp.textContent = `Voce selezionata: ${label}`;
    }
  }
}

function handleModelSelectChange() {
  if (modelSelect.classList.contains("d-none")) return;
  const selected = modelSelect.value;
  if (selected === "__custom") {
    modelInput.classList.remove("d-none");
    modelInput.value = "";
    modelInput.focus();
    if (modelHelp) {
      modelHelp.textContent = "Inserisci il nome completo del modello desiderato.";
    }
  } else if (selected) {
    modelInput.classList.add("d-none");
    modelInput.value = "";
    if (modelHelp) {
      const option = modelSelect.options[modelSelect.selectedIndex];
      const label = option?.dataset?.displayName || selected;
      modelHelp.textContent = `Modello selezionato: ${label}`;
    }
  }
}

async function handleProviderChange() {
  const provider = providerSelect.value;
  if (!provider) {
    resetVoiceControls();
    resetModelControls();
    updateProviderDetailsDisplay(null);
    return;
  }

  await ensureProviderMetadata();
  updateProviderDetailsDisplay(provider);
  configureVoiceControls(provider);
  configureModelControls(provider);
}

function getSelectedVoiceValue() {
  if (!voiceSelect.classList.contains("d-none")) {
    const selected = voiceSelect.value;
    if (selected === "__custom") {
      return voiceInput.value.trim();
    }
    return selected;
  }
  return voiceInput.value.trim();
}

function getSelectedModelValue() {
  if (!modelSelect.classList.contains("d-none")) {
    const selected = modelSelect.value;
    if (selected === "__custom") {
      return modelInput.value.trim();
    }
    return selected;
  }
  return modelInput.value.trim();
}

function findVoiceLabel(providerKey, voiceValue) {
  if (!voiceValue) return "default";
  const config = getProviderConfig(providerKey);
  if (!config) return voiceValue;
  const voices = Array.isArray(config.voices) ? config.voices : [];
  const match = voices.find((voice) => {
    if (!voice) return false;
    const candidates = [voice.id, voice.name].filter(Boolean).map((item) => String(item).toLowerCase());
    return candidates.includes(String(voiceValue).toLowerCase());
  });
  return match?.name || voiceValue;
}

function findModelLabel(providerKey, modelValue) {
  if (!modelValue) return "default";
  const config = getProviderConfig(providerKey);
  if (!config) return modelValue;
  const models = Array.isArray(config.models) ? config.models : [];
  const match = models.find((model) => {
    if (!model) return false;
    const candidates = [model.id, model.name].filter(Boolean).map((item) => String(item).toLowerCase());
    return candidates.includes(String(modelValue).toLowerCase());
  });
  return match?.name || modelValue;
}

function resetResults() {
  segmentPlaylist = [];
  currentSegmentIndex = -1;
  lastSynthesisMeta = null;
  totalPlannedSegments = 0;
  currentJobId = null;
  currentCombinedDownload = null;

  if (segmentsList) {
    segmentsList.innerHTML = "";
  }
  if (segmentationNotice) {
    segmentationNotice.classList.add("d-none");
    segmentationNotice.textContent = "";
  }
  if (generationStatus) {
    generationStatus.classList.add("d-none");
    generationStatus.classList.remove("alert-success", "alert-danger");
    generationStatus.classList.add("alert-info");
    generationStatus.textContent = "";
  }
  if (summary) {
    summary.textContent = "";
  }
  if (previewText) {
    previewText.value = lastAnalysisFullText || "";
  }
  if (audioPlayer) {
    audioPlayer.removeAttribute("src");
  }
  if (segmentTextDisplay) {
    segmentTextDisplay.classList.add("d-none");
    segmentTextDisplay.textContent = "";
  }
  if (stopBtn) {
    stopBtn.setAttribute("disabled", "disabled");
  }
  if (downloadAllBtn) {
    downloadAllBtn.setAttribute("disabled", "disabled");
  }
  updateNavigationButtons();
}

function updateAnalysisCard(data) {
  if (!analysisCard || !analysisDetails) return;

  if (!data) {
    analysisCard.classList.add("d-none");
    analysisDetails.textContent = "";
    return;
  }

  const processing = data.processing_segments ?? data.total_segments ?? 0;
  const total = data.total_segments ?? processing;
  const maxChars = data.max_chunk_chars ?? 0;
  const truncated = Boolean(data.truncated);
  const maxChunks = data.max_chunks;

  let message = "";
  if (total && processing && processing !== total) {
    message = `${processing} segmenti verranno sintetizzati subito su ${total} previsti.`;
  } else {
    const display = total || processing || 0;
    message = `${display} segmenti previsti.`;
  }

  if (maxChars) {
    message += ` • Max ${maxChars} caratteri per segmento`;
  }

  if (typeof maxChunks === "number" && maxChunks > 0) {
    message += ` (limite corrente: ${maxChunks})`;
  }

  if (truncated && total) {
    message += ` • Il documento completo richiederebbe ${total} segmenti.`;
  }

  if (data.language) {
    message += ` • Lingua rilevata: ${data.language}`;
  }

  analysisDetails.textContent = message;
  analysisCard.classList.remove("d-none");
}

function updateGenerationStatus(processed, total) {
  if (!generationStatus) return;
  generationStatus.classList.remove("d-none");
  generationStatus.classList.remove("alert-success", "alert-danger");
  generationStatus.classList.add("alert-info");

  const safeTotal = total || totalPlannedSegments || segmentPlaylist.length;
  const displayTotal = safeTotal || "?";
  generationStatus.textContent = `Elaborati ${processed}/${displayTotal} segmenti`;
}

function scheduleAnalysis() {
  if (analysisDebounce) {
    clearTimeout(analysisDebounce);
  }
  analysisDebounce = setTimeout(() => {
    void analyzeInput();
  }, 500);
}

function cancelGeneration() {
  if (currentStreamAbortController) {
    currentStreamAbortController.abort();
  }
}

async function analyzeInput() {
  const textValue = textInput.value.trim();
  const file = fileInput.files[0];
  const provider = providerSelect.value;

  if (!textValue && !file) {
    updateAnalysisCard(null);
    lastAnalysisFullText = "";
    if (analysisAbortController) {
      analysisAbortController.abort();
      analysisAbortController = null;
    }
    if (previewText) {
      previewText.value = "";
    }
    return;
  }

  if (analysisAbortController) {
    analysisAbortController.abort();
  }
  analysisAbortController = new AbortController();

  if (analysisDetails) {
    analysisDetails.textContent = "Analisi in corso…";
  }
  if (analysisCard) {
    analysisCard.classList.remove("d-none");
  }

  try {
    const formData = buildFormData({ includeProvider: false });
    const response = await fetch(`${backendBaseUrl}/analyze`, {
      method: "POST",
      body: formData,
      signal: analysisAbortController.signal,
    });

    if (!response.ok) {
      throw new Error(`Analisi fallita (${response.status})`);
    }

    const payload = await response.json();
    updateAnalysisCard(payload);
    currentLanguage = payload.language || currentLanguage;
    if (payload && typeof payload.text_full === "string") {
      lastAnalysisFullText = payload.text_full;
      if (previewText) {
        previewText.value = payload.text_full;
      }
    }
    analysisAbortController = null;
  } catch (error) {
    if (error.name === "AbortError") {
      return;
    }
    console.warn("Analisi documento non riuscita", error);
    updateAnalysisCard(null);
    currentLanguage = null;
    if (!segmentPlaylist.length && previewText) {
      previewText.value = lastAnalysisFullText || "";
    }
    analysisAbortController = null;
  }
}

async function generateAudioStream(formData) {
  clearError();
  resetResults();
  setLoading(true);

  if (currentStreamAbortController) {
    currentStreamAbortController.abort();
  }
  currentStreamAbortController = new AbortController();
  if (stopBtn) {
    stopBtn.removeAttribute("disabled");
  }

  try {
    const response = await fetch(`${backendBaseUrl}/synthesize/stream`, {
      method: "POST",
      body: formData,
      signal: currentStreamAbortController.signal,
    });

    if (!response.ok) {
      let message = `Errore ${response.status}`;
      try {
        const errorBody = await response.json();
        message = errorBody.detail || JSON.stringify(errorBody);
      } catch (parseError) {
        message = await response.text();
      }
      throw new Error(message);
    }

    if (!response.body) {
      throw new Error("Streaming non supportato dal browser");
    }

    resultSection.classList.remove("d-none");
    updateGenerationStatus(0, totalPlannedSegments);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          handleStreamEvent(JSON.parse(trimmed));
        } catch (parseError) {
          console.error("Errore parsing stream", parseError, trimmed);
          throw new Error("Stream TTS non valido");
        }
      }
    }

    if (buffer) {
      const tailLines = buffer.split("\n");
      for (const line of tailLines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          handleStreamEvent(JSON.parse(trimmed));
        } catch (parseError) {
          console.error("Errore parsing finale stream", parseError, trimmed);
          throw new Error("Stream TTS non valido (chiusura)");
        }
      }
    }

    if (generationStatus) {
      generationStatus.classList.remove("alert-info");
      generationStatus.classList.add("alert-success");
      generationStatus.textContent = "Elaborazione completata.";
    }
  } catch (error) {
    if (error.name === "AbortError") {
      if (generationStatus) {
        generationStatus.classList.remove("alert-info");
        generationStatus.classList.add("alert-warning");
        generationStatus.textContent = "Generazione interrotta.";
        generationStatus.classList.remove("d-none");
      }
      if (currentJobId) {
        await refreshCombinedDownload(currentJobId);
      }
    } else {
      console.error("Errore durante lo streaming TTS", error);
      showError(error.message || "Errore nello stream TTS");
      if (currentJobId) {
        await refreshCombinedDownload(currentJobId);
      }
      if (downloadAllBtn) {
        downloadAllBtn.removeAttribute("disabled");
      }
    }
    return;
  } finally {
    setLoading(false);
    currentStreamAbortController = null;
    if (stopBtn) {
      stopBtn.setAttribute("disabled", "disabled");
    }
  }
}

function handleStreamEvent(event) {
  if (!event || typeof event !== "object") return;

  switch (event.type) {
    case "metadata": {
      totalPlannedSegments = event.processing_segments || event.total_segments || 0;
      const providerKey = normaliseProviderKey(event.provider);
      const providerConfig = getProviderConfig(providerKey) || {};
      lastSynthesisMeta = {
        provider: providerKey,
        voice: event.voice,
        model: event.model,
        providerLabel: providerConfig.label || event.provider || "Sconosciuto",
        voiceLabel: findVoiceLabel(providerKey, event.voice),
        modelLabel: findModelLabel(providerKey, event.model),
        textPreview: event.text_preview || "",
        prompt: event.prompt || (promptInput ? promptInput.value.trim() : ""),
      };
      currentLanguage = event.language || currentLanguage || null;
      const promptSnippet = lastSynthesisMeta.prompt ? ` • Prompt: ${truncateText(lastSynthesisMeta.prompt, 60)}` : "";
      const languageSnippet = currentLanguage ? ` • Lingua: ${currentLanguage}` : "";
      summary.textContent = `Provider: ${lastSynthesisMeta.providerLabel} • Voce: ${lastSynthesisMeta.voiceLabel || "default"} • Modello: ${lastSynthesisMeta.modelLabel || "default"}${promptSnippet}${languageSnippet}`;
      currentJobId = event.job_id || currentJobId;
      if (previewText) {
        previewText.value = lastAnalysisFullText || event.text_preview || "";
      }
      updateGenerationStatus(0, totalPlannedSegments);
      if (resultSection) {
        resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      break;
    }
    case "chunk": {
      segmentPlaylist.push({
        index: event.index,
        text: event.text,
        text_preview: event.text_preview,
        character_count: event.character_count,
        audio_base64: event.audio_base64,
        content_type: event.content_type,
        file_extension: event.file_extension,
        filename: event.filename,
        download_path: event.download_path,
      });
      renderSegmentsList(segmentPlaylist);
      updateGenerationStatus(segmentPlaylist.length, totalPlannedSegments);
      if (segmentPlaylist.length === 1) {
        loadSegment(0);
      }
      if (event.job_id) {
        currentJobId = event.job_id;
      }
      break;
    }
    case "done": {
      if (event.truncated && segmentationNotice) {
        segmentationNotice.textContent = "Sono stati generati " +
          `${segmentPlaylist.length} segmenti. Aumenta 'TTS_MAX_CHUNKS' oppure invia il resto del testo in una richiesta successiva.`;
        segmentationNotice.classList.remove("d-none");
      } else if (segmentationNotice) {
        segmentationNotice.classList.add("d-none");
        segmentationNotice.textContent = "";
      }
      if (generationStatus) {
        generationStatus.classList.remove("alert-info");
        generationStatus.classList.add("alert-success");
        generationStatus.textContent = `Elaborazione completata (${event.segment_count || segmentPlaylist.length} segmenti).`;
      }
      updateNavigationButtons();
      currentJobId = event.job_id || currentJobId;
      currentCombinedDownload = event.combined_download_path || currentCombinedDownload;
      if (!currentCombinedDownload && currentJobId) {
        void refreshCombinedDownload(currentJobId);
      }
      if (downloadAllBtn) {
        downloadAllBtn.removeAttribute("disabled");
      }
      break;
    }
    case "error": {
      const detail = typeof event.detail === "string" ? event.detail : JSON.stringify(event.detail);
      showError(detail || "Errore dal provider TTS");
      if (generationStatus) {
        generationStatus.classList.remove("alert-info", "alert-success");
        generationStatus.classList.add("alert-danger");
        generationStatus.textContent = "Errore durante la generazione. Controlla i dettagli.";
        generationStatus.classList.remove("d-none");
      }
      if (stopBtn) {
        stopBtn.setAttribute("disabled", "disabled");
      }
      updateNavigationButtons();
      break;
    }
    default:
      break;
  }
}

function buildFormData(options = {}) {
  const includeProvider = options.includeProvider !== false;
  const formData = new FormData();
  const provider = providerSelect.value;
  const voiceValue = getSelectedVoiceValue();
  const modelValue = getSelectedModelValue();
  const promptValue = promptInput ? promptInput.value.trim() : "";
  const textValue = textInput.value.trim();
  const file = fileInput.files[0];

  if (includeProvider && provider) {
    formData.append("provider", provider);
  }
  if (includeProvider && voiceValue) formData.append("voice", voiceValue);
  if (includeProvider && modelValue) formData.append("model", modelValue);
  if (promptValue) formData.append("prompt", promptValue);
  if (textValue) formData.append("text", textValue);
  if (file) formData.append("file", file);

  return formData;
}

function renderSegmentsList(segments) {
  if (!segmentsList) return;
  segmentsList.innerHTML = "";

  if (!segments || segments.length === 0) {
    const emptyItem = document.createElement("li");
    emptyItem.className = "segments-list__item";
    emptyItem.textContent = "Nessun segmento disponibile.";
    segmentsList.appendChild(emptyItem);
    if (segmentTextDisplay) {
      segmentTextDisplay.classList.add("d-none");
      segmentTextDisplay.textContent = "";
    }
    if (downloadAllBtn) {
      downloadAllBtn.setAttribute("disabled", "disabled");
    }
    return;
  }

  segments.forEach((segment, index) => {
    const item = document.createElement("li");
    item.className = "segments-list__item";
    if (index === currentSegmentIndex) {
      item.classList.add("active");
    }

    const meta = document.createElement("div");
    meta.className = "segments-list__meta";

    const title = document.createElement("strong");
    title.textContent = `Segmento ${index + 1} / ${segments.length}`;
    meta.appendChild(title);

    const details = document.createElement("span");
    details.textContent = `${segment.character_count || segment.text?.length || 0} caratteri`;
    meta.appendChild(details);

    if (segment.text_preview || segment.text) {
      const excerpt = document.createElement("span");
      excerpt.textContent = segment.text_preview || segment.text.slice(0, 120);
      excerpt.className = "segments-list__excerpt";
      meta.appendChild(excerpt);
    }

    const actions = document.createElement("div");
    actions.className = "segments-list__actions";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Ascolta";
    button.addEventListener("click", () => {
      loadSegment(index);
    });
    actions.appendChild(button);

    const downloadBtn = document.createElement("button");
    downloadBtn.type = "button";
    downloadBtn.textContent = "Scarica";
    downloadBtn.addEventListener("click", () => {
      downloadSegment(index).catch((error) => console.error(error));
    });
    actions.appendChild(downloadBtn);

    item.appendChild(meta);
    item.appendChild(actions);
    segmentsList.appendChild(item);
  });

  updateNavigationButtons();
}

function loadSegment(index, autoPlay = true) {
  if (!segmentPlaylist || segmentPlaylist.length === 0) return;
  if (index < 0 || index >= segmentPlaylist.length) return;

  currentSegmentIndex = index;
  const segment = segmentPlaylist[index];
  const audioSource = `data:${segment.content_type};base64,${segment.audio_base64}`;
  audioPlayer.src = audioSource;
  audioPlayer.load();
  if (speedSelect) {
    const rate = parseFloat(speedSelect.value) || 1;
    audioPlayer.playbackRate = rate;
  }

  if (autoPlay) {
    audioPlayer.play().catch((error) => {
      console.warn("Autoplay fallita", error);
    });
  }

  if (segmentsList) {
    const items = segmentsList.querySelectorAll(".segments-list__item");
    items.forEach((item, idx) => {
      if (idx === index) {
        item.classList.add("active");
      } else {
        item.classList.remove("active");
      }
    });
  }

  const providerKey = lastSynthesisMeta?.provider ?? normaliseProviderKey(providerSelect.value);
  const providerConfig = getProviderConfig(providerKey) || {};
  const providerLabel = lastSynthesisMeta?.providerLabel || providerConfig.label || providerKey || "Sconosciuto";
  const voiceValue = lastSynthesisMeta?.voice ?? getSelectedVoiceValue();
  const modelValue = lastSynthesisMeta?.model ?? getSelectedModelValue();
  const voiceLabel = lastSynthesisMeta?.voiceLabel || findVoiceLabel(providerKey, voiceValue);
  const modelLabel = lastSynthesisMeta?.modelLabel || findModelLabel(providerKey, modelValue);
  const promptSnippet = lastSynthesisMeta?.prompt ? ` • Prompt: ${truncateText(lastSynthesisMeta.prompt, 60)}` : "";
  const languageSnippet = currentLanguage ? ` • Lingua: ${currentLanguage}` : "";

  summary.textContent = `Provider: ${providerLabel} • Voce: ${voiceLabel || "default"} • ` +
    `Modello: ${modelLabel || "default"} • Segmento ${index + 1}/${segmentPlaylist.length} • ` +
    `Caratteri: ${segment.character_count || segment.text?.length || 0}${promptSnippet}${languageSnippet}`;

  if (previewText) {
    previewText.value = lastAnalysisFullText || segment.text || "";
  }

  if (segmentTextDisplay) {
    segmentTextDisplay.classList.remove("d-none");
    segmentTextDisplay.textContent = segment.text || segment.text_preview || "";
  }

  updateNavigationButtons();
}

function playNextSegment() {
  if (currentSegmentIndex < 0) return;
  const nextIndex = currentSegmentIndex + 1;
  if (segmentPlaylist && nextIndex < segmentPlaylist.length) {
    loadSegment(nextIndex);
  }
}

function playPrevSegment() {
  if (currentSegmentIndex <= 0) return;
  loadSegment(currentSegmentIndex - 1);
}

function updateNavigationButtons() {
  if (prevBtn) {
    if (!segmentPlaylist.length || currentSegmentIndex <= 0) {
      prevBtn.setAttribute("disabled", "disabled");
    } else {
      prevBtn.removeAttribute("disabled");
    }
  }
  if (nextBtn) {
    if (!segmentPlaylist.length || currentSegmentIndex < 0 || currentSegmentIndex >= segmentPlaylist.length - 1) {
      nextBtn.setAttribute("disabled", "disabled");
    } else {
      nextBtn.removeAttribute("disabled");
    }
  }
}

function base64ToBlob(base64, contentType) {
  const byteCharacters = atob(base64);
  const byteNumbers = new Array(byteCharacters.length);
  for (let i = 0; i < byteCharacters.length; i += 1) {
    byteNumbers[i] = byteCharacters.charCodeAt(i);
  }
  const byteArray = new Uint8Array(byteNumbers);
  return new Blob([byteArray], { type: contentType || "audio/mpeg" });
}

async function downloadSegment(index, suppressError = false) {
  const segment = segmentPlaylist[index];
  if (!segment) return;

  const filename = segment.filename || `segmento-${index + 1}.${segment.file_extension || "mp3"}`;

  try {
    let blob;
    if (segment.download_path) {
      const response = await fetch(`${backendBaseUrl}${segment.download_path}`);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      blob = await response.blob();
    } else {
      blob = base64ToBlob(segment.audio_base64, segment.content_type);
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    if (!suppressError) {
      showError(`Download segmento fallito: ${error.message}`);
    }
    throw error;
  }
}

async function refreshCombinedDownload(jobId) {
  if (!jobId) return;
  try {
    const response = await fetch(`${backendBaseUrl}/jobs`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    const jobs = Array.isArray(payload.jobs) ? payload.jobs : [];
    const job = jobs.find((item) => item.id === jobId);
    if (job && job.combined_download_path) {
      currentCombinedDownload = job.combined_download_path;
      if (downloadAllBtn) {
        downloadAllBtn.removeAttribute("disabled");
      }
    }
  } catch (error) {
    console.warn('Impossibile aggiornare il download combinato', error);
  }
}

async function downloadAllSegments() {
  if (!currentCombinedDownload) {
    if (!segmentPlaylist || segmentPlaylist.length === 0) return;
    for (let i = 0; i < segmentPlaylist.length; i += 1) {
      try {
        await downloadSegment(i, true);
      } catch (error) {
        showError(`Download interrotto al segmento ${i + 1}: ${error.message}`);
        break;
      }
    }
    return;
  }

  try {
    const response = await fetch(`${backendBaseUrl}${currentCombinedDownload}`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const filename = `tts-${currentJobId || "combined"}.mp3`;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    showError(`Download combinato fallito: ${error.message}`);
    console.error(error);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const provider = providerSelect.value;
  const textValue = textInput.value.trim();
  const file = fileInput.files[0];

  if (!provider) {
    showError("Seleziona un provider TTS");
    return;
  }

  if (!file && !textValue) {
    showError("Carica un file oppure inserisci del testo");
    return;
  }

  const formData = buildFormData();

  try {
    await generateAudioStream(formData);
  } catch (error) {
    console.error(error);
    showError(error.message || "Errore inatteso durante la generazione dell'audio");
  }
});

fileInput.addEventListener("change", updateFileLabel);
voiceSelect.addEventListener("change", handleVoiceSelectChange);
modelSelect.addEventListener("change", handleModelSelectChange);
document.addEventListener("DOMContentLoaded", () => {
  updateFileLabel();
  (async () => {
    await loadConfig();
    await loadDefaultPromptTemplates();
    try {
      await ensureProviderMetadata();
    } finally {
      if (metadataWarningMessage && providerBanner) {
        providerBanner.textContent = metadataWarningMessage;
        providerBanner.classList.remove("d-none");
        providerBanner.classList.remove("alert-info");
        providerBanner.classList.add("alert-warning");
      }
    }
  })();
});

if (audioPlayer) {
  audioPlayer.addEventListener("ended", playNextSegment);
}

if (stopBtn) {
  stopBtn.addEventListener("click", cancelGeneration);
  stopBtn.setAttribute("disabled", "disabled");
}

if (prevBtn) {
  prevBtn.addEventListener("click", () => {
    playPrevSegment();
  });
}

if (nextBtn) {
  nextBtn.addEventListener("click", () => {
    playNextSegment();
  });
}

if (speedSelect && audioPlayer) {
  const initialRate = parseFloat(speedSelect.value) || 1;
  audioPlayer.playbackRate = initialRate;
  speedSelect.addEventListener("change", () => {
    const rate = parseFloat(speedSelect.value) || 1;
    audioPlayer.playbackRate = rate;
  });
}

if (downloadAllBtn) {
  downloadAllBtn.addEventListener("click", () => {
    downloadAllSegments().catch((error) => console.error(error));
  });
  downloadAllBtn.setAttribute("disabled", "disabled");
}

if (applyTemplateBtn) {
  applyTemplateBtn.addEventListener("click", applySelectedTemplate);
}

if (saveTemplateBtn) {
  saveTemplateBtn.addEventListener("click", saveCurrentPromptAsTemplate);
}

if (deleteTemplateBtn) {
  deleteTemplateBtn.addEventListener("click", deleteSelectedTemplate);
}

if (promptInput) {
  promptInput.addEventListener("input", () => {
    scheduleAnalysis();
  });
}

fileInput.addEventListener("change", () => {
  scheduleAnalysis();
});

textInput.addEventListener("input", () => {
  scheduleAnalysis();
});

providerSelect.addEventListener("change", () => {
  void handleProviderChange();
  scheduleAnalysis();
});
