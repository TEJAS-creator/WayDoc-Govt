/**
 * WayDoc Govt — Side Panel Controller (v2: Groq AI Step-by-Step Guide)
 * - Prompt-first AI navigation powered by Groq (.env proxy OR optional local key)
 * - Automatic website language detection (Kannada, Hindi, Tamil, Telugu, etc.)
 * - Interactive step-by-step walkthrough synced with live on-page spotlights
 * - Website language switcher detection & guidance
 * - Safe local citizen profile & smart form auto-fill
 *
 * NO API keys are hardcoded anywhere in this file.
 */

const SHARE_TEXT =
  'WayDoc Govt — Free AI Chrome Extension that highlights what to click next on any government portal in 12+ Indian languages & auto-fills forms safely! Download: https://github.com/TEJAS-creator/WayDoc-Govt/releases/latest/download/waydoc-govt.zip';

const PROFILE_STORAGE_KEY = 'waydocGovtProfile';
const AI_SETTINGS_KEY = 'waydocGovtAiSettings';
const LANG_PREF_KEY = 'waydocGovtLangPref';
const FIT_PREF_KEY = 'waydocGovtAutoFit';
const AUTO_GUIDE_PREF_KEY = 'waydocGovtAutoGuide';
const DEFAULT_PROXY_URL = 'http://localhost:8787';
const DEFAULT_DESKTOP_WIDTH = 1280;
const AUTO_GUIDE_COOLDOWN_MS = 2800;
const DEFAULT_MODEL = 'qwen/qwen3.8-27b';
const VALID_MODELS = new Set([
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b'
]);

const SUPPORTED_LANGUAGES = {
  en: { code: 'en', name: 'English', nativeName: 'English' },
  kn: { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ' },
  hi: { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
  ta: { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்' },
  te: { code: 'te', name: 'Telugu', nativeName: 'తెలుగు' },
  ml: { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം' },
  mr: { code: 'mr', name: 'Marathi', nativeName: 'मराठी' },
  bn: { code: 'bn', name: 'Bengali', nativeName: 'বাংলা' },
  gu: { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી' },
  pa: { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ' },
  or: { code: 'or', name: 'Odia', nativeName: 'ଓଡ଼ିଆ' },
  ur: { code: 'ur', name: 'Urdu', nativeName: 'اردو' }
};

const PROFILE_FIELDS = [
  { key: 'fullName', label: 'Full Name' },
  { key: 'dob', label: 'Date of Birth' },
  { key: 'gender', label: 'Gender' },
  { key: 'parentName', label: "Father's / Mother's Name" },
  { key: 'email', label: 'Email' },
  { key: 'mobile', label: 'Mobile Number' },
  { key: 'address', label: 'Full Address' },
  { key: 'city', label: 'City' },
  { key: 'district', label: 'District' },
  { key: 'state', label: 'State' },
  { key: 'pinCode', label: 'PIN Code' }
];

const MAPPABLE_PROFILE_FIELDS = [
  ...PROFILE_FIELDS,
  { key: 'firstName', label: 'First Name (from Full Name)' },
  { key: 'middleName', label: 'Middle Name (from Full Name)' },
  { key: 'lastName', label: 'Last Name / Surname (from Full Name)' }
];

const PROFILE_FIELD_MAP = Object.fromEntries(MAPPABLE_PROFILE_FIELDS.map((f) => [f.key, f.label]));

// ---------------------------------------------------------------------------
// Smart field matching rules (ordered specific -> generic)
// ---------------------------------------------------------------------------
const MATCH_RULES = [
  {
    key: 'email',
    autocomplete: ['email'],
    types: ['email'],
    include: [/\be[\s-]?mail\b/i, /\bemail\s*(id|address)?\b/i, /\bmail\s*id\b/i],
    exclude: []
  },
  {
    key: 'pinCode',
    autocomplete: ['postal-code'],
    types: [],
    include: [
      /\bpin\s*code\b/i,
      /\bpincode\b/i,
      /\bpostal\s*code\b/i,
      /\bzip\s*code\b/i,
      /\bzipcode\b/i,
      /\bzip\b/i,
      /\bpost\s*code\b/i,
      /\bpin\b/i
    ],
    exclude: [/\b(mpin|tpin|upi|atm|login|card|secret|password|security|otp)\b/i]
  },
  {
    key: 'mobile',
    autocomplete: ['tel', 'tel-national'],
    types: ['tel'],
    include: [
      /\bmobile\b/i,
      /\bmob\s*(no|num|number)?\b/i,
      /\bphone\b/i,
      /\bcell\b/i,
      /\bcontact\s*(no|num|number)?\b/i,
      /\btelephone\b/i,
      /\bwhatsapp\b/i,
      /\btel\b/i
    ],
    exclude: [/\b(otp|code|country\s*code|std\s*code|emergency)\b/i]
  },
  {
    key: 'dob',
    autocomplete: ['bday'],
    types: [],
    include: [
      /\bdob\b/i,
      /\bd\.o\.b\b/i,
      /\bdate\s*of\s*birth\b/i,
      /\bbirth\s*date\b/i,
      /\bbirthday\b/i,
      /\bbirth\b/i
    ],
    exclude: [/\bplace\s*of\s*birth\b/i, /\bbirth\s*place\b/i]
  },
  {
    key: 'gender',
    autocomplete: ['sex'],
    types: [],
    include: [/\bgender\b/i, /\bsex\b/i],
    exclude: []
  },
  {
    key: 'parentName',
    autocomplete: [],
    types: [],
    include: [
      /\bfather'?s?\s*(full\s*)?name\b/i,
      /\bmother'?s?\s*(full\s*)?name\b/i,
      /\bparent'?s?\s*(full\s*)?name\b/i,
      /\bguardian'?s?\s*(full\s*)?name\b/i,
      /\bfather\b/i,
      /\bmother\b/i,
      /\bguardian\b/i,
      /\bparent\b/i,
      /\bs\/o\b/i,
      /\bd\/o\b/i,
      /\bc\/o\b/i
    ],
    exclude: [/\b(occupation|income|mobile|phone|email|address|dob|age|qualification)\b/i]
  },
  {
    key: 'firstName',
    autocomplete: ['given-name'],
    types: [],
    include: [/\bfirst\s*name\b/i, /\bfname\b/i, /\bgiven\s*name\b/i, /\bforename\b/i],
    exclude: [
      /\b(father|mother|parent|guardian|spouse|husband|wife|nominee|middle|last|sur)\b/i
    ]
  },
  {
    key: 'middleName',
    autocomplete: ['additional-name'],
    types: [],
    include: [/\bmiddle\s*name\b/i, /\bmname\b/i],
    exclude: [
      /\b(father|mother|parent|guardian|spouse|husband|wife|nominee|first|last|sur)\b/i
    ]
  },
  {
    key: 'lastName',
    autocomplete: ['family-name'],
    types: [],
    include: [/\blast\s*name\b/i, /\bsur\s*name\b/i, /\bsurname\b/i, /\blname\b/i, /\bfamily\s*name\b/i],
    exclude: [
      /\b(father|mother|parent|guardian|spouse|husband|wife|nominee|first|middle)\b/i
    ]
  },
  {
    key: 'fullName',
    autocomplete: ['name'],
    types: [],
    include: [
      /\bfull\s*name\b/i,
      /\bapplicant'?s?\s*name\b/i,
      /\bcandidate'?s?\s*name\b/i,
      /\bcitizen'?s?\s*name\b/i,
      /\bbeneficiary'?s?\s*name\b/i,
      /\bholder'?s?\s*name\b/i,
      /\byour\s*name\b/i,
      /\bname\s*as\s*per\b/i,
      /\bapplicantname\b/i,
      /\bfullname\b/i,
      /\bname\b/i
    ],
    exclude: [
      /\b(father|mother|parent|guardian|spouse|husband|wife|nominee)\b/i,
      /\b(first|middle|last|sur)\s*name\b/i,
      /\b(user\s*name|username|login\s*name)\b/i,
      /\b(bank|branch|company|employer|organization|org|school|college|university|institute|hospital|doctor|village|city|town|district|state|country|file|document|doc|course|exam|post|department|portal|office|business|shop)\b/i
    ]
  },
  {
    key: 'district',
    autocomplete: [],
    types: [],
    include: [/\bdistrict\b/i, /\bdistt?\b/i, /\bzila\b/i, /\bzilla\b/i],
    exclude: [/\b(code|id)\b/i]
  },
  {
    key: 'city',
    autocomplete: ['address-level2'],
    types: [],
    include: [
      /\bcity\b/i,
      /\btown\b/i,
      /\bvillage\b/i,
      /\bmunicipality\b/i,
      /\btehsil\b/i,
      /\btaluka?\b/i,
      /\bsub[\s-]?district\b/i
    ],
    exclude: [/\b(code|pin|zip|birth)\b/i]
  },
  {
    key: 'state',
    autocomplete: ['address-level1'],
    types: [],
    include: [/\bstate\b/i, /\bprovince\b/i, /\bunion\s*territory\b/i, /\bstate\s*\/\s*ut\b/i],
    exclude: [/\b(marital|mental|health|code|id|statement)\b/i]
  },
  {
    key: 'address',
    autocomplete: ['street-address', 'address-line1'],
    types: [],
    include: [
      /\bfull\s*address\b/i,
      /\bresidential\s*address\b/i,
      /\bpermanent\s*address\b/i,
      /\bcorrespondence\s*address\b/i,
      /\bmailing\s*address\b/i,
      /\bpresent\s*address\b/i,
      /\bcurrent\s*address\b/i,
      /\bcommunication\s*address\b/i,
      /\bstreet\s*address\b/i,
      /\bhouse\s*(no|number|address)\b/i,
      /\baddress\b/i
    ],
    exclude: [/\b(email|e-mail|ip|web|url|mac|office|work|company|school|college|hospital|bank)\b/i]
  }
];

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  activeTab: 'guide',
  activeActionFilter: 'all',
  activeHighlight: null,
  activeUrl: '',
  restricted: false,
  snapshot: null,
  guide: null,           // Groq guide object
  activeStepIdx: 0,      // 0-based index into guide.steps
  completedSteps: new Set(),
  utilityDoneSteps: new Set(), // steps where user confirmed Save Draft / Save / Print and now asks "Continue?"
  choiceAnswered: false, // tracks if user answered Login vs Sign-Up / New vs Resume on current page
  langPref: 'auto',      // 'auto' or language code ('kn', 'hi', 'en', ...)
  autoFitEnabled: true,  // auto-scales tab so full desktop navbar/Login/Register stay visible
  autoGuideEnabled: true, // auto-scans new pages & continues active step-by-step goal
  currentZoom: 1,
  activeGoal: null,      // { prompt, rootDomain, startedAt }
  isAskingAi: false,
  lastAutoGuideAt: 0,
  lastGuidedSignature: '',
  pendingChangeTimer: null,
  knownControlKeys: new Set(), // tracks visible field/action selectors to detect newly-appeared controls
  profile: {},
  aiSettings: {
    proxyUrl: DEFAULT_PROXY_URL,
    groqApiKey: '',
    model: DEFAULT_MODEL
  },
  fieldMappings: new Map(),
  manualOverrides: new Map(),
  lastFilledSet: new Set(),
  guideCache: new Map() // url|prompt|langCode -> guide (0 tokens on repeat clicks!)
};

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------
const dom = {
  appShell: document.querySelector('.app-shell'),
  compactGuideBar: document.getElementById('compactGuideBar'),
  compactQuestionBtn: document.getElementById('compactQuestionBtn'),
  compactQuestionText: document.getElementById('compactQuestionText'),
  compactLangBadge: document.getElementById('compactLangBadge'),
  toggleExpandBtn: document.getElementById('toggleExpandBtn'),
  compactCloseBtn: document.getElementById('compactCloseBtn'),

  aiStatusBtn: document.getElementById('aiStatusBtn'),
  statusLabel: document.getElementById('statusLabel'),
  openSettingsBtn: document.getElementById('openSettingsBtn'),

  siteTitle: document.getElementById('siteTitle'),
  siteUrl: document.getElementById('siteUrl'),
  scanBtn: document.getElementById('scanBtn'),
  scanBtnLabel: document.getElementById('scanBtnLabel'),
  clearHighlightBtn: document.getElementById('clearHighlightBtn'),
  detectedLangText: document.getElementById('detectedLangText'),
  responseLangSelect: document.getElementById('responseLangSelect'),
  desktopFitToggle: document.getElementById('desktopFitToggle'),
  desktopFitLabel: document.getElementById('desktopFitLabel'),
  autoGuideToggle: document.getElementById('autoGuideToggle'),
  autoGuideLabel: document.getElementById('autoGuideLabel'),
  zoomOutBtn: document.getElementById('zoomOutBtn'),
  zoomValueText: document.getElementById('zoomValueText'),
  zoomInBtn: document.getElementById('zoomInBtn'),
  activeGoalBanner: document.getElementById('activeGoalBanner'),
  activeGoalText: document.getElementById('activeGoalText'),
  stopGoalBtn: document.getElementById('stopGoalBtn'),
  bannerAlert: document.getElementById('bannerAlert'),

  tabBtns: Array.from(document.querySelectorAll('.tab-btn')),
  tabPanels: {
    guide: document.getElementById('panel-guide'),
    forms: document.getElementById('panel-forms'),
    profile: document.getElementById('panel-profile')
  },
  guideBadge: document.getElementById('guideBadge'),
  formsBadge: document.getElementById('formsBadge'),

  promptInput: document.getElementById('promptInput'),
  promptChips: Array.from(document.querySelectorAll('.prompt-chip')),
  askAiBtn: document.getElementById('askAiBtn'),
  askAiBtnLabel: document.getElementById('askAiBtnLabel'),

  langSwitchCard: document.getElementById('langSwitchCard'),
  langSwitchText: document.getElementById('langSwitchText'),
  highlightLangBtn: document.getElementById('highlightLangBtn'),

  choiceCard: document.getElementById('choiceCard'),
  choiceQuestion: document.getElementById('choiceQuestion'),
  choiceButtons: document.getElementById('choiceButtons'),

  walkthroughCard: document.getElementById('walkthroughCard'),
  stepProgressText: document.getElementById('stepProgressText'),
  responseLangChip: document.getElementById('responseLangChip'),
  walkthroughSummary: document.getElementById('walkthroughSummary'),
  clearGuideBtn: document.getElementById('clearGuideBtn'),
  walkthroughProgressFill: document.getElementById('walkthroughProgressFill'),
  stepsList: document.getElementById('stepsList'),

  scanStats: document.getElementById('scanStats'),
  statHeadings: document.getElementById('statHeadings'),
  statActions: document.getElementById('statActions'),
  statFields: document.getElementById('statFields'),

  actionFilterRow: document.getElementById('actionFilterRow'),
  filterChips: Array.from(document.querySelectorAll('.filter-chip')),
  actionCountHint: document.getElementById('actionCountHint'),
  actionsList: document.getElementById('actionsList'),
  headingsBox: document.getElementById('headingsBox'),
  headingsCountPill: document.getElementById('headingsCountPill'),
  headingsList: document.getElementById('headingsList'),

  formSummaryBar: document.getElementById('formSummaryBar'),
  formCountBadge: document.getElementById('formCountBadge'),
  previewFillBtn: document.getElementById('previewFillBtn'),
  fillPreviewCard: document.getElementById('fillPreviewCard'),
  previewSubtitle: document.getElementById('previewSubtitle'),
  closePreviewBtn: document.getElementById('closePreviewBtn'),
  previewItems: document.getElementById('previewItems'),
  cancelFillBtn: document.getElementById('cancelFillBtn'),
  confirmFillBtn: document.getElementById('confirmFillBtn'),
  selectedFillCount: document.getElementById('selectedFillCount'),
  fieldCountHint: document.getElementById('fieldCountHint'),
  fieldsList: document.getElementById('fieldsList'),

  profileForm: document.getElementById('profileForm'),
  profileCompletionText: document.getElementById('profileCompletionText'),
  profileProgressFill: document.getElementById('profileProgressFill'),
  clearProfileBtn: document.getElementById('clearProfileBtn'),
  clearConfirmBar: document.getElementById('clearConfirmBar'),
  cancelClearBtn: document.getElementById('cancelClearBtn'),
  confirmClearBtn: document.getElementById('confirmClearBtn'),

  settingsModal: document.getElementById('settingsModal'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  aiConnectionCard: document.getElementById('aiConnectionCard'),
  aiConnStatusText: document.getElementById('aiConnStatusText'),
  aiSettingsForm: document.getElementById('aiSettingsForm'),
  aiProxyUrl: document.getElementById('ai-proxyUrl'),
  aiModel: document.getElementById('ai-model'),
  aiGroqKey: document.getElementById('ai-groqKey'),
  settingsTestResult: document.getElementById('settingsTestResult'),
  testAiBtn: document.getElementById('testAiBtn'),

  shareExtensionBtn: document.getElementById('shareExtensionBtn'),
  toast: document.getElementById('toast')
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
let toastTimer = null;

function showToast(message, tone = 'default') {
  dom.toast.textContent = message;
  dom.toast.className = 'toast';
  if (tone === 'emerald') dom.toast.classList.add('toast-emerald');
  if (tone === 'amber') dom.toast.classList.add('toast-amber');

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    dom.toast.classList.add('hidden');
  }, 2100);
}

function showBanner(message, tone = 'amber') {
  if (!message) {
    dom.bannerAlert.textContent = '';
    dom.bannerAlert.className = 'banner-alert hidden';
    return;
  }
  dom.bannerAlert.textContent = message;
  dom.bannerAlert.className = 'banner-alert';
  if (tone === 'emerald') dom.bannerAlert.classList.add('alert-emerald');
}

function formatDisplayUrl(rawUrl) {
  if (!rawUrl) return 'No active URL';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const path = parsed.pathname === '/' ? '' : parsed.pathname;
      const combined = parsed.hostname + path;
      return combined.length > 48 ? combined.slice(0, 47) + '…' : combined;
    }
    return rawUrl.slice(0, 48);
  } catch {
    return rawUrl.slice(0, 48);
  }
}

function sendMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({
            ok: false,
            error: chrome.runtime.lastError.message || 'Extension messaging error.'
          });
          return;
        }
        resolve(response || { ok: false, error: 'No response received.' });
      });
    } catch (err) {
      resolve({ ok: false, error: err?.message || 'Unable to send message.' });
    }
  });
}

function switchTab(tabName) {
  state.activeTab = tabName;
  dom.tabBtns.forEach((btn) => {
    const isActive = btn.dataset.tab === tabName;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });
  Object.entries(dom.tabPanels).forEach(([key, panel]) => {
    panel.classList.toggle('active', key === tabName);
  });
}

function getTargetLanguage() {
  if (state.langPref && state.langPref !== 'auto' && SUPPORTED_LANGUAGES[state.langPref]) {
    return SUPPORTED_LANGUAGES[state.langPref];
  }
  const detected = state.snapshot?.language;
  if (detected && detected.name) {
    return detected;
  }
  return SUPPORTED_LANGUAGES.en;
}

function updateDetectedLanguageUI() {
  const lang = state.snapshot?.language;
  if (lang && lang.name) {
    dom.detectedLangText.textContent =
      lang.nativeName && lang.nativeName !== lang.name
        ? `${lang.nativeName} · ${lang.name}`
        : lang.name;
  } else {
    dom.detectedLangText.textContent = 'Auto-detect';
  }
}

function updateZoomUI(zoom = state.currentZoom) {
  state.currentZoom = zoom || 1;
  const pct = Math.round(state.currentZoom * 100);
  if (dom.zoomValueText) dom.zoomValueText.textContent = `${pct}%`;
  if (dom.desktopFitToggle) {
    dom.desktopFitToggle.classList.toggle('active', Boolean(state.autoFitEnabled));
  }
  if (dom.desktopFitLabel) {
    dom.desktopFitLabel.textContent = state.autoFitEnabled
      ? (pct < 98 ? 'Full View' : 'Full View')
      : 'Fit Off';
  }
  if (dom.autoGuideToggle) {
    dom.autoGuideToggle.classList.toggle('active', Boolean(state.autoGuideEnabled));
  }
  if (dom.autoGuideLabel) {
    dom.autoGuideLabel.textContent = state.autoGuideEnabled ? 'Auto · On' : 'Auto · Off';
  }
  if (dom.zoomOutBtn) dom.zoomOutBtn.disabled = state.restricted || pct <= 50;
  if (dom.zoomInBtn) dom.zoomInBtn.disabled = state.restricted || pct >= 125;
}

function getRootDomain(rawUrl) {
  try {
    const parts = new URL(rawUrl).hostname.toLowerCase().split('.');
    return parts.length >= 2 ? parts.slice(-2).join('.') : parts.join('.');
  } catch {
    return '';
  }
}

function computeSnapshotSignature(snapshot) {
  if (!snapshot) return '';
  let pathKey = '';
  try {
    const u = new URL(snapshot.url);
    pathKey = u.hostname + u.pathname;
  } catch {
    pathKey = String(snapshot.url || '');
  }
  const h = (snapshot.headings || []).slice(0, 3).map((x) => x.text.slice(0, 24)).join('|');
  const a = (snapshot.actions || []).slice(0, 6).map((x) => x.text.slice(0, 20)).join('|');
  const f = (snapshot.fields || []).slice(0, 8).map((x) => x.label.slice(0, 18)).join('|');
  return `${pathKey}#${h}#${a}#${f}`;
}

function updateActiveGoalUI() {
  if (!dom.activeGoalBanner || !dom.activeGoalText) return;
  if (state.activeGoal && state.activeGoal.prompt && state.autoGuideEnabled) {
    dom.activeGoalBanner.classList.remove('hidden');
    dom.activeGoalText.textContent = `Auto-guiding: ${state.activeGoal.prompt}`;
  } else {
    dom.activeGoalBanner.classList.add('hidden');
  }
}

function stopActiveGoal() {
  state.activeGoal = null;
  state.lastGuidedSignature = '';
  updateActiveGoalUI();
}

function toggleAutoGuide() {
  state.autoGuideEnabled = !state.autoGuideEnabled;
  chrome.storage.local.set({ [AUTO_GUIDE_PREF_KEY]: state.autoGuideEnabled });
  updateZoomUI(state.currentZoom);
  updateActiveGoalUI();
  showToast(
    state.autoGuideEnabled
      ? 'Auto-scan & auto-guide ON for new pages'
      : 'Auto-guide paused (manual Scan anytime)',
    state.autoGuideEnabled ? 'emerald' : 'default'
  );
}

// ---------------------------------------------------------------------------
// Zero-Token Live Step Sync: prune vanished steps & insert newly revealed ones!
// Also auto-advances when a dropdown option is selected or checkbox is toggled.
// ---------------------------------------------------------------------------
function normControlText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u0DFF\s/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function recordKnownControls(snapshot) {
  const keys = new Set();
  if (!snapshot) return keys;
  for (const f of snapshot.fields || []) {
    if (f.isSearch || f.isLanguage) continue;
    keys.add(f.selector || `lbl:${normControlText(f.label)}`);
  }
  for (const a of snapshot.actions || []) {
    if (a.isSearch || a.category === 'Language') continue;
    if (a.isSubmit) keys.add(a.selector || `act:${normControlText(a.text)}`);
  }
  return keys;
}

function findLiveControlMatch(step, snapshot) {
  if (!step || !snapshot || step.targetType === 'none') return null;
  const targetSel = step.targetSelector || '';
  const targetNorm = normControlText(step.targetText);
  const pool = step.targetType === 'field' ? (snapshot.fields || []) : (snapshot.actions || []);
  const prop = step.targetType === 'field' ? 'label' : 'text';

  if (targetSel) {
    const bySel = pool.find((item) => item.selector === targetSel);
    if (bySel) return bySel;
  }
  if (targetNorm) {
    const byExact = pool.find((item) => normControlText(item[prop]) === targetNorm);
    if (byExact) return byExact;
    const byFuzzy = pool.find((item) => {
      const lbl = normControlText(item[prop]);
      return lbl && lbl.length >= 4 && targetNorm.length >= 4 && (lbl.includes(targetNorm) || targetNorm.includes(lbl));
    });
    if (byFuzzy) return byFuzzy;
  }
  return null;
}

async function syncGuideStepsWithLiveDom({ reHighlightIfActiveChanged = true } = {}) {
  if (!state.guide || !Array.isArray(state.guide.steps) || state.guide.steps.length === 0) {
    return { changed: false, removedCount: 0, addedCount: 0 };
  }
  if (state.isAskingAi || state.restricted) {
    return { changed: false, removedCount: 0, addedCount: 0 };
  }

  const prevKnown = new Set(state.knownControlKeys);
  const prevActiveStep = state.guide.steps[state.activeStepIdx] || null;
  const prevActiveLive =
    prevActiveStep && prevActiveStep.targetType === 'field' && state.snapshot
      ? findLiveControlMatch(prevActiveStep, state.snapshot)
      : null;
  const prevActiveWasFilled = Boolean(prevActiveLive?.filled);
  const prevActiveVal = String(prevActiveLive?.value || '');
  const prevActiveType = prevActiveLive?.type || '';

  const scanned = await sendMessage({ type: 'SCAN_PAGE' });
  if (!scanned.ok || !scanned.snapshot) {
    return { changed: false, removedCount: 0, addedCount: 0 };
  }

  const snap = scanned.snapshot;
  state.snapshot = snap;
  state.knownControlKeys = recordKnownControls(snap);
  computeFieldMappings();
  renderFields();

  let removedCount = 0;
  let addedCount = 0;
  const newSteps = [];
  const newCompleted = new Set();
  let newActiveIdx = -1;
  const coveredSelectors = new Set();
  const coveredLabels = new Set();

  // 1. Keep completed/info steps + steps whose target is still visible; PRUNE vanished pending steps!
  state.guide.steps.forEach((step, oldIdx) => {
    const wasDone = state.completedSteps.has(oldIdx);
    const wasActive = oldIdx === state.activeStepIdx;

    if (step.targetType === 'none' || wasDone) {
      const live = findLiveControlMatch(step, snap);
      const updated = live
        ? {
            ...step,
            targetIndex: Number(live.index),
            targetSelector: live.selector || step.targetSelector,
            _y: typeof live.y === 'number' ? live.y : step._y,
            _x: typeof live.x === 'number' ? live.x : step._x
          }
        : { ...step };
      const idx = newSteps.push(updated) - 1;
      if (wasDone) newCompleted.add(idx);
      if (wasActive) newActiveIdx = idx;
      if (updated.targetSelector) coveredSelectors.add(updated.targetSelector);
      if (updated.targetText) coveredLabels.add(normControlText(updated.targetText));
      return;
    }

    const live = findLiveControlMatch(step, snap);
    if (!live) {
      // Target VANISHED from the live page (e.g., Select Applicant Category hidden!) -> delete step!
      removedCount += 1;
      return;
    }

    const updated = {
      ...step,
      targetIndex: Number(live.index),
      targetSelector: live.selector || step.targetSelector,
      targetText: String(step.targetType === 'field' ? live.label : live.text || step.targetText).trim(),
      _y: typeof live.y === 'number' ? live.y : step._y,
      _x: typeof live.x === 'number' ? live.x : step._x
    };
    const idx = newSteps.push(updated) - 1;
    if (wasActive) newActiveIdx = idx;
    if (updated.targetSelector) coveredSelectors.add(updated.targetSelector);
    if (updated.targetText) coveredLabels.add(normControlText(updated.targetText));
  });

  // 2. INSERT newly revealed editable form controls (skip masked/readonly/search/language, allow CAPTCHA!)
  const candidateFields = (snap.fields || []).filter(
    (f) =>
      !f.isSearch &&
      !f.isLanguage &&
      !f.isMasked &&
      !(f.readOnly && !f.isCaptcha && f.type !== 'captcha')
  );
  for (const f of candidateFields) {
    const key = f.selector || `lbl:${normControlText(f.label)}`;
    const lblNorm = normControlText(f.label);
    const isBrandNew = prevKnown.size > 0 && !prevKnown.has(key);
    const alreadyInGuide =
      (f.selector && coveredSelectors.has(f.selector)) ||
      (lblNorm && coveredLabels.has(lblNorm));

    if (isBrandNew && !alreadyInGuide) {
      const hint =
        f.type === 'radio'
          ? 'choose'
          : f.type === 'select-one'
            ? 'select'
            : f.type === 'checkbox'
              ? 'click'
              : f.type === 'captcha'
                ? 'review'
                : 'fill';
      const title = f.type === 'checkbox' ? 'Tick Checkbox' : f.type === 'captcha' ? 'Complete Verification' : f.label;
      const instruction =
        f.type === 'radio'
          ? `Choose one option under "${f.label}".`
          : f.type === 'select-one'
            ? `Select an option from "${f.label}".`
            : f.type === 'checkbox'
              ? `Review and tick "${String(f.label || '').slice(0, 90)}".`
              : f.type === 'captcha'
                ? 'Manually complete the CAPTCHA verification to continue.'
                : `Enter your ${f.label}.`;

      newSteps.push({
        title: String(title || 'New Field').slice(0, 80),
        instruction,
        targetType: 'field',
        targetIndex: Number(f.index),
        targetText: f.label,
        targetSelector: f.selector || '',
        tooltip: String(title || 'New Field').slice(0, 40),
        tone: f.type === 'select-one' || f.type === 'checkbox' || f.type === 'captcha' ? 'amber' : 'emerald',
        actionHint: hint,
        _y: typeof f.y === 'number' ? f.y : Number.MAX_SAFE_INTEGER,
        _x: typeof f.x === 'number' ? f.x : 0,
        _isNew: true
      });
      addedCount += 1;
      if (f.selector) coveredSelectors.add(f.selector);
      if (lblNorm) coveredLabels.add(lblNorm);
    }
  }

  if (removedCount === 0 && addedCount === 0) {
    // Still refresh silent target indices/selectors so highlights stay accurate!
    state.guide.steps = newSteps;

    // Bulletproof state-transition auto-advance (catches dropdown/radio/checkbox picks
    // even when a framework swallows JS `change` events — e.g. Gender dropdown!)
    if (
      reHighlightIfActiveChanged &&
      prevActiveStep &&
      !state.completedSteps.has(state.activeStepIdx) &&
      ['select-one', 'radio', 'checkbox'].includes(prevActiveType)
    ) {
      const nowLive = findLiveControlMatch(prevActiveStep, snap);
      const justFilled = nowLive && !prevActiveWasFilled && Boolean(nowLive.filled);
      const valueChanged =
        nowLive &&
        Boolean(nowLive.filled) &&
        String(nowLive.value || '') !== '' &&
        String(nowLive.value || '') !== prevActiveVal;

      if (justFilled || valueChanged) {
        state.completedSteps.add(state.activeStepIdx);
        let nextIdx = -1;
        for (let i = state.activeStepIdx + 1; i < state.guide.steps.length; i++) {
          if (!state.completedSteps.has(i)) {
            nextIdx = i;
            break;
          }
        }
        if (nextIdx >= 0) {
          state.activeStepIdx = nextIdx;
          await goToStep(nextIdx, { spotlight: true });
        } else {
          renderWalkthrough();
          await clearPageHighlight();
        }
        return { changed: true, removedCount: 0, addedCount: 0, autoAdvanced: true };
      }
    }

    return { changed: false, removedCount: 0, addedCount: 0 };
  }

  // Re-sort ONLY uncompleted steps by real page (y, x) while keeping completed steps at the top
  const doneSteps = newSteps
    .map((s, i) => ({ s, wasDone: newCompleted.has(i), wasActive: i === newActiveIdx }))
    .filter((x) => x.wasDone);
  const pendingSteps = newSteps
    .map((s, i) => ({ s, wasDone: newCompleted.has(i), wasActive: i === newActiveIdx }))
    .filter((x) => !x.wasDone)
    .sort((a, b) => {
      const ay = typeof a.s._y === 'number' ? a.s._y : Number.MAX_SAFE_INTEGER;
      const by = typeof b.s._y === 'number' ? b.s._y : Number.MAX_SAFE_INTEGER;
      if (ay !== by && Math.abs(ay - by) > 20) return ay - by;
      return (Number(a.s._x) || 0) - (Number(b.s._x) || 0);
    });

  const merged = [...doneSteps, ...pendingSteps];
  const finalCompleted = new Set();
  let finalActive = -1;
  state.guide.steps = merged.map((entry, idx) => {
    if (entry.wasDone) finalCompleted.add(idx);
    if (entry.wasActive) finalActive = idx;
    const { _isNew, ...cleanStep } = entry.s;
    return { ...cleanStep, stepNumber: idx + 1 };
  });
  state.completedSteps = finalCompleted;

  // If the previously active step vanished, smoothly move active index to the first remaining pending step!
  const activeWasRemoved = finalActive === -1;
  if (activeWasRemoved) {
    const firstPending = state.guide.steps.findIndex((_, i) => !state.completedSteps.has(i));
    state.activeStepIdx = firstPending >= 0 ? firstPending : Math.max(0, state.guide.steps.length - 1);
  } else {
    state.activeStepIdx = finalActive;
  }

  renderWalkthrough();

  const noteParts = [];
  if (removedCount > 0) noteParts.push(`removed ${removedCount} hidden`);
  if (addedCount > 0) noteParts.push(`added ${addedCount} new`);
  showToast(`Steps updated: ${noteParts.join(', ')}`, 'emerald');

  if (reHighlightIfActiveChanged && activeWasRemoved && state.guide.steps[state.activeStepIdx]) {
    await goToStep(state.activeStepIdx, { spotlight: true });
  } else if (
    reHighlightIfActiveChanged &&
    prevActiveStep &&
    state.guide.steps[state.activeStepIdx] &&
    state.guide.steps[state.activeStepIdx].targetSelector !== prevActiveStep.targetSelector
  ) {
    await goToStep(state.activeStepIdx, { spotlight: true });
  }

  return { changed: true, removedCount, addedCount };
}

function handleFieldFocused(msg) {
  if (!state.guide || !Array.isArray(state.guide.steps) || state.guide.steps.length === 0) return;
  const steps = state.guide.steps;

  const findStepIdx = (sel, lbl) => {
    const lblNorm = normControlText(lbl);
    return steps.findIndex((s) => {
      if (s.targetType !== 'field') return false;
      if (sel && s.targetSelector === sel) return true;
      if (lblNorm && s.targetText) {
        const sNorm = normControlText(s.targetText);
        if (sNorm === lblNorm || (sNorm.length >= 4 && lblNorm.includes(sNorm))) return true;
      }
      return false;
    });
  };

  let changed = false;

  // 1. If the user actually filled the previous field and moved to a new field, mark previous step DONE (✓)!
  if (msg.prevHasValue && (msg.prevSelector || msg.prevLabel)) {
    const prevIdx = findStepIdx(msg.prevSelector, msg.prevLabel);
    if (prevIdx >= 0 && !state.completedSteps.has(prevIdx)) {
      state.completedSteps.add(prevIdx);
      changed = true;
    }
  }

  // 2. Move sidebar highlight AND live on-page ring to the field the user just clicked into!
  const nextIdx = findStepIdx(msg.selector, msg.label);
  const movedStep = nextIdx >= 0 && nextIdx !== state.activeStepIdx;
  if (movedStep) {
    state.activeStepIdx = nextIdx;
    changed = true;
  }

  if (movedStep) {
    goToStep(nextIdx, { spotlight: true, noScroll: true });
  } else if (nextIdx >= 0) {
    // Even if already on that step, make sure the ring is visible on the currently filling field!
    const step = steps[nextIdx];
    const alreadyShown =
      state.activeHighlight &&
      state.activeHighlight.targetType === 'field' &&
      state.activeHighlight.targetIndex === step.targetIndex;
    if (!alreadyShown) {
      goToStep(nextIdx, { spotlight: true, noScroll: true });
    } else if (changed) {
      renderWalkthrough();
    }
  } else if (changed) {
    renderWalkthrough();
  }
}

async function handleControlInteracted(msg) {
  if (!msg || !msg.valid) return;
  if (!state.guide || !Array.isArray(state.guide.steps) || state.guide.steps.length === 0) return;

  // 1. First sync DOM so vanished/added dependent fields (like Applicant Category!) update immediately
  await syncGuideStepsWithLiveDom({ reHighlightIfActiveChanged: false });

  // 2. Locate the step matching this dropdown/checkbox
  const steps = state.guide.steps;
  const msgSel = msg.selector || '';
  const msgAltSel = msg.altSelector || '';
  const msgLbl = normControlText(msg.label);

  let matchIdx = steps.findIndex((s) => {
    if (msgSel && s.targetSelector === msgSel) return true;
    if (msgAltSel && s.targetSelector === msgAltSel) return true;
    if (msgLbl && s.targetText) {
      const sNorm = normControlText(s.targetText);
      if (sNorm === msgLbl || (sNorm.length >= 4 && msgLbl.includes(sNorm))) return true;
    }
    return false;
  });

  // Fallback for dropdown/checkbox steps where actionHint might be 'fill' or selector differed on custom proxy
  if (matchIdx === -1) {
    const active = steps[state.activeStepIdx];
    const activeLiveField =
      active && active.targetType === 'field'
        ? (state.snapshot?.fields || []).find(
            (f) => f.selector === active.targetSelector || f.index === active.targetIndex
          )
        : null;
    const activeLooksSelect =
      active &&
      (active.actionHint === 'select' ||
        activeLiveField?.type === 'select-one' ||
        /\b(select|choose|dropdown)\b/i.test(`${active.title} ${active.instruction}`));
    const activeLooksCheckbox =
      active &&
      (active.actionHint === 'click' ||
        activeLiveField?.type === 'checkbox' ||
        /\b(checkbox|consent|agree|tick)\b/i.test(`${active.title} ${active.instruction}`));

    const activeLooksRadio =
      active &&
      (active.actionHint === 'choose' ||
        activeLiveField?.type === 'radio' ||
        /\b(choose|option|radio|mode)\b/i.test(`${active.title} ${active.instruction}`));

    if (
      active &&
      active.targetType === 'field' &&
      ((msg.controlKind === 'select' && activeLooksSelect) ||
        (msg.controlKind === 'radio' && activeLooksRadio) ||
        (msg.controlKind === 'checkbox' && activeLooksCheckbox))
    ) {
      matchIdx = state.activeStepIdx;
    }
  }

  if (matchIdx === -1) return;

  // For checkboxes: mark completed & advance when ticked (or when unticked if it's the active checkbox step)
  state.completedSteps.add(matchIdx);

  // Move automatically to the next uncompleted visible step!
  let nextIdx = -1;
  for (let i = matchIdx + 1; i < steps.length; i++) {
    if (!state.completedSteps.has(i)) {
      nextIdx = i;
      break;
    }
  }
  if (nextIdx === -1) {
    nextIdx = steps.findIndex((_, i) => !state.completedSteps.has(i));
  }

  if (nextIdx >= 0) {
    state.activeStepIdx = nextIdx;
    await goToStep(nextIdx, { spotlight: true });
  } else {
    renderWalkthrough();
    await clearPageHighlight();
    showToast('All steps completed!', 'emerald');
  }

  // Follow-up sync catches frameworks (Angular/JS) that hide dependent fields 300-600ms after selection
  // (e.g., dependent category dropdown vanishing after choosing application type!)
  if (msg.controlKind === 'select' || msg.controlKind === 'radio') {
    setTimeout(() => {
      syncGuideStepsWithLiveDom({ reHighlightIfActiveChanged: true });
    }, 480);
  }
}

function scheduleAutoScanAndContinue({ urlChanged = false } = {}) {
  if (state.restricted) return;
  if (state.pendingChangeTimer) clearTimeout(state.pendingChangeTimer);

  state.pendingChangeTimer = setTimeout(async () => {
    if (state.isAskingAi) return;

    // On SAME URL with an active guide: dynamically prune vanished steps & add new fields (0 tokens!)
    if (!urlChanged && state.guide && state.guide.steps && state.guide.steps.length > 0) {
      await syncGuideStepsWithLiveDom({ reHighlightIfActiveChanged: true });
      return;
    }

    if (urlChanged) {
      await applyDesktopFitIfEnabled({ rescanAfter: false });
    }

    const scanned = await scanActivePage({ silent: true });
    if (!scanned || !state.snapshot) return;

    // Only auto-call Groq when Auto-Guide is ON and user has an active goal on this portal
    if (!state.autoGuideEnabled || !state.activeGoal || state.isAskingAi) return;

    // Stop stale goals older than 15 minutes
    if (Date.now() - state.activeGoal.startedAt > 15 * 60 * 1000) {
      stopActiveGoal();
      return;
    }

    // Only continue on the same root domain (e.g. passportindia.gov.in -> portal2.passportindia.gov.in)
    const currRoot = getRootDomain(state.snapshot.url);
    if (state.activeGoal.rootDomain && currRoot && currRoot !== state.activeGoal.rootDomain) {
      return;
    }

    // Skip if page content didn't actually change (0 wasted tokens!)
    const sig = computeSnapshotSignature(state.snapshot);
    if (sig === state.lastGuidedSignature) return;

    // Respect cooldown to prevent burst token drain on chatty SPA pages
    if (Date.now() - state.lastAutoGuideAt < AUTO_GUIDE_COOLDOWN_MS) return;

    await askGroqForGuide(state.activeGoal.prompt, { isAutoContinue: true });
  }, urlChanged ? 600 : 850);
}

async function applyDesktopFitIfEnabled({ rescanAfter = false } = {}) {
  if (state.restricted) {
    updateZoomUI(1);
    return;
  }
  if (!state.autoFitEnabled) {
    const zRes = await sendMessage({ type: 'GET_TAB_ZOOM' });
    if (zRes.ok) updateZoomUI(zRes.zoom);
    return;
  }
  const fitRes = await sendMessage({
    type: 'AUTO_FIT_TAB',
    payload: { targetWidth: DEFAULT_DESKTOP_WIDTH }
  });
  if (fitRes.ok) {
    updateZoomUI(fitRes.zoom || 1);
    // Give CSS media queries a moment to reveal desktop Login/Register buttons
    if (fitRes.changed) {
      await new Promise((r) => setTimeout(r, 240));
    }
    if (rescanAfter && fitRes.changed) {
      await scanActivePage({ silent: true });
    }
  }
}

async function adjustManualZoom(delta) {
  if (state.restricted) return;
  const nextZoom = Math.max(0.5, Math.min(1.25, Math.round((state.currentZoom + delta) * 20) / 20));
  const res = await sendMessage({ type: 'SET_TAB_ZOOM', payload: { zoom: nextZoom } });
  if (res.ok) {
    updateZoomUI(res.zoom || nextZoom);
    // Slight wait so responsive navbar updates before re-scanning
    await new Promise((r) => setTimeout(r, 200));
    await scanActivePage({ silent: true });
    showToast(`Website zoom: ${Math.round((res.zoom || nextZoom) * 100)}%`, 'emerald');
  }
}

async function toggleDesktopFit() {
  state.autoFitEnabled = !state.autoFitEnabled;
  chrome.storage.local.set({ [FIT_PREF_KEY]: state.autoFitEnabled });

  if (state.autoFitEnabled) {
    await applyDesktopFitIfEnabled({ rescanAfter: false });
    await scanActivePage({ silent: true });
    showToast(
      state.currentZoom < 0.98
        ? `Full Site View ON (${Math.round(state.currentZoom * 100)}%) — restores when closed`
        : 'Full Site View ON',
      'emerald'
    );
  } else {
    const res = await sendMessage({ type: 'RESTORE_TAB_ZOOM' });
    updateZoomUI(res.ok ? res.zoom || 1 : 1);
    await new Promise((r) => setTimeout(r, 200));
    await scanActivePage({ silent: true });
    showToast('Restored normal 100% website view', 'default');
  }
}

function updateActiveTabMeta(tab) {
  if (!tab) return;
  const urlChanged = Boolean(state.activeUrl && tab.url && state.activeUrl !== tab.url);
  state.activeUrl = tab.url || '';
  state.restricted = Boolean(tab.restricted);

  dom.siteTitle.textContent = tab.title || 'Untitled page';
  dom.siteUrl.textContent = formatDisplayUrl(tab.url);

  if (tab.restricted) {
    showBanner(
      'Chrome blocks extensions on internal browser pages. Switch to a government website tab.'
    );
    dom.askAiBtn.disabled = true;
    dom.scanBtn.disabled = true;
    updateZoomUI(1);
  } else {
    dom.askAiBtn.disabled = false;
    dom.scanBtn.disabled = false;
    showBanner('');
    if (urlChanged) {
      state.snapshot = null;
      state.completedSteps.clear();
      state.activeStepIdx = 0;
      dom.clearHighlightBtn.classList.add('hidden');
      // Auto-fit, auto-scan, and auto-continue active goal without clicking Scan!
      scheduleAutoScanAndContinue({ urlChanged: true });
    }
  }
}

// ---------------------------------------------------------------------------
// AI Settings & Connection Status
// ---------------------------------------------------------------------------
function loadAiSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get(
      [AI_SETTINGS_KEY, LANG_PREF_KEY, FIT_PREF_KEY, AUTO_GUIDE_PREF_KEY],
      (result) => {
        const saved =
          result && typeof result[AI_SETTINGS_KEY] === 'object' && result[AI_SETTINGS_KEY]
            ? result[AI_SETTINGS_KEY]
            : {};
        const savedModel = (saved.model || DEFAULT_MODEL).trim();
        state.aiSettings = {
          proxyUrl: (saved.proxyUrl || DEFAULT_PROXY_URL).trim(),
          groqApiKey: (saved.groqApiKey || '').trim(),
          model: VALID_MODELS.has(savedModel) ? savedModel : DEFAULT_MODEL
        };
        state.langPref = result?.[LANG_PREF_KEY] || 'auto';
        state.autoFitEnabled =
          result?.[FIT_PREF_KEY] !== undefined ? Boolean(result[FIT_PREF_KEY]) : true;
        state.autoGuideEnabled =
          result?.[AUTO_GUIDE_PREF_KEY] !== undefined ? Boolean(result[AUTO_GUIDE_PREF_KEY]) : true;
        dom.responseLangSelect.value = state.langPref;
        updateZoomUI(state.currentZoom);
        updateActiveGoalUI();
        dom.aiProxyUrl.value = state.aiSettings.proxyUrl;
        dom.aiModel.value = state.aiSettings.model;
        dom.aiGroqKey.value = state.aiSettings.groqApiKey;
        resolve(state.aiSettings);
      }
    );
  });
}

async function refreshAiStatus() {
  const status = await sendMessage({ type: 'GET_AI_STATUS' });
  dom.aiStatusBtn.className = 'status-chip';

  if (status.mode === 'proxy') {
    dom.aiStatusBtn.classList.add('status-emerald');
    dom.statusLabel.textContent = 'Groq · .env';
    dom.aiConnectionCard.className = 'conn-box is-ok';
    dom.aiConnStatusText.textContent = `Connected via local .env proxy (${status.proxyModel})`;
  } else if (status.mode === 'direct') {
    dom.aiStatusBtn.classList.add('status-emerald');
    dom.statusLabel.textContent = 'Groq · Ready';
    dom.aiConnectionCard.className = 'conn-box is-ok';
    dom.aiConnStatusText.textContent = `Connected using your local Groq API key (${status.model})`;
  } else if (status.proxyOnline && !status.proxyHasKey) {
    dom.aiStatusBtn.classList.add('status-warning');
    dom.statusLabel.textContent = 'Add Key';
    dom.aiConnectionCard.className = 'conn-box is-warn';
    dom.aiConnStatusText.textContent =
      'Proxy is online, but GROQ_API_KEY is empty in .env. Add it & restart npm start, or paste a key below.';
  } else {
    dom.aiStatusBtn.classList.add('status-warning');
    dom.statusLabel.textContent = 'Setup AI';
    dom.aiConnectionCard.className = 'conn-box is-warn';
    dom.aiConnStatusText.textContent =
      'Not connected yet. Paste a free Groq API key above (from console.groq.com/keys) or connect a proxy server.';
  }
  return status;
}

function openSettingsModal() {
  dom.settingsTestResult.classList.add('hidden');
  dom.aiProxyUrl.value = state.aiSettings.proxyUrl;
  dom.aiModel.value = state.aiSettings.model;
  dom.aiGroqKey.value = state.aiSettings.groqApiKey;
  dom.settingsModal.classList.remove('hidden');
  refreshAiStatus();
}

function closeSettingsModal() {
  dom.settingsModal.classList.add('hidden');
}

function saveAiSettings(event) {
  event.preventDefault();
  const updated = {
    proxyUrl: (dom.aiProxyUrl.value || DEFAULT_PROXY_URL).trim().replace(/\/+$/, ''),
    model: (dom.aiModel.value || DEFAULT_MODEL).trim(),
    groqApiKey: (dom.aiGroqKey.value || '').trim()
  };

  chrome.storage.local.set({ [AI_SETTINGS_KEY]: updated }, async () => {
    state.aiSettings = updated;
    await refreshAiStatus();
    showToast('Groq AI settings saved', 'emerald');
    closeSettingsModal();
  });
}

async function testAiConnection() {
  dom.testAiBtn.disabled = true;
  dom.testAiBtn.textContent = 'Testing…';
  dom.settingsTestResult.classList.add('hidden');

  const res = await sendMessage({
    type: 'TEST_AI_CONNECTION',
    payload: {
      proxyUrl: dom.aiProxyUrl.value.trim(),
      model: dom.aiModel.value,
      groqApiKey: dom.aiGroqKey.value.trim()
    }
  });

  dom.testAiBtn.disabled = false;
  dom.testAiBtn.textContent = 'Test Connection';
  dom.settingsTestResult.classList.remove('hidden');

  if (res.ok) {
    dom.settingsTestResult.className = 'banner-alert alert-emerald';
    dom.settingsTestResult.textContent = `✓ Connected via ${res.mode === 'proxy' ? '.env proxy' : 'direct Groq key'} (${res.model}, ${res.latencyMs}ms).`;
  } else {
    dom.settingsTestResult.className = 'banner-alert';
    dom.settingsTestResult.textContent = res.error || 'Connection failed.';
  }
}

// ---------------------------------------------------------------------------
// Profile Storage (chrome.storage.local only)
// ---------------------------------------------------------------------------
function updateProfileCompletion() {
  const filledCount = PROFILE_FIELDS.reduce(
    (count, f) => count + (String(state.profile[f.key] || '').trim() ? 1 : 0),
    0
  );
  const total = PROFILE_FIELDS.length;
  dom.profileCompletionText.textContent = `${filledCount}/${total} saved`;
  dom.profileProgressFill.style.width = `${Math.round((filledCount / total) * 100)}%`;
}

function populateProfileForm() {
  PROFILE_FIELDS.forEach(({ key }) => {
    const input = document.getElementById(`prof-${key}`);
    if (input) input.value = state.profile[key] || '';
  });
  updateProfileCompletion();
}

function loadProfile() {
  return new Promise((resolve) => {
    chrome.storage.local.get([PROFILE_STORAGE_KEY], (result) => {
      state.profile =
        result && typeof result[PROFILE_STORAGE_KEY] === 'object' && result[PROFILE_STORAGE_KEY]
          ? result[PROFILE_STORAGE_KEY]
          : {};
      populateProfileForm();
      resolve(state.profile);
    });
  });
}

function saveProfile(event) {
  event.preventDefault();
  const updated = {};
  PROFILE_FIELDS.forEach(({ key }) => {
    const input = document.getElementById(`prof-${key}`);
    updated[key] = input ? input.value.trim() : '';
  });

  chrome.storage.local.set({ [PROFILE_STORAGE_KEY]: updated }, () => {
    state.profile = updated;
    updateProfileCompletion();
    dom.clearConfirmBar.classList.add('hidden');
    if (state.snapshot) {
      computeFieldMappings();
      renderFields();
    }
    showToast('Profile saved locally in Chrome', 'emerald');
  });
}

function clearProfile() {
  chrome.storage.local.remove([PROFILE_STORAGE_KEY], () => {
    state.profile = {};
    populateProfileForm();
    dom.clearConfirmBar.classList.add('hidden');
    if (state.snapshot) {
      computeFieldMappings();
      renderFields();
    }
    showToast('Saved profile cleared', 'amber');
  });
}

// ---------------------------------------------------------------------------
// Smart Field Matcher
// ---------------------------------------------------------------------------
function normalizeForMatching(text) {
  return String(text || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_.$[\]-]+/g, ' ')
    .toLowerCase()
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function matchFieldToProfileKey(field) {
  if (
    !field ||
    field.isFile ||
    field.isSensitive ||
    field.isLanguage ||
    field.isSearch ||
    field.readOnly ||
    field.type === 'checkbox'
  ) {
    return '';
  }

  const labelNorm = normalizeForMatching(field.label);
  const nameIdNorm = normalizeForMatching(`${field.name} ${field.id}`);
  const phNorm = normalizeForMatching(field.placeholder);
  const combined = `${labelNorm} ${nameIdNorm} ${phNorm}`.trim();
  const ac = (field.autocomplete || '').toLowerCase();

  // Pass 1: strong signals (autocomplete, input type, label, name/id)
  for (const rule of MATCH_RULES) {
    if (rule.exclude.some((rx) => rx.test(labelNorm) || rx.test(nameIdNorm))) {
      continue;
    }
    if (ac && rule.autocomplete.includes(ac)) {
      return rule.key;
    }
    if (rule.types.includes(field.type)) {
      return rule.key;
    }
    if (rule.include.some((rx) => rx.test(labelNorm) || rx.test(nameIdNorm))) {
      return rule.key;
    }
  }

  // Pass 2: fallback to placeholder only when label/name didn't match
  if (phNorm) {
    for (const rule of MATCH_RULES) {
      if (rule.exclude.some((rx) => rx.test(labelNorm) || rx.test(combined))) {
        continue;
      }
      if (rule.include.some((rx) => rx.test(phNorm))) {
        return rule.key;
      }
    }
  }

  return '';
}

function computeFieldMappings() {
  state.fieldMappings.clear();
  if (!state.snapshot || !Array.isArray(state.snapshot.fields)) return;

  for (const field of state.snapshot.fields) {
    if (state.manualOverrides.has(field.index)) {
      state.fieldMappings.set(field.index, state.manualOverrides.get(field.index));
    } else {
      state.fieldMappings.set(field.index, matchFieldToProfileKey(field));
    }
  }
}

function splitFullName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', middleName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], middleName: '', lastName: '' };
  if (parts.length === 2) return { firstName: parts[0], middleName: '', lastName: parts[1] };
  return {
    firstName: parts[0],
    middleName: parts.slice(1, -1).join(' '),
    lastName: parts[parts.length - 1]
  };
}

function getEffectiveFieldValue(profileKey) {
  if (!profileKey) return '';
  const direct = String(state.profile[profileKey] || '').trim();
  if (direct) return direct;
  if (profileKey === 'firstName' || profileKey === 'middleName' || profileKey === 'lastName') {
    return splitFullName(state.profile.fullName)[profileKey] || '';
  }
  return '';
}

// ---------------------------------------------------------------------------
// Spotlighting & Step-by-Step Walkthrough
// ---------------------------------------------------------------------------
async function spotlightElement(targetType, targetIndex, options = {}) {
  const res = await sendMessage({
    type: 'HIGHLIGHT_ELEMENT',
    payload: {
      targetType,
      targetIndex,
      selector: options.selector || '',
      expectedText: options.expectedText || '',
      tone: options.tone || 'amber',
      label: options.label || (targetType === 'field' ? 'Fill this field' : 'Click here next'),
      dimBackdrop: Boolean(options.dimBackdrop),
      stepInfo: options.stepInfo || null,
      noScroll: Boolean(options.noScroll)
    }
  });

  if (!res.ok) {
    showToast(res.error || 'Could not highlight that element', 'amber');
    return false;
  }

  state.activeHighlight = { targetType, targetIndex };
  dom.clearHighlightBtn.classList.remove('hidden');
  return true;
}

async function clickPageElement(targetType, targetIndex, options = {}) {
  const res = await sendMessage({
    type: 'CLICK_ELEMENT',
    payload: {
      targetType,
      targetIndex,
      selector: options.selector || '',
      expectedText: options.expectedText || ''
    }
  });

  if (!res.ok) {
    showToast(res.error || 'Could not click that element', 'amber');
    return null;
  }

  state.activeHighlight = null;
  dom.clearHighlightBtn.classList.add('hidden');
  return res;
}

async function clearPageHighlight() {
  await sendMessage({ type: 'CLEAR_HIGHLIGHT' });
  state.activeHighlight = null;
  dom.clearHighlightBtn.classList.add('hidden');
  if (state.snapshot) {
    renderActions();
    renderFields();
  }
}

async function goToStep(stepIdx, { spotlight = true, noScroll = false } = {}) {
  if (!state.guide || !Array.isArray(state.guide.steps) || state.guide.steps.length === 0) {
    return;
  }
  const total = state.guide.steps.length;
  const clamped = Math.max(0, Math.min(total - 1, stepIdx));

  // Mark previous steps as completed visually when advancing forward
  if (clamped > state.activeStepIdx) {
    for (let i = state.activeStepIdx; i < clamped; i++) {
      state.completedSteps.add(i);
    }
  }

  state.activeStepIdx = clamped;
  renderWalkthrough();

  if (!spotlight) return;

  const step = state.guide.steps[clamped];
  if (step.targetType !== 'none' && (step.targetIndex !== null || step.targetSelector || step.targetText)) {
    await spotlightElement(step.targetType, step.targetIndex, {
      selector: step.targetSelector || '',
      expectedText: step.targetText || '',
      tone: step.tone || 'amber',
      label: step.tooltip || step.title,
      dimBackdrop: true,
      noScroll,
      stepInfo: {
        stepNumber: step.stepNumber,
        totalSteps: total,
        instruction: step.instruction,
        hasPrev: clamped > 0,
        hasNext: clamped < total - 1,
        prevLabel: '←',
        nextLabel: clamped < total - 1 ? 'Next →' : 'Done'
      }
    });
  } else {
    await clearPageHighlight();
  }
}

function renderLanguageSwitchCard() {
  const aiTip = state.guide?.languageSwitchTip;
  const detectedSwitchers = state.snapshot?.languageSwitchers || [];

  if (aiTip && aiTip.instruction) {
    dom.langSwitchCard.classList.remove('hidden');
    dom.langSwitchText.textContent = aiTip.instruction;
    if (aiTip.found && aiTip.targetType !== 'none' && aiTip.targetIndex !== null) {
      dom.highlightLangBtn.classList.remove('hidden');
      dom.highlightLangBtn.onclick = () =>
        spotlightElement(aiTip.targetType, aiTip.targetIndex, {
          selector: aiTip.targetSelector || '',
          expectedText: aiTip.targetText || '',
          tone: 'amber',
          label: 'Change Language',
          dimBackdrop: true
        });
    } else if (detectedSwitchers.length > 0) {
      const first = detectedSwitchers[0];
      dom.highlightLangBtn.classList.remove('hidden');
      dom.highlightLangBtn.onclick = () =>
        spotlightElement(first.targetType, first.targetIndex, {
          expectedText: first.text || '',
          tone: 'amber',
          label: first.text || 'Change Language',
          dimBackdrop: true
        });
    } else {
      dom.highlightLangBtn.classList.add('hidden');
    }
    return;
  }

  if (detectedSwitchers.length > 0) {
    const first = detectedSwitchers[0];
    dom.langSwitchCard.classList.remove('hidden');
    dom.langSwitchText.textContent = `Language switcher detected on this website: "${first.text}". Click to spotlight it.`;
    dom.highlightLangBtn.classList.remove('hidden');
    dom.highlightLangBtn.onclick = () =>
      spotlightElement(first.targetType, first.targetIndex, {
        expectedText: first.text || '',
        tone: 'amber',
        label: first.text || 'Change Language',
        dimBackdrop: true
      });
    return;
  }

  dom.langSwitchCard.classList.add('hidden');
}

// ---------------------------------------------------------------------------
// Contextual Quick Choice Card (e.g., Already have an account? Login vs Sign Up)
// Zero hardcoding — works on any portal with Login/Sign-Up or New/Resume choices!
// ---------------------------------------------------------------------------
function detectLocalChoicePrompt(snapshot) {
  if (!snapshot) return null;
  const actions = (snapshot.actions || []).filter((a) => !a.isSearch && a.category !== 'Language');
  const fields = (snapshot.fields || []).filter((f) => !f.isSearch && !f.isLanguage);
  const titleAndHeadings = [
    snapshot.title || '',
    ...(snapshot.headings || []).map((h) => h.text || '')
  ].join(' ');

  const findAction = (rx) => actions.find((a) => rx.test(a.text || ''));
  const findField = (rx) => fields.find((f) => rx.test(`${f.label || ''} ${f.placeholder || ''} ${f.name || ''}`));

  // 1. Account check: Login vs Sign-Up / Register / New User
  // Also checks page title/headings (e.g. voters.eci.gov.in has title="Login" + "Sign-Up" link!)
  const signUpAction = findAction(/\b(sign[\s-]?up|register|new\s*user|create\s*account)\b/i);
  const loginAction = findAction(/\b(log[\s-]?in|sign[\s-]?in|existing\s*user|request\s*otp|send\s*otp)\b/i);
  const loginField = findField(/\b(mobile|epic|email|username|user\s*id|password)\b/i);
  const pageLooksLikeLogin = /\b(log[\s-]?in|sign[\s-]?in)\b/i.test(titleAndHeadings);

  const loginTarget = loginAction && /\b(log[\s-]?in|sign[\s-]?in|existing\s*user)\b/i.test(loginAction.text || '')
    ? { targetType: 'action', targetIndex: loginAction.index, targetText: loginAction.text, targetSelector: loginAction.selector }
    : loginField
      ? { targetType: 'field', targetIndex: loginField.index, targetText: loginField.label, targetSelector: loginField.selector }
      : loginAction
        ? { targetType: 'action', targetIndex: loginAction.index, targetText: loginAction.text, targetSelector: loginAction.selector }
        : null;

  if (signUpAction && (loginTarget || pageLooksLikeLogin)) {
    return {
      question: 'Do you already have an account?',
      options: [
        {
          label: 'Yes, Login',
          ...(loginTarget || { targetType: 'none', targetIndex: null, targetText: 'Login', targetSelector: '' }),
          tone: 'emerald'
        },
        {
          label: 'No, Sign Up',
          targetType: 'action',
          targetIndex: signUpAction.index,
          targetText: signUpAction.text,
          targetSelector: signUpAction.selector,
          tone: 'amber'
        }
      ]
    };
  }

  // 2. Application check: New vs Resume
  const newApp = findAction(/\b(new\s*application|fresh\s*application|apply\s*online)\b/i);
  const resumeApp = findAction(/\b(resume\s*application|existing\s*application|continue\s*application|with\s*token)\b/i);
  if (newApp && resumeApp) {
    return {
      question: 'Are you starting fresh or resuming an application?',
      options: [
        {
          label: 'New Application',
          targetType: 'action',
          targetIndex: newApp.index,
          targetText: newApp.text,
          targetSelector: newApp.selector,
          tone: 'emerald'
        },
        {
          label: 'Resume Existing',
          targetType: 'action',
          targetIndex: resumeApp.index,
          targetText: resumeApp.text,
          targetSelector: resumeApp.selector,
          tone: 'amber'
        }
      ]
    };
  }

  return null;
}

function getActiveChoice() {
  const aiChoice = state.guide?.choicePrompt;
  if (aiChoice && aiChoice.options?.length >= 2) {
    return aiChoice;
  }
  return detectLocalChoicePrompt(state.snapshot);
}

function renderChoiceCard() {
  // Once the user answers the question on this page, keep it hidden!
  if (state.choiceAnswered) {
    dom.choiceCard.classList.add('hidden');
    dom.choiceCard.classList.remove('needs-answer');
    return;
  }

  const choice = getActiveChoice();

  if (!choice || !Array.isArray(choice.options) || choice.options.length < 2) {
    dom.choiceCard.classList.add('hidden');
    dom.choiceCard.classList.remove('needs-answer');
    return;
  }

  dom.choiceCard.classList.remove('hidden');
  dom.choiceCard.classList.add('needs-answer');
  dom.choiceQuestion.textContent = choice.question || 'Which option applies to you?';
  dom.choiceButtons.innerHTML = '';

  choice.options.forEach((opt, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const tone = opt.tone || (idx === 0 ? 'emerald' : 'amber');
    btn.className = `choice-btn opt-${tone}`;
    btn.textContent = opt.label;
    btn.addEventListener('click', async () => {
      // Hide the question card immediately once answered!
      state.choiceAnswered = true;
      dom.choiceCard.classList.add('hidden');
      dom.choiceCard.classList.remove('needs-answer');

      // Directly CLICK (or focus if it's a login input box) the chosen option on the live website!
      if (opt.targetType && opt.targetType !== 'none' && (opt.targetSelector || opt.targetIndex !== null)) {
        const clickRes = await clickPageElement(opt.targetType, opt.targetIndex, {
          selector: opt.targetSelector || '',
          expectedText: opt.targetText || opt.label
        });
        if (clickRes) {
          showToast(
            `${clickRes.action === 'focused' ? 'Focused' : 'Clicked'}: ${clickRes.clickedText || opt.label}`,
            tone
          );
        }
      }

      // Mark the Login / Sign-Up step(s) COMPLETED (✓) and advance to the NEXT pending step!
      if (state.guide && Array.isArray(state.guide.steps) && state.guide.steps.length > 0) {
        const lowerLabel = (opt.label || '').toLowerCase();
        const isLoginChoice = /yes|login|log in|sign in|existing|resume/.test(lowerLabel);
        const isSignUpChoice = /no|sign up|sign-up|register|new|fresh|create/.test(lowerLabel);

        const matchIdx = state.guide.steps.findIndex((s) => {
          if (opt.targetSelector && s.targetSelector === opt.targetSelector) return true;
          const hay = `${s.title} ${s.instruction} ${s.targetText || ''}`.toLowerCase();
          if (isLoginChoice && /\b(login|log in|sign in|existing|sign[\s-]?up|open sign[\s-]?up)\b/.test(hay)) return true;
          if (isSignUpChoice && /\b(sign[\s-]?up|register|new user|create account|new application|open sign[\s-]?up)\b/.test(hay)) return true;
          return false;
        });

        if (matchIdx >= 0) {
          // Mark that step (and any earlier branch step) done immediately
          for (let i = 0; i <= matchIdx; i++) {
            state.completedSteps.add(i);
          }
          const nextIdx = Math.min(state.guide.steps.length - 1, matchIdx + 1);
          state.activeStepIdx = nextIdx;
          renderWalkthrough();
          if (nextIdx !== matchIdx) {
            await goToStep(nextIdx, { spotlight: true });
          }
        } else if (state.guide.steps.length > 0) {
          // If step 0 is the auth step, mark it complete and move on
          state.completedSteps.add(0);
          const nextIdx = state.guide.steps.length > 1 ? 1 : 0;
          state.activeStepIdx = nextIdx;
          renderWalkthrough();
        }
      }

      if (!opt.targetType || opt.targetType === 'none' || (!opt.targetSelector && opt.targetIndex === null)) {
        showToast(`Selected: ${opt.label}`, tone);
      }
    });
    dom.choiceButtons.appendChild(btn);
  });
}

function setCompactGuideMode(active, { forceExpanded = false } = {}) {
  if (!dom.appShell || !dom.compactGuideBar) return;
  dom.appShell.classList.toggle('has-guide', Boolean(active));
  if (!active || !forceExpanded) {
    dom.appShell.classList.remove('force-expanded');
  } else {
    dom.appShell.classList.add('force-expanded');
  }
  dom.compactGuideBar.classList.toggle('hidden', !active);
  if (active) {
    const q = (state.activeGoal?.prompt || dom.promptInput.value || 'Step-by-step guide').trim();
    if (dom.compactQuestionText) dom.compactQuestionText.textContent = q;
    if (dom.compactLangBadge) {
      dom.compactLangBadge.textContent = state.guide?.responseLanguage || getTargetLanguage().name || 'English';
    }
    if (dom.toggleExpandBtn) {
      dom.toggleExpandBtn.title = dom.appShell.classList.contains('force-expanded')
        ? 'Hide extra controls'
        : 'Show controls, tabs & settings';
    }
  }
}

function renderWalkthrough() {
  if (!state.guide || !Array.isArray(state.guide.steps) || state.guide.steps.length === 0) {
    dom.walkthroughCard.classList.add('hidden');
    setCompactGuideMode(false);
    return;
  }

  setCompactGuideMode(true, {
    forceExpanded: dom.appShell?.classList.contains('force-expanded') || false
  });

  const steps = state.guide.steps;
  const total = steps.length;
  const current = Math.max(0, Math.min(total - 1, state.activeStepIdx));

  dom.walkthroughCard.classList.remove('hidden');
  dom.stepProgressText.textContent = `Step ${current + 1} of ${total}`;
  dom.responseLangChip.textContent = state.guide.responseLanguage || 'English';
  dom.walkthroughSummary.textContent = state.guide.summary || '';
  dom.walkthroughProgressFill.style.width = `${Math.round(((current + 1) / total) * 100)}%`;

  dom.stepsList.innerHTML = '';

  steps.forEach((step, idx) => {
    const isActive = idx === current;
    const isDone = state.completedSteps.has(idx) && !isActive;

    const card = document.createElement('div');
    card.className =
      'step-card' + (isActive ? ' is-active' : '') + (isDone ? ' is-done' : '');

    const num = document.createElement('span');
    num.className = 'step-num';
    num.textContent = isDone ? '✓' : String(step.stepNumber);

    const body = document.createElement('div');
    body.className = 'step-body';

    const title = document.createElement('p');
    title.className = 'step-title';
    title.textContent = step.title;

    const desc = document.createElement('p');
    desc.className = 'step-desc';
    desc.textContent = step.instruction;

    body.append(title, desc);

    const tags = document.createElement('div');
    tags.className = 'step-footer-tags';

    const hintChip = document.createElement('span');
    hintChip.className = `chip ${step.tone === 'emerald' ? 'chip-emerald' : 'chip-amber'}`;
    hintChip.textContent = step.targetType === 'none' ? 'Info' : step.actionHint;
    tags.appendChild(hintChip);

    if (step.targetType !== 'none' && (step.targetIndex !== null || step.targetSelector)) {
      const spotChip = document.createElement('span');
      spotChip.className = 'chip chip-neutral';
      spotChip.textContent = isActive ? '● Highlighted' : 'Click to highlight';
      tags.appendChild(spotChip);
    }

    body.appendChild(tags);

    const isUtilityStep = Boolean(
      step.isUtility ||
      (step.targetType === 'action' &&
        !/\b(save\s*(&|and)\s*(next|continue|proceed|submit))\b/i.test(step.targetText || '') &&
        /\b(save\s*(as\s*)?draft|save\s*progress|save\s*form|print(\s*(form|page|application|receipt))?|download\s*draft|export\s*pdf|^save$)\b/i.test(
          step.targetText || step.title || ''
        ))
    );

    // Put controls INSIDE the active running step card!
    if (isActive && isUtilityStep) {
      const utilBox = document.createElement('div');
      utilBox.className = 'choice-card-inline needs-answer';
      utilBox.style.marginTop = '7px';
      utilBox.addEventListener('click', (e) => e.stopPropagation());

      const labelName = step.targetText || step.title || 'Save';
      const alreadyTriggered = state.utilityDoneSteps.has(current);

      const qText = document.createElement('div');
      qText.className = 'choice-question';
      qText.textContent = alreadyTriggered
        ? `Done with "${labelName}". Continue filling the form?`
        : `Do you want to "${labelName}" now?`;

      const btns = document.createElement('div');
      btns.className = 'choice-buttons';

      if (alreadyTriggered) {
        const contBtn = document.createElement('button');
        contBtn.type = 'button';
        contBtn.className = 'choice-btn opt-emerald';
        contBtn.textContent = 'Yes, Continue →';
        contBtn.addEventListener('click', async () => {
          state.utilityDoneSteps.delete(current);
          state.completedSteps.add(current);
          if (current < total - 1) {
            await goToStep(current + 1, { spotlight: true });
          } else {
            renderWalkthrough();
          }
        });
        btns.appendChild(contBtn);
      } else {
        const yesBtn = document.createElement('button');
        yesBtn.type = 'button';
        yesBtn.className = 'choice-btn opt-emerald';
        yesBtn.textContent = `Yes, ${labelName}`;
        yesBtn.addEventListener('click', async () => {
          const clickRes = await clickPageElement(step.targetType, step.targetIndex, {
            selector: step.targetSelector || '',
            expectedText: labelName
          });
          if (clickRes) {
            state.utilityDoneSteps.add(current);
            renderWalkthrough();
            showToast(`Clicked: ${labelName}`, 'emerald');
          }
        });

        const noBtn = document.createElement('button');
        noBtn.type = 'button';
        noBtn.className = 'choice-btn opt-amber';
        noBtn.textContent = 'No, Continue Form';
        noBtn.addEventListener('click', async () => {
          state.completedSteps.add(current);
          await clearPageHighlight();
          if (current < total - 1) {
            await goToStep(current + 1, { spotlight: true });
          } else {
            renderWalkthrough();
          }
          showToast('Skipped — continuing form', 'default');
        });

        btns.append(yesBtn, noBtn);
      }

      utilBox.append(qText, btns);
      body.appendChild(utilBox);
    } else if (isActive) {
      const controls = document.createElement('div');
      controls.className = 'inline-step-controls';

      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'btn btn-ghost btn-sm';
      prevBtn.textContent = '← Prev';
      prevBtn.disabled = current === 0;
      prevBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        goToStep(current - 1);
      });

      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'btn btn-primary btn-sm';
      nextBtn.textContent = current === total - 1 ? 'Finish ✓' : 'Next →';
      nextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (current >= total - 1) {
          state.completedSteps.add(current);
          clearPageHighlight();
          renderWalkthrough();
          showToast('All steps completed! Review before submitting.', 'emerald');
        } else {
          goToStep(current + 1);
        }
      });

      controls.append(prevBtn, nextBtn);
      body.appendChild(controls);
    }

    card.append(num, body);
    card.addEventListener('click', () => goToStep(idx, { spotlight: true }));

    dom.stepsList.appendChild(card);
    if (isActive && state.choiceAnswered) {
      requestAnimationFrame(() => {
        card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  });
}

// ---------------------------------------------------------------------------
// Ask Groq AI
// ---------------------------------------------------------------------------
async function askGroqForGuide(overridePrompt, { isAutoContinue = false } = {}) {
  const promptText = (overridePrompt !== undefined ? overridePrompt : dom.promptInput.value).trim();
  if (overridePrompt !== undefined && !isAutoContinue) {
    dom.promptInput.value = overridePrompt;
  }

  if (!promptText) {
    showToast('Tell WayDoc what you want to do first', 'amber');
    dom.promptInput.focus();
    return;
  }

  if (state.restricted) {
    showToast('Open a website tab first (not a chrome:// page)', 'amber');
    return;
  }

  if (state.isAskingAi) return;
  state.isAskingAi = true;

  dom.askAiBtn.disabled = true;
  dom.askAiBtn.classList.add('loading');
  dom.askAiBtnLabel.textContent = isAutoContinue ? 'Next page…' : 'Analyzing…';
  if (!isAutoContinue) showBanner('');

  // Refresh live DOM snapshot before asking Groq so already-filled fields are always skipped!
  if (!state.snapshot || !isAutoContinue) {
    const ok = await scanActivePage({ silent: true });
    if (!ok) {
      state.isAskingAi = false;
      dom.askAiBtn.disabled = false;
      dom.askAiBtn.classList.remove('loading');
      dom.askAiBtnLabel.textContent = 'Guide Me Step by Step';
      return;
    }
  }

  // Collapse extra top chrome as soon as a new guide is generated
  dom.appShell?.classList.remove('force-expanded');

  // Remember this goal so clicking Register/Next auto-continues on the next page!
  if (!isAutoContinue) {
    state.activeGoal = {
      prompt: promptText,
      rootDomain: getRootDomain(state.snapshot.url),
      startedAt: Date.now()
    };
    updateActiveGoalUI();
  }

  const targetLang = getTargetLanguage();
  const sig = computeSnapshotSignature(state.snapshot);
  const filledSig = (state.snapshot.fields || []).map((f) => (f.filled ? '1' : '0')).join('');

  // Instant 0-token cache hit for repeat questions/revisited pages with identical filled state
  const cacheKey = `${sig}|${filledSig}|${promptText.toLowerCase()}|${targetLang.code}`;
  if (state.guideCache.has(cacheKey)) {
    state.isAskingAi = false;
    state.lastGuidedSignature = sig;
    state.guide = state.guideCache.get(cacheKey);
    state.activeStepIdx = 0;
    state.completedSteps.clear();
    state.choiceAnswered = false;
    dom.askAiBtn.disabled = false;
    dom.askAiBtn.classList.remove('loading');
    dom.askAiBtnLabel.textContent = 'Guide Me Step by Step';
    renderLanguageSwitchCard();
    renderChoiceCard();
    renderWalkthrough();
    const pendingChoice = getActiveChoice();
    if (pendingChoice) {
      await clearPageHighlight();
      dom.walkthroughCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      showToast(`Quick choice: ${pendingChoice.question}`, 'amber');
    } else if (state.guide.steps.length > 0) {
      await goToStep(0, { spotlight: true });
      dom.walkthroughCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      showToast(isAutoContinue ? 'Next steps loaded (0 tok)' : 'Loaded from cache (0 tok)', 'emerald');
    }
    return;
  }

  dom.askAiBtnLabel.textContent = isAutoContinue
    ? `Next step (${targetLang.name})…`
    : `Thinking (${targetLang.name})…`;

  state.lastAutoGuideAt = Date.now();
  const res = await sendMessage({
    type: 'ASK_GROQ_GUIDE',
    payload: {
      userPrompt: promptText,
      pageSnapshot: state.snapshot,
      responseLanguage: targetLang
    }
  });

  state.isAskingAi = false;
  dom.askAiBtn.disabled = false;
  dom.askAiBtn.classList.remove('loading');
  dom.askAiBtnLabel.textContent = 'Guide Me Step by Step';

  if (!res.ok || !res.guide) {
    showBanner(res.error || 'Could not get guidance from Groq AI.');
    if (res.missingKey) {
      openSettingsModal();
    }
    return;
  }

  state.lastGuidedSignature = sig;
  state.guide = res.guide;
  state.guideCache.set(cacheKey, res.guide);
  state.activeStepIdx = 0;
  state.completedSteps.clear();
  state.utilityDoneSteps.clear();
  state.choiceAnswered = false;

  renderLanguageSwitchCard();
  renderChoiceCard();
  renderWalkthrough();
  await refreshAiStatus();

  const totalTok = Number(res.usage?.total_tokens || 0);
  const tokLabel = totalTok > 0 ? ` · ${totalTok} tok` : '';
  const pendingChoice = getActiveChoice();

  if (pendingChoice) {
    // Pause before highlighting Sign-Up — ask user first right inside the visible walkthrough card!
    await clearPageHighlight();
    dom.walkthroughCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    showToast(`Quick choice: ${pendingChoice.question}`, 'amber');
  } else if (state.guide.steps.length > 0) {
    await goToStep(0, { spotlight: true });
    dom.walkthroughCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    showToast(
      isAutoContinue
        ? `Updated: ${state.guide.steps.length} next steps${tokLabel}`
        : `${state.guide.steps.length} steps in ${state.guide.responseLanguage}${tokLabel}`,
      'emerald'
    );
  } else {
    showToast(`Guide received${tokLabel}`, 'emerald');
  }
}

// ---------------------------------------------------------------------------
// Scan Active Page
// ---------------------------------------------------------------------------
async function scanActivePage({ silent = false } = {}) {
  dom.scanBtn.disabled = true;
  dom.scanBtn.classList.add('loading');
  dom.scanBtnLabel.textContent = '…';
  if (!silent) showBanner('');
  closeFillPreview();

  const res = await sendMessage({ type: 'SCAN_PAGE' });

  dom.scanBtn.disabled = false;
  dom.scanBtn.classList.remove('loading');
  dom.scanBtnLabel.textContent = 'Scan';

  if (!res.ok || !res.snapshot) {
    if (!silent) {
      showBanner(
        res.error || 'Unable to read this page. Refresh the tab and try again.'
      );
    }
    return false;
  }

  state.snapshot = res.snapshot;
  state.knownControlKeys = recordKnownControls(res.snapshot);
  state.activeUrl = res.snapshot.url;
  state.activeHighlight = null;
  state.manualOverrides.clear();
  state.lastFilledSet.clear();
  dom.clearHighlightBtn.classList.add('hidden');

  dom.siteTitle.textContent = res.snapshot.title || 'Untitled page';
  dom.siteUrl.textContent = formatDisplayUrl(res.snapshot.url);
  updateDetectedLanguageUI();

  dom.statHeadings.textContent = String(res.snapshot.stats.headings);
  dom.statActions.textContent = String(res.snapshot.stats.actions);
  dom.statFields.textContent = String(res.snapshot.stats.fields);
  dom.scanStats.classList.remove('hidden');

  computeFieldMappings();
  renderLanguageSwitchCard();
  renderChoiceCard();
  renderActions();
  renderHeadings();
  renderFields();

  if (!silent) {
    showToast(
      `Scanned: ${res.snapshot.stats.actions} actions · ${res.snapshot.stats.fields} fields`,
      'emerald'
    );
  }
  return true;
}

// ---------------------------------------------------------------------------
// Render Actions & Headings
// ---------------------------------------------------------------------------
function getFilteredActions() {
  if (!state.snapshot || !Array.isArray(state.snapshot.actions)) return [];
  const filter = state.activeActionFilter;
  if (filter === 'all') return state.snapshot.actions;
  if (filter === 'key') {
    return state.snapshot.actions.filter((a) =>
      ['Apply', 'Proceed', 'Upload', 'Track', 'Language'].includes(a.category)
    );
  }
  return state.snapshot.actions.filter((a) => a.category === filter);
}

function categoryChipClass(category) {
  if (['Apply', 'Proceed', 'Track', 'Language'].includes(category)) return 'chip-amber';
  if (category === 'Upload') return 'chip-emerald';
  return 'chip-neutral';
}

function renderActions() {
  if (!state.snapshot) return;

  const totalActions = state.snapshot.actions.length;
  dom.guideBadge.textContent = String(totalActions);
  dom.guideBadge.classList.toggle('hidden', totalActions === 0);
  dom.actionFilterRow.classList.toggle('hidden', totalActions === 0);

  const filtered = getFilteredActions();
  dom.actionCountHint.textContent = String(totalActions);
  dom.actionsList.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state compact-empty';
    const title = document.createElement('p');
    title.className = 'empty-title';
    title.textContent = 'No actions match this filter';
    empty.appendChild(title);
    dom.actionsList.appendChild(empty);
    return;
  }

  for (const action of filtered) {
    const isHighlighted =
      state.activeHighlight &&
      state.activeHighlight.targetType === 'action' &&
      state.activeHighlight.targetIndex === action.index;

    const card = document.createElement('div');
    card.className = 'action-card' + (isHighlighted ? ' is-highlighted' : '');

    const top = document.createElement('div');
    top.className = 'card-top';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'card-title-wrap';
    const title = document.createElement('p');
    title.className = 'card-title';
    title.textContent = action.text;
    titleWrap.appendChild(title);

    if (action.href) {
      const sub = document.createElement('p');
      sub.className = 'card-sub';
      sub.textContent = action.href;
      titleWrap.appendChild(sub);
    }

    const catChip = document.createElement('span');
    catChip.className = `chip ${categoryChipClass(action.category)}`;
    catChip.textContent = action.category;

    top.append(titleWrap, catChip);

    const footer = document.createElement('div');
    footer.className = 'card-footer-row';

    const badges = document.createElement('div');
    badges.className = 'card-badges';
    const tagChip = document.createElement('span');
    tagChip.className = 'chip chip-neutral';
    tagChip.textContent = action.tag === 'a' ? 'Link' : 'Button';
    badges.appendChild(tagChip);

    if (action.isSubmit) {
      const subChip = document.createElement('span');
      subChip.className = 'chip chip-amber';
      subChip.textContent = 'Submits';
      badges.appendChild(subChip);
    }

    const highlightBtn = document.createElement('button');
    highlightBtn.type = 'button';
    highlightBtn.className = 'highlight-btn' + (isHighlighted ? ' active' : '');
    highlightBtn.textContent = isHighlighted ? '● Highlighted' : 'Highlight on Page';
    highlightBtn.addEventListener('click', () => {
      spotlightElement('action', action.index, {
        selector: action.selector || '',
        expectedText: action.text || '',
        tone: action.category === 'Upload' ? 'emerald' : 'amber',
        label: action.isSubmit
          ? 'Review before submitting'
          : action.category === 'Language'
            ? 'Change website language'
            : action.category === 'Upload'
              ? 'Upload document here'
              : 'Click here next',
        dimBackdrop: true
      }).then(() => renderActions());
    });

    footer.append(badges, highlightBtn);
    card.append(top, footer);
    dom.actionsList.appendChild(card);
  }
}

function renderHeadings() {
  if (!state.snapshot || state.snapshot.headings.length === 0) {
    dom.headingsBox.classList.add('hidden');
    return;
  }

  dom.headingsBox.classList.remove('hidden');
  dom.headingsCountPill.textContent = String(state.snapshot.headings.length);
  dom.headingsList.innerHTML = '';

  for (const h of state.snapshot.headings) {
    const li = document.createElement('li');
    li.className = `heading-item lvl-${h.level}`;
    const tag = document.createElement('span');
    tag.className = 'heading-tag';
    tag.textContent = h.level;
    const text = document.createElement('span');
    text.textContent = h.text;
    li.append(tag, text);
    dom.headingsList.appendChild(li);
  }
}

// ---------------------------------------------------------------------------
// Render Form Helper Tab
// ---------------------------------------------------------------------------
function getFieldStats() {
  const fields = state.snapshot?.fields || [];
  let filledCount = 0;
  let readyCount = 0;
  let attentionCount = 0;

  for (const field of fields) {
    if (field.filled) {
      filledCount += 1;
      continue;
    }
    const mappedKey = state.fieldMappings.get(field.index) || '';
    const profileVal = getEffectiveFieldValue(mappedKey);
    const canFill =
      !field.isFile &&
      !field.isSensitive &&
      !field.isCaptcha &&
      field.type !== 'captcha' &&
      !field.isLanguage &&
      !field.isSearch &&
      !field.readOnly &&
      field.type !== 'checkbox' &&
      Boolean(mappedKey && profileVal);

    if (canFill) readyCount += 1;
    else attentionCount += 1;
  }

  return { total: fields.length, filledCount, readyCount, attentionCount };
}

function formatCountBadgeText({ total, filledCount, readyCount, attentionCount }) {
  if (total === 0) {
    return { text: 'No visible form fields on this page', cls: 'badge-neutral' };
  }
  if (state.lastFilledSet.size > 0 || (filledCount > 0 && readyCount === 0)) {
    const parts = [`${filledCount} field${filledCount === 1 ? '' : 's'} filled`];
    if (attentionCount > 0) parts.push(`${attentionCount} need${attentionCount === 1 ? 's' : ''} your attention`);
    if (readyCount > 0) parts.push(`${readyCount} ready`);
    return { text: parts.join(' · '), cls: attentionCount > 0 ? 'badge-mixed' : 'badge-emerald' };
  }
  const parts = [readyCount > 0 ? `${readyCount} ready to auto-fill` : '0 profile matches yet'];
  if (attentionCount > 0) parts.push(`${attentionCount} need${attentionCount === 1 ? 's' : ''} your attention`);
  return {
    text: parts.join(' · '),
    cls: readyCount > 0 ? (attentionCount > 0 ? 'badge-mixed' : 'badge-emerald') : 'badge-amber'
  };
}

function renderFields() {
  if (!state.snapshot) return;

  const fields = state.snapshot.fields;
  const stats = getFieldStats();

  dom.formsBadge.textContent = String(stats.total);
  dom.formsBadge.classList.toggle('hidden', stats.total === 0);

  dom.formSummaryBar.classList.remove('hidden');
  const badgeInfo = formatCountBadgeText(stats);
  dom.formCountBadge.textContent = badgeInfo.text;
  dom.formCountBadge.className = `count-badge ${badgeInfo.cls}`;
  dom.previewFillBtn.disabled = stats.readyCount === 0;
  dom.fieldCountHint.textContent = `${stats.total} detected`;

  dom.fieldsList.innerHTML = '';

  if (fields.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const title = document.createElement('p');
    title.className = 'empty-title';
    title.textContent = 'No visible form fields here';
    const desc = document.createElement('p');
    desc.className = 'empty-desc';
    desc.textContent = 'Navigate to an application form page and click Scan.';
    empty.append(title, desc);
    dom.fieldsList.appendChild(empty);
    return;
  }

  for (const field of fields) {
    const mappedKey = state.fieldMappings.get(field.index) || '';
    const profileVal = getEffectiveFieldValue(mappedKey);
    const isManualOnly =
      field.isFile ||
      field.isSensitive ||
      field.isCaptcha ||
      field.type === 'captcha' ||
      field.isLanguage ||
      field.isSearch ||
      field.readOnly ||
      field.type === 'checkbox';
    const canAutoFill = !isManualOnly && Boolean(mappedKey && profileVal);
    const isHighlighted =
      state.activeHighlight &&
      state.activeHighlight.targetType === 'field' &&
      state.activeHighlight.targetIndex === field.index;

    let statusClass = 'status-attention';
    let statusText = 'Needs attention';
    let statusChipClass = 'chip-amber';

    if (field.isLanguage) {
      statusText = 'Language menu';
    } else if (field.isSearch) {
      statusText = 'Site search';
    } else if (field.filled) {
      statusClass = 'status-filled';
      statusText = state.lastFilledSet.has(field.index) ? 'Auto-filled' : 'Filled';
      statusChipClass = 'chip-emerald';
    } else if (field.isFile) {
      statusText = 'Upload file';
    } else if (field.isSensitive) {
      statusText = 'Manual entry';
    } else if (canAutoFill) {
      statusClass = 'status-ready';
      statusText = 'Ready';
      statusChipClass = 'chip-emerald';
    } else if (mappedKey && !profileVal) {
      statusText = 'Missing in profile';
    }

    const card = document.createElement('div');
    card.className = `field-card ${statusClass}` + (isHighlighted ? ' is-highlighted' : '');

    const top = document.createElement('div');
    top.className = 'card-top';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'card-title-wrap';
    const title = document.createElement('p');
    title.className = 'card-title';
    title.textContent = field.label || 'Untitled field';
    if (field.required) {
      const star = document.createElement('span');
      star.className = 'req-star';
      star.textContent = '*';
      title.appendChild(star);
    }
    titleWrap.appendChild(title);

    const sub = document.createElement('p');
    sub.className = 'card-sub';
    const metaParts = [field.type === 'select-one' ? 'dropdown' : field.type];
    if (field.name) metaParts.push(field.name);
    else if (field.placeholder) metaParts.push(field.placeholder);
    sub.textContent = metaParts.join(' · ');
    titleWrap.appendChild(sub);

    const statusChip = document.createElement('span');
    statusChip.className = `chip ${statusChipClass}`;
    statusChip.textContent = statusText;
    top.append(titleWrap, statusChip);
    card.appendChild(top);

    if (field.filled && field.value) {
      const valPreview = document.createElement('div');
      valPreview.className = 'field-value-preview';
      valPreview.textContent = field.value;
      card.appendChild(valPreview);
    }

    const mapRow = document.createElement('div');
    mapRow.className = 'field-map-row';

    if (!isManualOnly) {
      const select = document.createElement('select');
      select.className = 'field-map-select';
      select.setAttribute('aria-label', `Map ${field.label} to profile field`);

      const skipOpt = document.createElement('option');
      skipOpt.value = '';
      skipOpt.textContent = '— Skip / Manual entry —';
      select.appendChild(skipOpt);

      for (const pf of MAPPABLE_PROFILE_FIELDS) {
        const opt = document.createElement('option');
        opt.value = pf.key;
        opt.textContent = getEffectiveFieldValue(pf.key)
          ? `→ ${pf.label}`
          : `→ ${pf.label} (empty)`;
        select.appendChild(opt);
      }

      select.value = mappedKey;
      select.addEventListener('change', () => {
        state.manualOverrides.set(field.index, select.value);
        state.fieldMappings.set(field.index, select.value);
        renderFields();
      });
      mapRow.appendChild(select);
    } else {
      const hint = document.createElement('span');
      hint.className = 'card-sub';
      hint.style.flex = '1';
      hint.textContent = field.isLanguage
        ? 'Website language switcher'
        : field.isSearch
          ? 'Ignored by AI guide & auto-fill'
          : field.isFile
          ? 'Select document directly on portal'
          : field.isSensitive
            ? 'Skipped for your security'
            : field.readOnly
              ? 'Read-only field'
              : 'Review checkbox manually';
      mapRow.appendChild(hint);
    }

    const locateBtn = document.createElement('button');
    locateBtn.type = 'button';
    locateBtn.className = 'locate-btn';
    locateBtn.textContent = isHighlighted ? '● Shown' : 'Locate';
    locateBtn.addEventListener('click', () => {
      spotlightElement('field', field.index, {
        selector: field.selector || '',
        expectedText: field.label || '',
        tone: field.filled ? 'emerald' : 'amber',
        label: field.isLanguage
          ? 'Change language here'
          : field.filled
            ? 'Filled field'
            : 'Fill this field'
      }).then(() => renderFields());
    });

    mapRow.appendChild(locateBtn);
    card.appendChild(mapRow);
    dom.fieldsList.appendChild(card);
  }
}

// ---------------------------------------------------------------------------
// Preview & Safe Auto-Fill Flow
// ---------------------------------------------------------------------------
function getAutoFillCandidates() {
  if (!state.snapshot) return [];
  const candidates = [];

  for (const field of state.snapshot.fields) {
    if (
      field.isFile ||
      field.isSensitive ||
      field.isCaptcha ||
      field.type === 'captcha' ||
      field.isLanguage ||
      field.isSearch ||
      field.readOnly ||
      field.type === 'checkbox'
    ) {
      continue;
    }
    const mappedKey = state.fieldMappings.get(field.index) || '';
    const value = getEffectiveFieldValue(mappedKey);
    if (!mappedKey || !value) continue;
    if (!field.filled) {
      candidates.push({
        field,
        fieldKey: mappedKey,
        profileLabel: PROFILE_FIELD_MAP[mappedKey] || mappedKey,
        value
      });
    }
  }
  return candidates;
}

function updateSelectedFillCount() {
  const checked = dom.previewItems.querySelectorAll('input[type="checkbox"]:checked').length;
  dom.selectedFillCount.textContent = String(checked);
  dom.confirmFillBtn.disabled = checked === 0;
}

function openFillPreview() {
  const candidates = getAutoFillCandidates();
  if (candidates.length === 0) {
    showToast('No empty matched fields found. Check My Profile first.', 'amber');
    return;
  }

  dom.previewItems.innerHTML = '';
  dom.previewSubtitle.textContent = `${candidates.length} empty field${candidates.length === 1 ? '' : 's'} matched to your local profile. Uncheck any to skip.`;

  for (const cand of candidates) {
    const row = document.createElement('label');
    row.className = 'preview-row';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = true;
    checkbox.dataset.fieldIndex = String(cand.field.index);
    checkbox.dataset.fieldKey = cand.fieldKey;
    checkbox.dataset.fieldValue = cand.value;
    checkbox.addEventListener('change', updateSelectedFillCount);

    const textWrap = document.createElement('div');
    textWrap.className = 'preview-row-text';
    const lbl = document.createElement('div');
    lbl.className = 'preview-row-label';
    lbl.textContent = `${cand.field.label} (${cand.profileLabel})`;
    const val = document.createElement('div');
    val.className = 'preview-row-val';
    val.textContent = cand.value;

    textWrap.append(lbl, val);
    row.append(checkbox, textWrap);
    dom.previewItems.appendChild(row);
  }

  updateSelectedFillCount();
  dom.fillPreviewCard.classList.remove('hidden');
  dom.fillPreviewCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function closeFillPreview() {
  dom.fillPreviewCard.classList.add('hidden');
}

async function executeAutoFill() {
  const checkedBoxes = Array.from(
    dom.previewItems.querySelectorAll('input[type="checkbox"]:checked')
  );
  if (checkedBoxes.length === 0) return;

  const assignments = checkedBoxes.map((cb) => ({
    index: Number(cb.dataset.fieldIndex),
    fieldKey: cb.dataset.fieldKey,
    value: cb.dataset.fieldValue
  }));

  dom.confirmFillBtn.disabled = true;
  const res = await sendMessage({
    type: 'AUTO_FILL_FIELDS',
    payload: { assignments }
  });

  closeFillPreview();

  if (!res.ok) {
    showToast(res.error || 'Auto-fill failed on this page.', 'amber');
    return;
  }

  const filledSet = new Set(res.filledIndices || []);
  state.lastFilledSet = new Set([...state.lastFilledSet, ...filledSet]);

  for (const field of state.snapshot.fields) {
    if (filledSet.has(field.index)) {
      const assigned = assignments.find((a) => a.index === field.index);
      field.filled = true;
      field.value = assigned ? assigned.value : field.value;
    }
  }

  renderFields();

  const filledCount = filledSet.size;
  const skippedCount = (res.skippedIndices || []).length;
  if (filledCount > 0) {
    const suffix = skippedCount > 0 ? ` · ${skippedCount} skipped` : '';
    showToast(`Filled ${filledCount} field${filledCount === 1 ? '' : 's'} safely${suffix}`, 'emerald');
  } else {
    showToast('No fields could be filled — check options or scan again.', 'amber');
  }
}

// ---------------------------------------------------------------------------
// Events & Initialization
// ---------------------------------------------------------------------------
function bindEvents() {
  dom.tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  dom.scanBtn.addEventListener('click', () => scanActivePage({ silent: false }));
  dom.clearHighlightBtn.addEventListener('click', clearPageHighlight);

  dom.askAiBtn.addEventListener('click', () => askGroqForGuide());
  dom.promptInput.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      askGroqForGuide();
    }
  });

  dom.promptChips.forEach((chip) => {
    chip.addEventListener('click', () => askGroqForGuide(chip.dataset.prompt));
  });

  dom.responseLangSelect.addEventListener('change', () => {
    state.langPref = dom.responseLangSelect.value;
    chrome.storage.local.set({ [LANG_PREF_KEY]: state.langPref });
    const target = getTargetLanguage();
    showToast(`Instructions set to ${target.name}`, 'emerald');
  });

  dom.desktopFitToggle.addEventListener('click', toggleDesktopFit);
  dom.autoGuideToggle.addEventListener('click', toggleAutoGuide);
  dom.stopGoalBtn.addEventListener('click', stopActiveGoal);
  dom.zoomOutBtn.addEventListener('click', () => adjustManualZoom(-0.05));
  dom.zoomInBtn.addEventListener('click', () => adjustManualZoom(0.05));

  const clearGuideAction = () => {
    state.guide = null;
    state.completedSteps.clear();
    state.utilityDoneSteps.clear();
    state.choiceAnswered = false;
    stopActiveGoal();
    dom.choiceCard.classList.add('hidden');
    dom.walkthroughCard.classList.add('hidden');
    setCompactGuideMode(false);
    clearPageHighlight();
    renderLanguageSwitchCard();
  };

  dom.clearGuideBtn.addEventListener('click', clearGuideAction);
  if (dom.compactCloseBtn) dom.compactCloseBtn.addEventListener('click', clearGuideAction);
  if (dom.toggleExpandBtn) {
    dom.toggleExpandBtn.addEventListener('click', () => {
      const next = !dom.appShell?.classList.contains('force-expanded');
      setCompactGuideMode(Boolean(state.guide && state.guide.steps?.length), { forceExpanded: next });
    });
  }
  if (dom.compactQuestionBtn) {
    dom.compactQuestionBtn.addEventListener('click', () => {
      setCompactGuideMode(true, { forceExpanded: true });
      dom.promptInput?.focus();
    });
  }

  dom.filterChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeActionFilter = chip.dataset.filter;
      dom.filterChips.forEach((c) => c.classList.toggle('active', c === chip));
      renderActions();
    });
  });

  dom.previewFillBtn.addEventListener('click', openFillPreview);
  dom.closePreviewBtn.addEventListener('click', closeFillPreview);
  dom.cancelFillBtn.addEventListener('click', closeFillPreview);
  dom.confirmFillBtn.addEventListener('click', executeAutoFill);

  dom.profileForm.addEventListener('submit', saveProfile);
  dom.clearProfileBtn.addEventListener('click', () => dom.clearConfirmBar.classList.toggle('hidden'));
  dom.cancelClearBtn.addEventListener('click', () => dom.clearConfirmBar.classList.add('hidden'));
  dom.confirmClearBtn.addEventListener('click', clearProfile);

  dom.toast.addEventListener('click', () => dom.toast.classList.add('hidden'));

  dom.openSettingsBtn.addEventListener('click', openSettingsModal);
  dom.aiStatusBtn.addEventListener('click', openSettingsModal);
  dom.closeSettingsBtn.addEventListener('click', closeSettingsModal);
  dom.settingsModal.addEventListener('click', (e) => {
    if (e.target === dom.settingsModal) closeSettingsModal();
  });
  dom.aiSettingsForm.addEventListener('submit', saveAiSettings);
  dom.testAiBtn.addEventListener('click', testAiConnection);

  // Sync with messages from background.js & live webpage spotlight buttons
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'ACTIVE_TAB_CHANGED' && message.tab) {
      updateActiveTabMeta(message.tab);
    } else if (message.type === 'PAGE_CONTENT_CHANGED') {
      // Automatically re-scan (0 tokens!) & auto-continue active goal when DOM/SPA changes
      scheduleAutoScanAndContinue({ urlChanged: Boolean(message.urlChanged) });
    } else if (message.type === 'STEP_NAV_FROM_PAGE' && state.guide) {
      if (message.direction === 'next') {
        if (state.activeStepIdx >= state.guide.steps.length - 1) {
          state.completedSteps.add(state.activeStepIdx);
          clearPageHighlight();
          renderWalkthrough();
          showToast('All steps completed!', 'emerald');
        } else {
          goToStep(state.activeStepIdx + 1, { spotlight: true });
        }
      } else if (message.direction === 'prev') {
        goToStep(state.activeStepIdx - 1, { spotlight: true });
      }
    } else if (message.type === 'FIELD_FOCUSED') {
      // When user fills field A and moves focus to field B, mark A completed (✓) & focus B!
      handleFieldFocused(message);
    } else if (message.type === 'CONTROL_INTERACTED') {
      // Auto-advance when a valid dropdown option is chosen or checkbox is ticked/toggled!
      handleControlInteracted(message);
    } else if (message.type === 'HIGHLIGHT_CLICKED') {
      // Only clear the ring on page click — never jump to the next step until the user clicks Next →!
      state.activeHighlight = null;
      dom.clearHighlightBtn.classList.add('hidden');
      if (state.snapshot) {
        renderActions();
        renderFields();
      }
    } else if (message.type === 'SPOTLIGHT_DISMISSED') {
      state.activeHighlight = null;
      dom.clearHighlightBtn.classList.add('hidden');
      if (state.snapshot) {
        renderActions();
        renderFields();
      }
    }
  });
}

async function init() {
  if (dom.shareExtensionBtn) {
    dom.shareExtensionBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(SHARE_TEXT);
        showToast('Share message copied! Thanks for spreading WayDoc Govt.');
      } catch {
        showToast('Tell friends about WayDoc Govt!');
      }
    });
  }

  // Open persistent port so background.js automatically restores tab zoom when the side panel closes
  try {
    chrome.runtime.connect({ name: 'waydoc-sidepanel' });
  } catch {
    // Non-fatal
  }

  bindEvents();
  await Promise.all([loadProfile(), loadAiSettings()]);
  refreshAiStatus();

  const tabRes = await sendMessage({ type: 'GET_ACTIVE_TAB' });
  if (tabRes.ok && tabRes.tab) {
    updateActiveTabMeta(tabRes.tab);
    if (!tabRes.tab.restricted) {
      // First fit the website to desktop width so Login/Register/Language stay visible, then scan
      await applyDesktopFitIfEnabled({ rescanAfter: false });
      await scanActivePage({ silent: true });
    }
  }
}

init();
