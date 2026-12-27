/**
 * WayDoc Govt — Background Service Worker (Manifest V3)
 * - Opens Side Panel on toolbar icon click
 * - Relays DOM scan / highlight / auto-fill messages to content.js
 * - Bridges Groq AI step-by-step guidance via either:
 *     1) Local .env proxy server (http://localhost:8787) — recommended, keeps key in .env
 *     2) Optional direct Groq API key saved locally by the user in chrome.storage.local
 *   NO API keys are ever hardcoded in this extension.
 */

const AI_SETTINGS_KEY = 'waydocGovtAiSettings';
const DEFAULT_PROXY_URL = 'http://localhost:8787';
const DEFAULT_MODEL = 'qwen/qwen3.8-27b';
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

// Track tabs whose zoom we temporarily adjusted for Desktop Fit while the side panel is open
const originalTabZooms = new Map(); // tabId -> { zoom: number }
let activePanelPorts = 0;
const DEPRECATED_MODELS = new Set([
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'meta-llama/llama-4-scout-17b-16e-instruct'
]);

function resolveModel(model) {
  const m = String(model || '').trim();
  if (!m || DEPRECATED_MODELS.has(m)) return DEFAULT_MODEL;
  return m;
}

function enableSidePanelOnActionClick() {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((err) => {
        console.warn('[WayDoc Govt] Failed to set side panel behavior:', err);
      });
  }
}

enableSidePanelOnActionClick();
chrome.runtime.onInstalled.addListener(() => {
  enableSidePanelOnActionClick();
});

// ---------------------------------------------------------------------------
// Restricted URL checks & active tab helpers
// ---------------------------------------------------------------------------
const RESTRICTED_PROTOCOLS = [
  'chrome://',
  'chrome-extension://',
  'edge://',
  'brave://',
  'opera://',
  'about:',
  'devtools://',
  'view-source:',
  'chrome-search://'
];

function isRestrictedUrl(url = '') {
  if (!url) return true;
  if (RESTRICTED_PROTOCOLS.some((prefix) => url.startsWith(prefix))) return true;
  if (
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  ) {
    return true;
  }
  return false;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true
  });
  return tab || null;
}

async function sendToContentScript(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (err) {
    const msg = String(err?.message || err || '');
    const needsInjection =
      msg.includes('Receiving end does not exist') ||
      msg.includes('Could not establish connection');

    if (!needsInjection) throw err;

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js']
    });

    await new Promise((resolve) => setTimeout(resolve, 65));
    return await chrome.tabs.sendMessage(tabId, message);
  }
}

function notifyActiveTabChanged(tab) {
  if (!tab) return;
  chrome.runtime
    .sendMessage({
      type: 'ACTIVE_TAB_CHANGED',
      tab: {
        id: tab.id,
        title: tab.title || 'Untitled page',
        url: tab.url || '',
        restricted: isRestrictedUrl(tab.url || '')
      }
    })
    .catch(() => {
      // Side panel may be closed — ignore safely.
    });
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    notifyActiveTabChanged(tab);
  } catch {
    // Tab might have closed.
  }
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (!tab.active) return;
  if (changeInfo.status === 'complete' || changeInfo.url || changeInfo.title) {
    notifyActiveTabChanged(tab);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  originalTabZooms.delete(tabId);
});

// ---------------------------------------------------------------------------
// Automatic Desktop-Fit Zoom Management (per-tab, restored on close)
// ---------------------------------------------------------------------------
function clampZoom(val) {
  return Math.max(0.5, Math.min(1.5, Math.round(val * 100) / 100));
}

async function restoreTabZoom(tabId) {
  if (!originalTabZooms.has(tabId)) return { ok: true, zoom: 1 };
  const entry = originalTabZooms.get(tabId);
  originalTabZooms.delete(tabId);
  try {
    await chrome.tabs.setZoom(tabId, entry.zoom);
    await chrome.tabs.setZoomSettings(tabId, { scope: 'automatic' }).catch(() => {});
    return { ok: true, zoom: entry.zoom };
  } catch (err) {
    return { ok: false, error: err?.message || 'Unable to restore tab zoom.' };
  }
}

async function restoreAllTabZooms() {
  const tabIds = Array.from(originalTabZooms.keys());
  await Promise.all(tabIds.map((id) => restoreTabZoom(id)));
}

async function applyTabZoom(tabId, desiredZoom) {
  const safeZoom = clampZoom(desiredZoom);
  try {
    if (!originalTabZooms.has(tabId)) {
      const currentZoom = await chrome.tabs.getZoom(tabId);
      originalTabZooms.set(tabId, { zoom: currentZoom || 1 });
    }
    await chrome.tabs.setZoomSettings(tabId, { scope: 'per-tab' }).catch(() => {});
    await chrome.tabs.setZoom(tabId, safeZoom);
    return {
      ok: true,
      zoom: safeZoom,
      originalZoom: originalTabZooms.get(tabId)?.zoom || 1
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Unable to adjust tab zoom.' };
  }
}

async function computeAndApplyDesktopFit(tab, targetDesktopWidth = 1280) {
  if (!tab || typeof tab.id !== 'number' || isRestrictedUrl(tab.url || '')) {
    return { ok: false, restricted: true, error: 'Cannot adjust zoom on this tab.' };
  }
  try {
    const currentZoom = await chrome.tabs.getZoom(tab.id);
    const vpRes = await sendToContentScript(tab.id, { type: 'GET_VIEWPORT_INFO' }).catch(() => null);
    const innerWidth = Number(vpRes?.innerWidth || 0);
    if (!innerWidth) {
      return { ok: true, zoom: currentZoom || 1, changed: false };
    }

    // Approximate actual unzoomed CSS viewport width available next to the sidebar
    const baseWidth = innerWidth * (currentZoom || 1);

    // If the site already has >= targetDesktopWidth room, restore if we previously zoomed it
    if (baseWidth >= targetDesktopWidth - 40) {
      if (originalTabZooms.has(tab.id)) {
        const restored = await restoreTabZoom(tab.id);
        return { ok: true, zoom: restored.zoom || 1, changed: true, fitted: false };
      }
      return { ok: true, zoom: currentZoom || 1, changed: false, fitted: false };
    }

    // Compute clean step zoom (nearest 0.05) so desktop header/login/register stay visible
    const rawFit = baseWidth / targetDesktopWidth;
    const stepped = Math.max(0.65, Math.min(1.0, Math.floor(rawFit * 20) / 20));

    if (Math.abs((currentZoom || 1) - stepped) < 0.03) {
      return {
        ok: true,
        zoom: currentZoom || 1,
        changed: false,
        fitted: stepped < 0.98
      };
    }

    const applied = await applyTabZoom(tab.id, stepped);
    return {
      ...applied,
      changed: Boolean(applied.ok),
      fitted: stepped < 0.98,
      effectiveWidth: Math.round(baseWidth / stepped)
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Desktop fit zoom failed.' };
  }
}

// Keep a live port from sidepanel.js so we automatically restore original zoom when the sidebar closes
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'waydoc-sidepanel') return;
  activePanelPorts += 1;
  port.onDisconnect.addListener(() => {
    activePanelPorts = Math.max(0, activePanelPorts - 1);
    if (activePanelPorts === 0) {
      restoreAllTabZooms();
    }
  });
});

// ---------------------------------------------------------------------------
// AI Settings & Groq Bridge (No hardcoded secrets)
// ---------------------------------------------------------------------------
function getAiSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get([AI_SETTINGS_KEY], (result) => {
      const saved =
        result && typeof result[AI_SETTINGS_KEY] === 'object' && result[AI_SETTINGS_KEY]
          ? result[AI_SETTINGS_KEY]
          : {};
      resolve({
        proxyUrl: (saved.proxyUrl || DEFAULT_PROXY_URL).trim().replace(/\/+$/, ''),
        groqApiKey: (saved.groqApiKey || '').trim(),
        model: resolveModel(saved.model)
      });
    });
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function checkProxyHealth(proxyUrl) {
  try {
    const res = await fetchWithTimeout(`${proxyUrl}/health`, {}, 2200);
    if (!res.ok) return { online: false, hasKey: false };
    const data = await res.json().catch(() => ({}));
    return {
      online: Boolean(data && data.ok),
      hasKey: Boolean(data && data.hasKey),
      model: data?.model || DEFAULT_MODEL
    };
  } catch {
    return { online: false, hasKey: false };
  }
}

function getReasoningEffort(model) {
  const m = String(model || '').toLowerCase();
  if (m.includes('qwen')) return 'none';
  if (m.includes('gpt-oss')) return 'low';
  return undefined;
}

const SEARCH_STEP_REGEX =
  /\b(search\s+for\s+services?|use\s+['"]?search|type\s+.*?\s+in\s+(the\s+)?search|search\s+bar|search\s+box|search\s+field|enter\s+.*?\s+in\s+(the\s+)?search)\b|(ಹುಡುಕಿ\s+ಪೆಟ್ಟಿಗೆ|सर्च\s*बार|सर्च\s*बॉक्स)/i;

function isSearchMetaText(text = '') {
  return /\b(search(\s+for)?(\s+services?)?|search\s+bar|search\s+box|find\s+services?|keyword|filter\s+services?)\b|(ಹುಡುಕಿ|खोजें|தேடு|శోధించండి)/i.test(
    String(text || '')
  );
}

function extractQueryTerms(userPrompt = '') {
  const stop = new Set([
    'how', 'what', 'where', 'when', 'why', 'the', 'for', 'and', 'with', 'this', 'that',
    'here', 'from', 'get', 'can', 'want', 'need', 'find', 'show', 'help', 'guide', 'step',
    'steps', 'page', 'website', 'portal', 'apply', 'please', 'tell', 'make', 'into', 'your',
    'does', 'have', 'about', 'online', 'site', 'link', 'button'
  ]);
  return String(userPrompt || '')
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u0DFF]+/)
    .filter((w) => w.length >= 3 && !stop.has(w));
}

const UTILITY_ACTION_RX =
  /\b(save\s*(as\s*)?draft|save\s*progress|save\s*form|print(\s*(form|page|application|receipt))?|download\s*draft|export\s*pdf|^save$)\b/i;

const PROGRESSION_SAVE_RX =
  /\b(save\s*(&|and)\s*(next|continue|proceed|submit))\b/i;

const NAV_HOME_RX = /^(home|homepage|main\s*page|back\s*to\s*home|go\s*home)$/i;

function isUtilityActionText(text = '') {
  const cleaned = String(text || '').trim();
  if (PROGRESSION_SAVE_RX.test(cleaned)) return false;
  return UTILITY_ACTION_RX.test(cleaned);
}

function isNavHomeAction(a, userPrompt = '') {
  if (/\bhome\b/i.test(String(userPrompt || ''))) return false;
  if (a.isNavHome) return true;
  return NAV_HOME_RX.test(String(a.text || '').trim());
}

const GENERIC_MATCH_WORDS = new Set([
  'select', 'choose', 'enter', 'click', 'type', 'fill', 'press', 'button', 'link',
  'field', 'form', 'input', 'dropdown', 'menu', 'box', 'option', 'please', 'here',
  'the', 'your', 'with', 'from', 'into', 'this', 'that', 'for', 'and', 'new', 'check',
  'tick', 'tap', 'open', 'view', 'page', 'portal', 'section', 'step', 'info', 'details'
]);

function cleanUserFacingText(raw, fallback = '') {
  let text = String(raw ?? '').trim();
  text = text
    .replace(/\b2-4 word badge\b/gi, '')
    .replace(/\(\s*[AF]:\s*\d+\s*\)/gi, '')
    .replace(/\b[afAF]:\d+\b/g, '')
    .replace(/\([APTUIL]\)(?=[\s"'.,!?:;]|$)/g, '')
    .replace(/\*?=(?:select|filled|lang|file|manual|checkbox)\b/gi, '')
    .replace(/\[\s*(?:filled|lang|file|manual|checkbox|dropdown|select|submit)\s*\]/gi, '')
    .replace(/\(\s*(?:dropdown|checkbox|select|filled|manual|file|lang|submit)\s*\)/gi, '')
    .replace(/\(\s*\*\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, '')
    .trim();
  return text || fallback;
}

function normLabel(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u0DFF\s/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findMatchingItemInSnapshot(candidateText, actions, fields, preferredType) {
  const target = normLabel(candidateText);
  if (!target || target.length < 2) return null;

  const searchList = (items, type, prop) => {
    let partial = null;
    for (const item of items) {
      const txt = normLabel(item[prop]);
      if (!txt) continue;
      if (txt === target) return { targetType: type, item };
      if (
        !partial &&
        Math.min(txt.length, target.length) >= 4 &&
        (txt.includes(target) || target.includes(txt))
      ) {
        partial = { targetType: type, item };
      }
    }
    return partial;
  };

  if (preferredType === 'field') {
    return searchList(fields, 'field', 'label') || searchList(actions, 'action', 'text');
  }
  return searchList(actions, 'action', 'text') || searchList(fields, 'field', 'label');
}

function findBestTextMatchInSnapshot(haystack, actions, fields, preferredType) {
  const hay = normLabel(haystack);
  if (!hay || hay.length < 2) return null;

  let best = null;
  const checkList = (items, type, prop) => {
    for (const item of items) {
      const label = normLabel(item[prop]);
      if (!label || label.length < 2) continue;

      let score = 0;
      if (hay === label) {
        score = 1000 + label.length;
      } else if (label.length >= 4 && hay.includes(label)) {
        score = 520 + label.length * 4 + (type === preferredType ? 25 : 0);
      } else {
        const words = label
          .split(/[\s/]+/)
          .filter((w) => w.length >= 3 && !GENERIC_MATCH_WORDS.has(w));
        if (words.length === 0) continue;
        const hits = words.filter((w) => hay.includes(w)).length;
        if (hits >= 1 && (hits === words.length || hits >= 2)) {
          score = 220 + hits * 65 + (type === preferredType ? 15 : 0);
        }
      }

      if (score > 0 && (!best || score > best.score)) {
        best = { targetType: type, item, score };
      }
    }
  };

  checkList(fields, 'field', 'label');
  checkList(actions, 'action', 'text');
  return best;
}

function compactSnapshotText(snapshot = {}, userPrompt = '') {
  const lines = [];
  if (snapshot.title) lines.push(`T:${String(snapshot.title).slice(0, 70)}`);
  if (snapshot.url) {
    try {
      const u = new URL(snapshot.url);
      lines.push(`U:${u.hostname}${u.pathname === '/' ? '' : u.pathname.slice(0, 40)}`);
    } catch {
      lines.push(`U:${String(snapshot.url).slice(0, 60)}`);
    }
  }

  const headings = (snapshot.headings || [])
    .slice(0, 10)
    .map((h) => String(h.text || '').trim().slice(0, 48))
    .filter(Boolean);
  if (headings.length) lines.push(`H:${headings.join('|')}`);

  const queryTerms = extractQueryTerms(userPrompt);

  const nonSearchActions = (snapshot.actions || [])
    .filter((a) => !a.isSearch && a.category !== 'Language' && !isSearchMetaText(a.text) && !isNavHomeAction(a, userPrompt))
    .map((a, order) => {
      const lower = String(a.text || '').toLowerCase();
      const termHits = queryTerms.reduce((acc, term) => acc + (lower.includes(term) ? 1 : 0), 0);
      const isUtil = Boolean(a.isUtility || isUtilityActionText(a.text));
      const prioBoost = !isUtil && ['Apply', 'Proceed', 'Track', 'Upload', 'Account'].includes(a.category) ? 2 : 0;
      return {
        kind: 'action',
        id: `a${a.index}`,
        y: Number(a.y ?? order * 10),
        x: Number(a.x ?? 0),
        score: termHits * 5 + prioBoost + (a.isSubmit && !isUtil ? 3 : 0) - (isUtil ? 2 : 0),
        text: `${String(a.text || '').trim().slice(0, 42)}${isUtil ? ' (optional save/print)' : a.isSubmit ? ' (submit)' : ''}`
      };
    });

  const chosenActions = nonSearchActions
    .sort((x, y) => y.score - x.score || x.y - y.y || x.x - y.x)
    .slice(0, 30);

  const nonSearchFields = (snapshot.fields || [])
    .filter(
      (f) =>
        !f.isSearch &&
        !f.isLanguage &&
        !f.isMasked &&
        !(f.readOnly && !f.isCaptcha && f.type !== 'captcha') &&
        !(f.filled && f.type !== 'radio' && !f.isCaptcha && f.type !== 'captcha') &&
        !isSearchMetaText(`${f.label} ${f.placeholder} ${f.name} ${f.id}`)
    )
    .slice(0, 85)
    .map((f, order) => {
      const lbl = String(f.label || '').trim().slice(0, 52);
      const req = f.required ? '*' : '';
      const optsPreview =
        f.type === 'radio' && Array.isArray(f.options) && f.options.length > 0
          ? ` (choose one: ${f.options.slice(0, 3).map((o) => String(o.text || o.value || '').slice(0, 22)).filter(Boolean).join(' / ')})`
          : '';
      const hint =
        f.type === 'captcha'
          ? ' (manual captcha)'
          : f.type === 'radio'
            ? optsPreview || ' (radio group)'
            : f.type === 'select-one'
              ? ' (dropdown)'
              : f.type === 'checkbox'
                ? ' (checkbox)'
                : f.isFile
                  ? ' (file)'
                  : f.isSensitive
                    ? ' (manual)'
                    : '';
      return {
        kind: 'field',
        id: `f${f.index}`,
        y: Number(f.y ?? order * 10),
        x: Number(f.x ?? 0),
        text: `${lbl}${req}${hint}`
      };
    });

  const flow = [...chosenActions, ...nonSearchFields].sort((p, q) => {
    if (Math.abs(p.y - q.y) > 20) return p.y - q.y;
    return p.x - q.x;
  });

  if (flow.length) {
    lines.push('FLOW (exact top-to-bottom order on screen):');
    lines.push(flow.map((item) => `${item.id}:${item.text}`).join('\n'));
  }

  const switchers = (snapshot.languageSwitchers || [])
    .slice(0, 6)
    .map((s) => `${s.targetType === 'field' ? 'f' : 'a'}${s.targetIndex}:${String(s.text || '').slice(0, 24)}`);
  if (switchers.length) lines.push(`L:${switchers.join('|')}`);

  return lines.join('\n');
}

function buildGroqMessages(userPrompt, snapshot, targetLanguage) {
  const detected = snapshot?.language || { code: 'en', name: 'English', nativeName: 'English' };
  const langName = targetLanguage?.name || detected.name || 'English';
  const langCode = targetLanguage?.code || detected.code || 'en';

  const systemPrompt =
    `WayDoc Govt portal guide. Reply ALL text in ${langName} (${langCode}). ` +
    `Below is FLOW in exact TOP-TO-BOTTOM order on the page. Each item starts with its ID: "a#" (clickable button/tab/link) or "f#" (form field/dropdown/checkbox/captcha). ` +
    `RULE 1 (Navigation/Status/Track/Download/Reprint): If the user asks how to check status, track, download, reprint, or open a service AND a matching button/link exists in FLOW, point DIRECTLY to THAT exact button as Step 1! NEVER tell them to click "Home" or breadcrumb links! ` +
    `RULE 2 (Forms): When filling/applying/registering, walk TOP-TO-BOTTOM (tabs -> ALL unfilled dropdowns -> EACH individual unfilled field -> unfilled checkboxes -> CAPTCHA -> final Submit button). Already-filled fields are omitted from FLOW — NEVER invent steps for already-filled fields! CRITICAL: Create ONE SEPARATE step per individual input/dropdown/radio-group/checkbox/captcha/button — NEVER combine two fields (e.g. First Name and Middle Name) into one step! Use the exact single field label as the step title. Never treat "Save Draft", "Save", or "Print" as a final Submit button — only optional. ` +
    `If the page offers a choice (e.g. Login vs Sign-Up, Existing User vs New User, Fresh vs Resume), populate "q" asking the user! ` +
    `NEVER suggest using a search bar/box. NEVER put IDs like a0/f2 or "(dropdown)" inside user-visible text. ` +
    `Return strict JSON only:\n` +
    `{"s":"One clear summary","q":{"t":"Do you already have an account?","o":[{"l":"Yes, Login","id":"f0"},{"l":"No, Sign Up","id":"a2"}]},"st":[{"t":"Short step title","i":"Simple instruction naming the exact control","id":"a0","p":"Click Start","o":"a"}],"ls":{"f":true,"i":"How to switch language","id":"a5"}}\n` +
    `id must be an EXACT ID from FLOW or null. o="a"(amber)|"e"(emerald). Set q=null if no choice exists. Set ls=null unless user asks about language or L: exists.`;

  const userMessage =
    `Goal: ${String(userPrompt || 'Guide me step by step').trim().slice(0, 200)}\n` +
    `Lang: ${langName}\n` +
    compactSnapshotText(snapshot, userPrompt);

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userMessage }
  ];
}

function sanitizeGuideResult(parsed, snapshot, fallbackLang, userPrompt = '') {
  const validActions = (snapshot?.actions || []).filter(
    (a) => !a.isSearch && !isSearchMetaText(a.text)
  );
  const validFields = (snapshot?.fields || []).filter(
    (f) =>
      !f.isSearch &&
      !f.isMasked &&
      !(f.readOnly && !f.isCaptcha && f.type !== 'captcha') &&
      !isSearchMetaText(`${f.label} ${f.placeholder} ${f.name} ${f.id}`)
  );
  const nonLangActions = validActions.filter((a) => a.category !== 'Language');
  const nonLangFields = validFields.filter((f) => !f.isLanguage);
  const actionByIdx = new Map(validActions.map((a) => [Number(a.index), a]));
  const fieldByIdx = new Map(validFields.map((f) => [Number(f.index), f]));

  const resolveAndVerifyTarget = (stepObj, title, instruction, { allowLanguage = false } = {}) => {
    let chosenType = 'none';
    let chosenItem = null;

    const rawId = String(stepObj?.id ?? '').trim().toLowerCase();
    const idMatch = rawId.match(/^([af])(\d+)$/);
    if (idMatch) {
      chosenType = idMatch[1] === 'f' ? 'field' : 'action';
      const num = Number(idMatch[2]);
      chosenItem = chosenType === 'field' ? fieldByIdx.get(num) || null : actionByIdx.get(num) || null;
    } else {
      const type = stepObj?.k ?? stepObj?.targetType;
      const idx = stepObj?.x ?? stepObj?.targetIndex;
      const isFieldHint = type === 'field' || type === 'f';
      const isActionHint = type === 'action' || type === 'a';
      const num = idx === null || idx === undefined || idx === '' ? null : Number(idx);
      if (isFieldHint && num !== null) {
        chosenType = 'field';
        chosenItem = fieldByIdx.get(num) || null;
      } else if (isActionHint && num !== null) {
        chosenType = 'action';
        chosenItem = actionByIdx.get(num) || null;
      }
    }

    if (
      !allowLanguage &&
      chosenItem &&
      ((chosenType === 'field' && chosenItem.isLanguage) ||
        (chosenType === 'action' && chosenItem.category === 'Language')) &&
      !/\b(language|translate|hindi|kannada|tamil|telugu|english)\b/i.test(`${title} ${instruction}`)
    ) {
      chosenItem = null;
      chosenType = 'none';
    }

    const searchActionsPool = allowLanguage ? validActions : nonLangActions;
    const searchFieldsPool = allowLanguage ? validFields : nonLangFields;

    const quotedMatches = [];
    const quoteRx = /["'“‘]([^"'”’]{2,52})["'”’]/g;
    let m;
    while ((m = quoteRx.exec(`${title} ${instruction}`)) !== null) {
      const cleaned = cleanUserFacingText(m[1]);
      if (cleaned.length >= 2) quotedMatches.push(cleaned);
    }

    if (quotedMatches.length > 0) {
      const currentLabel = chosenItem
        ? normLabel(chosenType === 'field' ? chosenItem.label : chosenItem.text)
        : '';
      const matchesCurrent =
        currentLabel &&
        quotedMatches.some((q) => {
          const ql = normLabel(q);
          return ql && (currentLabel === ql || currentLabel.includes(ql) || ql.includes(currentLabel));
        });

      if (!matchesCurrent) {
        for (const q of quotedMatches) {
          const found = findMatchingItemInSnapshot(
            q,
            searchActionsPool,
            searchFieldsPool,
            chosenType === 'field' ? 'field' : 'action'
          );
          if (found) {
            chosenType = found.targetType;
            chosenItem = found.item;
            break;
          }
        }
      }
    }

    const stepText = `${title} ${instruction}`.trim();
    const unquotedBest = findBestTextMatchInSnapshot(
      stepText,
      searchActionsPool,
      searchFieldsPool,
      chosenType === 'field' ? 'field' : 'action'
    );
    if (unquotedBest) {
      const currentLabel = chosenItem
        ? normLabel(chosenType === 'field' ? chosenItem.label : chosenItem.text)
        : '';
      const bestLabel = normLabel(
        unquotedBest.targetType === 'field' ? unquotedBest.item.label : unquotedBest.item.text
      );
      const hay = normLabel(stepText);
      const currentInStep = currentLabel && currentLabel.length >= 3 && hay.includes(currentLabel);
      const bestInStep = bestLabel && bestLabel.length >= 3 && hay.includes(bestLabel);

      if (
        !chosenItem ||
        (!currentInStep && bestInStep) ||
        (chosenItem !== unquotedBest.item && unquotedBest.score >= 520 && !currentInStep)
      ) {
        chosenType = unquotedBest.targetType;
        chosenItem = unquotedBest.item;
      }
    }

    if (!chosenItem) {
      return {
        targetType: 'none',
        targetIndex: null,
        targetText: '',
        targetSelector: '',
        y: null,
        x: null
      };
    }

    return {
      targetType: chosenType,
      targetIndex: Number(chosenItem.index),
      targetText: String(chosenType === 'field' ? chosenItem.label : chosenItem.text || '').trim(),
      targetSelector: String(chosenItem.selector || '').trim(),
      y: typeof chosenItem.y === 'number' ? chosenItem.y : null,
      x: typeof chosenItem.x === 'number' ? chosenItem.x : null
    };
  };

  const rawSteps = Array.isArray(parsed?.st)
    ? parsed.st
    : Array.isArray(parsed?.steps)
      ? parsed.steps
      : [];

  let steps = rawSteps
    .slice(0, 28)
    .map((step, idx) => {
      const rawTitle = cleanUserFacingText(step?.t ?? step?.title, `Step ${idx + 1}`).slice(0, 90);
      const rawInstruction = cleanUserFacingText(step?.i ?? step?.instruction, '').slice(0, 320);
      const target = resolveAndVerifyTarget(step, rawTitle, rawInstruction, { allowLanguage: false });
      const rawTone = step?.o ?? step?.tone;
      const tone = rawTone === 'e' || rawTone === 'emerald' ? 'emerald' : 'amber';
      const cleanedBadge = cleanUserFacingText(step?.p ?? step?.tooltip, '');
      const fallbackBadge = target.targetText
        ? (target.targetType === 'field' ? `Fill ${target.targetText}` : `Click ${target.targetText}`)
        : rawTitle;
      const tooltip = (cleanedBadge || fallbackBadge).slice(0, 48);

      const liveItem =
        target.targetType === 'field'
          ? fieldByIdx.get(target.targetIndex)
          : target.targetType === 'action'
            ? actionByIdx.get(target.targetIndex)
            : null;
      const isUtility = Boolean(
        target.targetType === 'action' &&
        (liveItem?.isUtility || isUtilityActionText(target.targetText))
      );
      const actionHint =
        target.targetType === 'none'
          ? 'review'
          : target.targetType === 'field'
            ? liveItem?.type === 'select-one'
              ? 'select'
              : liveItem?.type === 'radio'
                ? 'choose'
                : liveItem?.type === 'checkbox'
                  ? 'click'
                  : liveItem?.type === 'captcha' || liveItem?.isCaptcha
                    ? 'review'
                    : 'fill'
            : isUtility
              ? 'optional'
              : 'click';

      let finalTitle = rawTitle;
      let finalInstruction = isUtility
        ? `Optional: Save/print your progress with "${target.targetText}" before continuing.`
        : rawInstruction;

      if (target.targetType !== 'none' && target.targetText && !isUtility) {
        const cleanTarget = cleanUserFacingText(target.targetText, rawTitle).slice(0, 68);
        const rawTitleNorm = normLabel(rawTitle);
        const targetNorm = normLabel(target.targetText);
        const titleWords = rawTitleNorm
          .split(/\s+/)
          .filter((w) => w.length >= 3 && !GENERIC_MATCH_WORDS.has(w));
        const targetWords = targetNorm
          .split(/\s+/)
          .filter((w) => w.length >= 3 && !GENERIC_MATCH_WORDS.has(w));

        const overlapCount = titleWords.filter((tw) => targetNorm.includes(tw)).length;
        const weakSingleWordTitle =
          liveItem?.type === 'radio' &&
          targetWords.length >= 2 &&
          (titleWords.length <= 1 || overlapCount / targetWords.length < 0.45);
        const hasOverlap =
          !weakSingleWordTitle &&
          (titleWords.length === 0 ||
            targetWords.length === 0 ||
            overlapCount > 0 ||
            targetWords.some((tg) => rawTitleNorm.includes(tg)));

        // Detect combined multi-field titles on a single non-radio field (e.g. "First and Middle Name" on "First Name")
        let isCombinedFieldTitle = false;
        if (
          target.targetType === 'field' &&
          liveItem &&
          liveItem.type !== 'radio' &&
          liveItem.type !== 'captcha' &&
          !liveItem.isCaptcha &&
          /(\b(and|&)\b|,)/i.test(rawTitle)
        ) {
          const otherTokens = new Set();
          for (const ofield of nonLangFields) {
            if (ofield === liveItem || ofield.isCaptcha || ofield.type === 'captcha' || ofield.type === 'radio') continue;
            for (const w of normLabel(ofield.label).split(/[\s/]+/)) {
              if (w.length >= 4 && !GENERIC_MATCH_WORDS.has(w) && !targetNorm.includes(w)) {
                otherTokens.add(w);
              }
            }
          }
          if (titleWords.some((tw) => otherTokens.has(tw))) {
            isCombinedFieldTitle = true;
          }
        }

        if ((!hasOverlap || isCombinedFieldTitle) && liveItem) {
          if (target.targetType === 'field') {
            if (liveItem.type === 'radio') {
              finalTitle = cleanTarget;
              finalInstruction = `Choose one option under "${cleanTarget}".`;
            } else if (liveItem.type === 'select-one') {
              finalTitle = cleanTarget;
              finalInstruction = `Select an option from "${cleanTarget}".`;
            } else if (liveItem.type === 'checkbox') {
              finalTitle = cleanTarget;
              finalInstruction = `Review and tick "${cleanTarget}".`;
            } else if (liveItem.type === 'captcha' || liveItem.isCaptcha) {
              finalTitle = 'Complete Verification';
              finalInstruction = 'Manually tick the CAPTCHA verification checkbox ("I\'m not a robot") to continue.';
            } else {
              finalTitle = cleanTarget;
              finalInstruction = `Fill in "${cleanTarget}".`;
            }
          } else {
            finalTitle = cleanTarget;
            finalInstruction = `Click "${cleanTarget}".`;
          }
        }
      }

      return {
        _origIdx: idx,
        title: finalTitle,
        instruction: finalInstruction,
        targetType: target.targetType,
        targetIndex: target.targetIndex,
        targetText: target.targetText,
        targetSelector: target.targetSelector,
        isUtility,
        _y: target.y,
        _x: target.x,
        tooltip: finalTitle.slice(0, 44),
        tone: isUtility ? 'amber' : tone,
        actionHint
      };
    })
    .filter((s) => !SEARCH_STEP_REGEX.test(`${s.title} ${s.instruction}`))
    .filter((s) => {
      if (/\bhome\b/i.test(String(userPrompt || ''))) return true;
      if (s.targetType === 'action' && NAV_HOME_RX.test(String(s.targetText || '').trim())) return false;
      return true;
    });

  const coveredSelectors = new Set(steps.map((s) => s.targetSelector).filter(Boolean));
  const coveredKeys = new Set(
    steps.filter((s) => s.targetType !== 'none').map((s) => `${s.targetType}:${s.targetIndex}`)
  );

  const isAlreadyCovered = (type, item) =>
    (item.selector && coveredSelectors.has(item.selector)) ||
    coveredKeys.has(`${type}:${item.index}`);

  const ensureStep = (type, item, title, instruction, hint, tone) => {
    if (isAlreadyCovered(type, item)) return;
    steps.push({
      _origIdx: 1000 + steps.length,
      title,
      instruction,
      targetType: type,
      targetIndex: Number(item.index),
      targetText: String(type === 'field' ? item.label : item.text || '').trim(),
      targetSelector: String(item.selector || '').trim(),
      _y: typeof item.y === 'number' ? item.y : null,
      _x: typeof item.x === 'number' ? item.x : null,
      tooltip: title.slice(0, 40),
      tone,
      actionHint: hint
    });
    if (item.selector) coveredSelectors.add(item.selector);
    coveredKeys.add(`${type}:${item.index}`);
  };

  const SUBMIT_TEXT_RX =
    /^(final\s+)?(submit(\s+(application|form|details|request|now))?|save\s*(&|and)\s*(submit|next|continue|proceed)|confirm\s*(&|and)\s*(submit|proceed)|proceed\s*to\s*(pay|submit))$/i;

  const isNavLookupPrompt =
    /\b(status|track|reprint|download|know\s+status|check\s+status|where\s+(is|can|to)|find\s+my)\b/i.test(
      String(userPrompt || '')
    );

  const queryTerms = extractQueryTerms(userPrompt);
  if (queryTerms.length >= 2) {
    let bestNavAction = null;
    for (const a of nonLangActions) {
      const txtNorm = normLabel(a.text);
      if (!txtNorm || txtNorm === 'home' || txtNorm === 'back') continue;
      const hits = queryTerms.filter((t) => txtNorm.includes(t)).length;
      const ratio = hits / queryTerms.length;
      if (hits >= 2 && (ratio >= 0.5 || hits >= 3)) {
        const score = hits * 10 + ratio * 20 - txtNorm.length * 0.05;
        if (!bestNavAction || score > bestNavAction.score) {
          bestNavAction = { action: a, hits, ratio, score };
        }
      }
    }

    if (bestNavAction && isNavLookupPrompt) {
      const firstIsHomeOrWeak =
        steps.length === 0 ||
        /\bhome\b/i.test(steps[0].targetText || '') ||
        /\bopen the portal\b/i.test(steps[0].title || '') ||
        !steps.some((s) => s.targetSelector === bestNavAction.action.selector);

      if (firstIsHomeOrWeak) {
        const directStep = {
          _origIdx: -1,
          title: cleanUserFacingText(bestNavAction.action.text, 'Open Service'),
          instruction: `Click "${cleanUserFacingText(bestNavAction.action.text)}" directly to continue.`,
          targetType: 'action',
          targetIndex: Number(bestNavAction.action.index),
          targetText: String(bestNavAction.action.text || '').trim(),
          targetSelector: String(bestNavAction.action.selector || '').trim(),
          _y: typeof bestNavAction.action.y === 'number' ? bestNavAction.action.y : 0,
          _x: typeof bestNavAction.action.x === 'number' ? bestNavAction.action.x : 0,
          tooltip: cleanUserFacingText(bestNavAction.action.text).slice(0, 40),
          tone: 'emerald',
          actionHint: 'click'
        };
        steps = steps.filter(
          (s) =>
            !/^home$/i.test(normLabel(s.targetText)) &&
            s.targetSelector !== bestNavAction.action.selector
        );
        steps.unshift(directStep);
      }
    }
  }

  const isFormWorkflow =
    !isNavLookupPrompt &&
    nonLangFields.length >= 2 &&
    (steps.some((s) => s.targetType === 'field') ||
      /\b(apply|fill|register|form|submit|new\s+pan|passport)\b/i.test(String(userPrompt || '')));

  if (isFormWorkflow) {
    // Drop any step the LLM emitted for a typed/selected field that is ALREADY filled
    // (NEVER drop radio choice sections or CAPTCHAs — users still need to confirm/pick those!)
    steps = steps.filter((s) => {
      if (s.targetType !== 'field') return true;
      const liveF = fieldByIdx.get(s.targetIndex);
      if (!liveF) return true;
      if (liveF.type === 'radio' || liveF.type === 'captcha' || liveF.isCaptcha) return true;
      return !liveF.filled;
    });

    for (const f of nonLangFields) {
      if (f.isMasked || (f.readOnly && !f.isCaptcha && f.type !== 'captcha')) continue;
      if (f.filled && f.type !== 'radio' && f.type !== 'captcha' && !f.isCaptcha) continue;
      if (f.type === 'radio') {
        const lbl = cleanUserFacingText(f.label, 'Choose an option');
        ensureStep('field', f, lbl, `Choose one option under "${lbl}".`, 'choose', 'amber');
      } else if (f.type === 'select-one') {
        const lbl = cleanUserFacingText(f.label, 'dropdown option');
        ensureStep('field', f, lbl, `Select an option from "${lbl}".`, 'select', 'amber');
      } else if (f.type === 'checkbox') {
        const lbl = cleanUserFacingText(f.label, 'checkbox');
        ensureStep('field', f, 'Tick Checkbox', `Review and tick "${lbl.slice(0, 90)}".`, 'click', 'amber');
      } else if (f.type === 'captcha' || f.isCaptcha) {
        ensureStep(
          'field',
          f,
          'Complete Verification',
          'Manually tick the CAPTCHA verification checkbox ("I\'m not a robot") to continue.',
          'review',
          'amber'
        );
      } else {
        const lbl = cleanUserFacingText(f.label, 'Form Field');
        ensureStep('field', f, lbl, `Fill in "${lbl}".`, 'fill', 'emerald');
      }
    }
    for (const a of nonLangActions) {
      if (a.isUtility || isUtilityActionText(a.text)) continue;
      if (a.isSubmit || SUBMIT_TEXT_RX.test(cleanUserFacingText(a.text, ''))) {
        ensureStep(
          'action',
          a,
          `Click ${cleanUserFacingText(a.text, 'Submit')}`,
          `Review all entered details, then click "${cleanUserFacingText(a.text, 'Submit')}".`,
          'click',
          'emerald'
        );
      }
    }
  }

  const radioRanges = steps
    .filter((s) => s.targetType === 'field' && s.actionHint === 'choose' && typeof s._y === 'number')
    .map((s) => {
      const rf = fieldByIdx.get(s.targetIndex);
      const bottom = rf && typeof rf.bottomY === 'number' ? rf.bottomY : s._y + 220;
      return { top: s._y, bottom, sel: s.targetSelector };
    });

  if (radioRanges.length > 0) {
    steps = steps.filter((s) => {
      if (s.targetType !== 'action' || s.isUtility) return true;
      const liveAct = actionByIdx.get(s.targetIndex);
      if (liveAct && (liveAct.isSubmit || SUBMIT_TEXT_RX.test(cleanUserFacingText(liveAct.text, '')))) {
        return true;
      }
      if (typeof s._y !== 'number') return true;
      const insideRadioCard = radioRanges.some((r) => s._y >= r.top && s._y <= r.bottom);
      return !insideRadioCard;
    });
  }

  const liveFieldTexts = steps
    .filter((s) => s.targetType === 'field' && s.targetText)
    .map((s) => normLabel(s.targetText));
  if (liveFieldTexts.length > 0) {
    steps = steps.filter((s) => {
      if (s.targetType !== 'none') return true;
      const words = normLabel(s.title)
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !GENERIC_MATCH_WORDS.has(w));
      if (words.length === 0) return true;
      const alreadyCoveredByRealField = liveFieldTexts.some((ft) => words.some((w) => ft.includes(w)));
      return !alreadyCoveredByRealField;
    });
  }

  const allHaveY = steps.filter((s) => typeof s._y === 'number').length >= 2;
  if (allHaveY) {
    steps.sort((a, b) => {
      const ay = typeof a._y === 'number' ? a._y : Number.MAX_SAFE_INTEGER;
      const by = typeof b._y === 'number' ? b._y : Number.MAX_SAFE_INTEGER;
      if (ay !== by && Math.abs(ay - by) > 20) return ay - by;
      const ax = typeof a._x === 'number' ? a._x : 0;
      const bx = typeof b._x === 'number' ? b._x : 0;
      if (ax !== bx) return ax - bx;
      return a._origIdx - b._origIdx;
    });
  }

  steps = steps.map(({ _origIdx, _y, _x, ...clean }, idx) => ({
    ...clean,
    stepNumber: idx + 1
  }));

  const rawLs = parsed?.ls ?? parsed?.languageSwitchTip;
  let languageSwitchTip = null;
  if (rawLs && (rawLs.i || rawLs.instruction)) {
    const lsInstruction = cleanUserFacingText(rawLs.i ?? rawLs.instruction, '').slice(0, 240);
    const lt = resolveAndVerifyTarget(rawLs, 'Language', lsInstruction, { allowLanguage: true });
    languageSwitchTip = {
      found: Boolean((rawLs.f ?? rawLs.found) && lt.targetType !== 'none'),
      instruction: lsInstruction,
      targetType: lt.targetType,
      targetIndex: lt.targetIndex,
      targetText: lt.targetText,
      targetSelector: lt.targetSelector
    };
  }

  let choicePrompt = null;
  const rawQ = parsed?.q ?? parsed?.choicePrompt;
  if (rawQ && rawQ.t && Array.isArray(rawQ.o) && rawQ.o.length >= 2) {
    const opts = rawQ.o.slice(0, 3).map((opt) => {
      const label = cleanUserFacingText(opt?.l ?? opt?.label, '').slice(0, 36);
      const t = resolveAndVerifyTarget(opt, label, label, { allowLanguage: false });
      return {
        label,
        targetType: t.targetType,
        targetIndex: t.targetIndex,
        targetText: t.targetText,
        targetSelector: t.targetSelector
      };
    }).filter((o) => o.label);
    if (opts.length >= 2) {
      choicePrompt = {
        question: cleanUserFacingText(rawQ.t ?? rawQ.question, '').slice(0, 120),
        options: opts
      };
    }
  }

  return {
    responseLanguage: String(parsed?.responseLanguage || fallbackLang?.name || 'English'),
    responseLanguageCode: String(parsed?.responseLanguageCode || fallbackLang?.code || 'en'),
    summary: cleanUserFacingText(parsed?.s ?? parsed?.summary, '').slice(0, 280),
    choicePrompt,
    steps,
    languageSwitchTip
  };
}

async function callGroqDirect({ apiKey, model, messages, maxTokens = 1800, temperature = 0.2 }) {
  const chosenModel = resolveModel(model);
  const body = {
    model: chosenModel,
    messages,
    temperature,
    max_tokens: maxTokens,
    response_format: { type: 'json_object' }
  };
  const effort = getReasoningEffort(chosenModel);
  if (effort) {
    body.reasoning_effort = effort;
  }

  const res = await fetchWithTimeout(
    GROQ_ENDPOINT,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(body)
    },
    30000
  );

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Groq API error (HTTP ${res.status}).`);
    err.status = res.status;
    throw err;
  }

  const raw = data?.choices?.[0]?.message?.content || '{}';
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const parsed = JSON.parse(cleaned || '{}');

  return { parsed, modelUsed: data?.model || chosenModel, usage: data?.usage || null };
}

async function handleGetAiStatus() {
  const settings = await getAiSettings();
  const proxy = await checkProxyHealth(settings.proxyUrl);
  const hasDirectKey = Boolean(settings.groqApiKey);

  let mode = 'unconfigured';
  if (proxy.online && proxy.hasKey) mode = 'proxy';
  else if (hasDirectKey) mode = 'direct';

  return {
    ok: true,
    mode,
    proxyUrl: settings.proxyUrl,
    proxyOnline: proxy.online,
    proxyHasKey: proxy.hasKey,
    proxyModel: proxy.model || DEFAULT_MODEL,
    hasDirectKey,
    model: settings.model || DEFAULT_MODEL
  };
}

async function handleTestAiConnection(payload = {}) {
  const settings = await getAiSettings();
  const proxyUrl = (payload.proxyUrl || settings.proxyUrl || DEFAULT_PROXY_URL).trim().replace(/\/+$/, '');
  const model = resolveModel(payload.model || settings.model);
  const apiKey = (payload.groqApiKey !== undefined ? payload.groqApiKey : settings.groqApiKey).trim();

  // Prefer local .env proxy when online and configured
  const proxy = await checkProxyHealth(proxyUrl);
  if (proxy.online && proxy.hasKey && !payload.forceDirect) {
    const res = await fetchWithTimeout(
      `${proxyUrl}/api/test`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model })
      },
      15000
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Proxy test failed.' };
    }
    return { ok: true, mode: 'proxy', model: data.model, latencyMs: data.latencyMs };
  }

  if (apiKey) {
    const start = Date.now();
    try {
      const { modelUsed } = await callGroqDirect({
        apiKey,
        model: resolveModel(model),
        maxTokens: 512,
        temperature: 0,
        messages: [
          { role: 'system', content: 'Return JSON: {"status":"ok"}' },
          { role: 'user', content: 'ping' }
        ]
      });
      return { ok: true, mode: 'direct', model: modelUsed, latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, error: err?.message || 'Direct Groq key test failed.' };
    }
  }

  if (proxy.online && !proxy.hasKey) {
    return {
      ok: false,
      missingKey: true,
      error: 'Local proxy is running, but GROQ_API_KEY is empty in your .env file. Add your key and restart npm start.'
    };
  }

  return {
    ok: false,
    missingKey: true,
    error: 'No Groq key found. Start the .env proxy (`npm start`) or paste your Groq API key in AI Settings.'
  };
}

async function handleAskGroqGuide(payload = {}) {
  const { userPrompt, pageSnapshot, responseLanguage } = payload;
  if (!pageSnapshot || typeof pageSnapshot !== 'object') {
    return { ok: false, error: 'Scan the current page before asking WayDoc AI.' };
  }

  const settings = await getAiSettings();
  const targetLang =
    responseLanguage && responseLanguage.name
      ? responseLanguage
      : pageSnapshot.language || { code: 'en', name: 'English', nativeName: 'English' };

  // 1. Prefer local .env proxy server (keeps GROQ_API_KEY out of the browser)
  const proxy = await checkProxyHealth(settings.proxyUrl);
  if (proxy.online && proxy.hasKey) {
    try {
      const res = await fetchWithTimeout(
        `${settings.proxyUrl}/api/guide`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userPrompt,
            pageSnapshot,
            responseLanguage: targetLang,
            model: settings.model
          })
        },
        32000
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        return data;
      }
      if (!settings.groqApiKey) {
        return {
          ok: false,
          missingKey: Boolean(data.missingKey),
          error: data.error || 'Groq proxy returned an error.'
        };
      }
    } catch (err) {
      if (!settings.groqApiKey) {
        return {
          ok: false,
          error: `Could not reach Groq proxy at ${settings.proxyUrl}. ${err?.message || ''}`.trim()
        };
      }
    }
  }

  // 2. Fallback to user-supplied key stored locally in chrome.storage.local
  if (settings.groqApiKey) {
    try {
      const messages = buildGroqMessages(userPrompt, pageSnapshot, targetLang);
      let result;
      try {
        result = await callGroqDirect({
          apiKey: settings.groqApiKey,
          model: settings.model,
          messages
        });
      } catch (err) {
        if (err.status === 429) {
          const fallbackModel =
            settings.model === 'openai/gpt-oss-20b' ? 'qwen/qwen3.8-27b' : 'openai/gpt-oss-20b';
          result = await callGroqDirect({
            apiKey: settings.groqApiKey,
            model: fallbackModel,
            messages
          });
        } else {
          throw err;
        }
      }
      const guide = sanitizeGuideResult(result.parsed, pageSnapshot, targetLang, userPrompt);
      return {
        ok: true,
        provider: 'groq-direct',
        model: result.modelUsed,
        usage: result.usage,
        guide
      };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || 'Groq API request failed. Check your API key and model.'
      };
    }
  }

  // 3. Neither configured — prompt user clearly without faking responses
  return {
    ok: false,
    missingKey: true,
    error: proxy.online
      ? 'Your local proxy is running, but GROQ_API_KEY is empty in .env. Paste your key in .env (and restart npm start) or add it in AI Settings.'
      : 'Groq API is not configured yet. Add GROQ_API_KEY to .env and run `npm start`, or paste your key in AI Settings (⚙).'
  };
}

// ---------------------------------------------------------------------------
// Message Router
// ---------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') {
    return false;
  }

  if (message.type === 'GET_ACTIVE_TAB') {
    (async () => {
      try {
        const tab = await getActiveTab();
        if (!tab) {
          sendResponse({ ok: false, error: 'No active tab found.' });
          return;
        }
        sendResponse({
          ok: true,
          tab: {
            id: tab.id,
            title: tab.title || 'Untitled page',
            url: tab.url || '',
            restricted: isRestrictedUrl(tab.url || '')
          }
        });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Unable to inspect active tab.' });
      }
    })();
    return true;
  }

  if (message.type === 'GET_AI_STATUS') {
    handleGetAiStatus().then(sendResponse);
    return true;
  }

  if (message.type === 'TEST_AI_CONNECTION') {
    handleTestAiConnection(message.payload).then(sendResponse);
    return true;
  }

  if (message.type === 'ASK_GROQ_GUIDE') {
    handleAskGroqGuide(message.payload).then(sendResponse);
    return true;
  }

  if (message.type === 'GET_TAB_ZOOM') {
    (async () => {
      const tab = await getActiveTab();
      if (!tab || typeof tab.id !== 'number' || isRestrictedUrl(tab.url || '')) {
        sendResponse({ ok: false, restricted: true, zoom: 1 });
        return;
      }
      try {
        const zoom = await chrome.tabs.getZoom(tab.id);
        sendResponse({
          ok: true,
          zoom: zoom || 1,
          fitted: originalTabZooms.has(tab.id) && (zoom || 1) < 0.98
        });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Unable to read zoom.' });
      }
    })();
    return true;
  }

  if (message.type === 'AUTO_FIT_TAB') {
    (async () => {
      const tab = await getActiveTab();
      const targetWidth = Number(message.payload?.targetWidth || 1280);
      const res = await computeAndApplyDesktopFit(tab, targetWidth);
      sendResponse(res);
    })();
    return true;
  }

  if (message.type === 'SET_TAB_ZOOM') {
    (async () => {
      const tab = await getActiveTab();
      if (!tab || typeof tab.id !== 'number' || isRestrictedUrl(tab.url || '')) {
        sendResponse({ ok: false, restricted: true });
        return;
      }
      const res = await applyTabZoom(tab.id, Number(message.payload?.zoom || 1));
      sendResponse(res);
    })();
    return true;
  }

  if (message.type === 'RESTORE_TAB_ZOOM') {
    (async () => {
      const tab = await getActiveTab();
      if (!tab || typeof tab.id !== 'number') {
        sendResponse({ ok: false });
        return;
      }
      const res = await restoreTabZoom(tab.id);
      sendResponse(res);
    })();
    return true;
  }

  const RELAY_TYPES = new Set([
    'SCAN_PAGE',
    'HIGHLIGHT_ELEMENT',
    'CLICK_ELEMENT',
    'CLEAR_HIGHLIGHT',
    'AUTO_FILL_FIELDS'
  ]);

  if (RELAY_TYPES.has(message.type)) {
    (async () => {
      try {
        const tab = await getActiveTab();
        if (!tab || typeof tab.id !== 'number') {
          sendResponse({ ok: false, error: 'No active browser tab found.' });
          return;
        }

        if (isRestrictedUrl(tab.url || '')) {
          sendResponse({
            ok: false,
            restricted: true,
            error:
              'Chrome restricts extensions on browser system pages. Open a government portal webpage and try again.'
          });
          return;
        }

        const response = await sendToContentScript(tab.id, message);
        sendResponse(response ?? { ok: false, error: 'Empty response from page script.' });
      } catch (err) {
        sendResponse({
          ok: false,
          error:
            err?.message ||
            'Could not communicate with this page. Refresh the tab and try again.'
        });
      }
    })();
    return true;
  }

  return false;
});
