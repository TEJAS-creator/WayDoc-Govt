/**
 * WayDoc Govt — Content Script Engine
 * Scans visible headings, portal actions, and form fields;
 * renders non-destructive glowing spotlight overlays with tooltips;
 * safely auto-fills matched visible fields without ever submitting.
 */

(() => {
  if (window.__WAYDOC_GOVT_CONTENT_LOADED__) {
    return;
  }
  window.__WAYDOC_GOVT_CONTENT_LOADED__ = true;

  // ---------------------------------------------------------------------------
  // State & element registries
  // ---------------------------------------------------------------------------
  const actionElements = new Map(); // index -> Element
  const fieldElements = new Map();  // index -> Element | { type: 'radio-group', inputs: Element[] }

  let activeSpotlightCleanup = null;
  let batchHighlightTimer = null;

  const STYLE_ID = 'waydoc-govt-overlay-styles';
  const OVERLAY_ATTR = 'data-waydoc-ui';

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------
  function cleanText(str, maxLen = 120) {
    const normalized = String(str || '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (!normalized) return '';
    return normalized.length > maxLen
      ? normalized.slice(0, maxLen - 1).trimEnd() + '…'
      : normalized;
  }

  function isOwnOverlay(el) {
    return !!(el && el.closest && el.closest(`[${OVERLAY_ATTR}]`));
  }

  function isVisible(el) {
    if (!el || !el.isConnected || isOwnOverlay(el)) return false;
    if (el.hidden) return false;
    const tag = el.tagName?.toLowerCase();
    if (tag === 'input' && el.type?.toLowerCase() === 'hidden') return false;
    if (el.closest('[aria-hidden="true"], [inert]')) return false;

    const style = window.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      parseFloat(style.opacity || '1') === 0
    ) {
      return false;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return false;

    // Exclude elements slid/pushed completely off-screen horizontally (closed mobile drawers/carousels)
    if (rect.right <= 2 || rect.left >= window.innerWidth - 2) return false;

    // Exclude elements clipped to zero area by an overflow-hidden/clip ancestor
    let ancestor = el.parentElement;
    let clipDepth = 0;
    while (ancestor && ancestor !== document.body && clipDepth < 5) {
      const aStyle = window.getComputedStyle(ancestor);
      if (
        aStyle.overflow === 'hidden' ||
        aStyle.overflow === 'clip' ||
        aStyle.overflowX === 'hidden' ||
        aStyle.overflowX === 'clip'
      ) {
        const aRect = ancestor.getBoundingClientRect();
        if (
          aRect.width <= 1 ||
          aRect.height <= 1 ||
          rect.right <= aRect.left + 1 ||
          rect.left >= aRect.right - 1
        ) {
          return false;
        }
      }
      ancestor = ancestor.parentElement;
      clipDepth += 1;
    }

    return true;
  }

  function safeCssEscape(val) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(val);
    }
    return String(val).replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
  }

  function buildUniqueSelector(el) {
    if (!el || !el.tagName) return '';
    if (el.id) {
      const idSelector = `#${safeCssEscape(el.id)}`;
      try {
        if (document.querySelectorAll(idSelector).length === 1) {
          return idSelector;
        }
      } catch {
        // Fall through
      }
    }

    const tag = el.tagName.toLowerCase();
    if (el.getAttribute && el.getAttribute('name')) {
      const nameVal = el.getAttribute('name');
      const byName = `${tag}[name="${safeCssEscape(nameVal)}"]`;
      try {
        if (document.querySelectorAll(byName).length === 1) {
          return byName;
        }
      } catch {
        // Fall through
      }
    }

    const parts = [];
    let current = el;
    let depth = 0;
    while (current && current.nodeType === 1 && current !== document.body && depth < 5) {
      let segment = current.tagName.toLowerCase();
      if (current.id) {
        segment = `#${safeCssEscape(current.id)}`;
        parts.unshift(segment);
        break;
      }
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(
          (child) => child.tagName === current.tagName
        );
        if (siblings.length > 1) {
          const idx = siblings.indexOf(current) + 1;
          segment += `:nth-of-type(${idx})`;
        }
      }
      parts.unshift(segment);
      current = parent;
      depth += 1;
    }

    return parts.join(' > ');
  }

  // ---------------------------------------------------------------------------
  // Overlay CSS injection (isolated, high z-index, pointer-events: none)
  // ---------------------------------------------------------------------------
  function ensureOverlayStyles() {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.setAttribute(OVERLAY_ATTR, 'style');
    style.textContent = `
      @keyframes waydocPulseAmber {
        0%, 100% {
          box-shadow:
            0 0 0 3px rgba(245, 158, 11, 0.95),
            0 0 18px 4px rgba(245, 158, 11, 0.45),
            inset 0 0 12px rgba(245, 158, 11, 0.12);
        }
        50% {
          box-shadow:
            0 0 0 5px rgba(251, 191, 36, 1),
            0 0 28px 8px rgba(245, 158, 11, 0.6),
            inset 0 0 14px rgba(245, 158, 11, 0.18);
        }
      }

      @keyframes waydocPulseEmerald {
        0%, 100% {
          box-shadow:
            0 0 0 3px rgba(16, 185, 129, 0.95),
            0 0 18px 4px rgba(16, 185, 129, 0.42),
            inset 0 0 12px rgba(16, 185, 129, 0.12);
        }
        50% {
          box-shadow:
            0 0 0 5px rgba(52, 211, 153, 1),
            0 0 26px 8px rgba(16, 185, 129, 0.58),
            inset 0 0 14px rgba(16, 185, 129, 0.16);
        }
      }

      .waydoc-spotlight-ring {
        position: fixed;
        z-index: 2147483646;
        border-radius: 12px;
        pointer-events: none;
        box-sizing: border-box;
        transition: top 0.14s ease-out, left 0.14s ease-out, width 0.14s ease-out, height 0.14s ease-out, opacity 0.35s ease;
      }

      .waydoc-spotlight-ring.dim-backdrop {
        box-shadow: 0 0 0 9999px rgba(4, 7, 12, 0.44);
      }

      .waydoc-spotlight-ring.tone-amber {
        background: rgba(245, 158, 11, 0.09);
        outline: 3px solid rgba(251, 191, 36, 0.98);
        outline-offset: 0;
        animation: waydocPulseAmber 1.65s ease-in-out infinite;
      }

      .waydoc-spotlight-ring.tone-emerald {
        background: rgba(16, 185, 129, 0.1);
        outline: 3px solid rgba(52, 211, 153, 0.98);
        outline-offset: 0;
        animation: waydocPulseEmerald 1.65s ease-in-out infinite;
      }

      .waydoc-spotlight-tooltip {
        position: fixed;
        z-index: 2147483647;
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 10px 12px;
        border-radius: 14px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, "Noto Sans Kannada", "Noto Sans Devanagari", "Noto Sans Tamil", "Noto Sans Telugu", sans-serif;
        font-size: 12.5px;
        line-height: 1.38;
        color: #f8fafc;
        background: rgba(11, 15, 22, 0.96);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.62);
        pointer-events: auto;
        min-width: 190px;
        max-width: 310px;
        transition: opacity 0.3s ease, transform 0.2s ease;
      }

      .waydoc-spotlight-tooltip.compact {
        padding: 7px 11px;
        border-radius: 999px;
        min-width: 0;
        max-width: 290px;
      }

      .waydoc-spotlight-tooltip.tone-amber {
        border: 1.5px solid rgba(251, 191, 36, 0.85);
      }

      .waydoc-spotlight-tooltip.tone-emerald {
        border: 1.5px solid rgba(52, 211, 153, 0.85);
      }

      .waydoc-tip-header {
        display: flex;
        align-items: center;
        gap: 8px;
      }

      .waydoc-step-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 2px 7px;
        border-radius: 999px;
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 0.02em;
        flex-shrink: 0;
      }

      .tone-amber .waydoc-step-badge {
        background: #fbbf24;
        color: #1c1917;
      }

      .tone-emerald .waydoc-step-badge {
        background: #34d399;
        color: #052e16;
      }

      .waydoc-spotlight-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        flex-shrink: 0;
      }

      .tone-amber .waydoc-spotlight-dot {
        background: #fbbf24;
        box-shadow: 0 0 8px #f59e0b;
      }

      .tone-emerald .waydoc-spotlight-dot {
        background: #34d399;
        box-shadow: 0 0 8px #10b981;
      }

      .waydoc-spotlight-label {
        font-weight: 700;
        font-size: 12.5px;
        color: #f8fafc;
        flex: 1;
        min-width: 0;
        word-break: break-word;
      }

      .waydoc-spotlight-desc {
        font-size: 11.5px;
        font-weight: 400;
        color: #cbd5e1;
        line-height: 1.4;
      }

      .waydoc-spotlight-nav {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 6px;
        padding-top: 2px;
      }

      .waydoc-tip-btn {
        all: unset;
        cursor: pointer;
        padding: 4px 10px;
        border-radius: 8px;
        font-size: 11px;
        font-weight: 700;
        transition: background 0.15s ease, opacity 0.15s ease;
      }

      .waydoc-tip-btn.secondary {
        background: rgba(255, 255, 255, 0.08);
        color: #e2e8f0;
      }

      .waydoc-tip-btn.secondary:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.16);
      }

      .tone-amber .waydoc-tip-btn.primary {
        background: #f59e0b;
        color: #1c1917;
      }

      .tone-amber .waydoc-tip-btn.primary:hover {
        background: #fbbf24;
      }

      .tone-emerald .waydoc-tip-btn.primary {
        background: #10b981;
        color: #052e16;
      }

      .tone-emerald .waydoc-tip-btn.primary:hover {
        background: #34d399;
      }

      .waydoc-spotlight-close {
        all: unset;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        font-size: 15px;
        line-height: 1;
        color: #94a3b8;
        flex-shrink: 0;
        transition: background 0.15s ease, color 0.15s ease;
      }

      .waydoc-spotlight-close:hover {
        background: rgba(255, 255, 255, 0.14);
        color: #f8fafc;
      }

      .waydoc-batch-ring {
        position: fixed;
        z-index: 2147483645;
        border-radius: 8px;
        border: 2px solid rgba(16, 185, 129, 0.92);
        background: rgba(16, 185, 129, 0.12);
        box-shadow: 0 0 16px rgba(16, 185, 129, 0.35);
        pointer-events: none;
        box-sizing: border-box;
        transition: opacity 0.5s ease;
      }

      .waydoc-batch-pill {
        position: absolute;
        top: -20px;
        right: 4px;
        padding: 2px 7px;
        border-radius: 999px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
        font-size: 10px;
        font-weight: 700;
        color: #052e16;
        background: #34d399;
        box-shadow: 0 2px 8px rgba(16, 185, 129, 0.4);
        letter-spacing: 0.02em;
        white-space: nowrap;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function clearSpotlight() {
    if (typeof activeSpotlightCleanup === 'function') {
      activeSpotlightCleanup();
      activeSpotlightCleanup = null;
    }
    document.querySelectorAll(`[${OVERLAY_ATTR}="spotlight"]`).forEach((n) => n.remove());
  }

  function clearBatchHighlights() {
    if (batchHighlightTimer) {
      clearTimeout(batchHighlightTimer);
      batchHighlightTimer = null;
    }
    document.querySelectorAll(`[${OVERLAY_ATTR}="batch-highlight"]`).forEach((n) => n.remove());
  }

  function positionSpotlight(targetEl, ring, badge) {
    if (!targetEl || !targetEl.isConnected) {
      clearSpotlight();
      return;
    }
    const rect = targetEl.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1 || rect.right <= 2 || rect.left >= window.innerWidth - 2) {
      ring.style.opacity = '0';
      if (badge) badge.style.opacity = '0';
      return;
    }
    ring.style.opacity = '1';
    if (badge) badge.style.opacity = '1';

    const pad = 5;
    const top = Math.max(2, rect.top - pad);
    const left = Math.max(2, rect.left - pad);
    const width = Math.min(window.innerWidth - left - 2, rect.width + pad * 2);
    const height = rect.height + pad * 2;

    ring.style.top = `${top}px`;
    ring.style.left = `${left}px`;
    ring.style.width = `${Math.max(20, width)}px`;
    ring.style.height = `${Math.max(20, height)}px`;

    if (badge) {
      badge.style.top = `${Math.max(2, top - 11)}px`;
      badge.style.left = `${Math.max(2, left - 10)}px`;
    }
  }

  function resolveTargetElement(targetType, targetIndex, options = {}) {
    const idx = Number(targetIndex);
    const expectedSelector = options.selector || '';
    const expectedText = cleanText(options.expectedText || '', 80).toLowerCase();

    // 1. Exact CSS selector match FIRST (survives re-scans & dynamic DOM updates!)
    if (expectedSelector) {
      try {
        const bySel = document.querySelector(expectedSelector);
        if (bySel && bySel.isConnected && isVisible(bySel)) {
          // If selector points at a single radio dot belonging to a group, promote to the group container!
          if (bySel.tagName?.toLowerCase() === 'input' && (bySel.type || '').toLowerCase() === 'radio' && bySel.name) {
            const grouped = fieldElements.get(idx);
            if (grouped && grouped.type === 'radio-group' && grouped.container && isVisible(grouped.container)) {
              return grouped.container;
            }
          }
          return bySel;
        }
      } catch {
        // Invalid selector — continue to next strategy
      }
    }

    // 2. Indexed lookup — verify text/label still matches if expectedText is given
    let indexedEl = null;
    if (targetType === 'field') {
      const entry = fieldElements.get(idx);
      if (entry) {
        indexedEl =
          entry.type === 'radio-group'
            ? entry.container || entry.inputs.find((inp) => isVisible(inp)) || entry.inputs[0] || null
            : entry;
      }
    } else {
      indexedEl = actionElements.get(idx) || null;
    }

    if (indexedEl && indexedEl.isConnected && isVisible(indexedEl)) {
      if (!expectedText) return indexedEl;
      const actualLabel =
        targetType === 'field'
          ? resolveFieldLabel(indexedEl).toLowerCase()
          : getActionText(indexedEl).toLowerCase();
      if (actualLabel && (actualLabel.includes(expectedText) || expectedText.includes(actualLabel))) {
        return indexedEl;
      }
    }

    // 3. Exact or fuzzy visible DOM text/label fallback (prevents highlighting wrong button!)
    if (expectedText) {
      if (targetType === 'field') {
        for (const entry of fieldElements.values()) {
          const el = entry.type === 'radio-group' ? entry.inputs[0] : entry;
          if (!el || !el.isConnected || !isVisible(el)) continue;
          const lbl = resolveFieldLabel(el).toLowerCase();
          if (lbl === expectedText || (lbl && (lbl.includes(expectedText) || expectedText.includes(lbl)))) {
            return entry.type === 'radio-group' ? entry.container || el : el;
          }
        }
      } else {
        let partialMatch = null;
        for (const el of actionElements.values()) {
          if (!el || !el.isConnected || !isVisible(el)) continue;
          const txt = getActionText(el).toLowerCase();
          if (txt === expectedText) return el;
          if (!partialMatch && txt && expectedText.length >= 3 && (txt.includes(expectedText) || expectedText.includes(txt))) {
            partialMatch = el;
          }
        }
        if (partialMatch) return partialMatch;
      }
    }

    // 4. Final fallback to indexed element only if it exists and is visible
    if (indexedEl && indexedEl.isConnected && isVisible(indexedEl)) {
      return indexedEl;
    }
    return null;
  }

  function highlightElement(targetIndex, options = {}) {
    const targetType = options.targetType || 'action';
    let el = resolveTargetElement(targetType, targetIndex, options);
    if (!el || !el.isConnected) {
      return {
        ok: false,
        hiddenByViewport: true,
        error:
          'Could not find that exact element on screen. Scroll or switch tabs on the portal, then try again.'
      };
    }

    // If a responsive resize hid this exact element, try finding its visible twin or warn cleanly
    if (!isVisible(el)) {
      const wantedText = cleanText(options.expectedText || el.innerText || el.textContent || el.value || '', 80).toLowerCase();
      let visibleTwin = null;
      if (wantedText && targetType === 'action') {
        for (const candidate of actionElements.values()) {
          if (candidate !== el && isVisible(candidate)) {
            const cText = cleanText(candidate.innerText || candidate.textContent || candidate.value || '', 80).toLowerCase();
            if (cText === wantedText) {
              visibleTwin = candidate;
              break;
            }
          }
        }
      }
      if (visibleTwin) {
        el = visibleTwin;
      } else {
        return {
          ok: false,
          hiddenByViewport: true,
          error:
            'This button is currently hidden by the narrow screen width. Enable "Full View" or open the site menu (☰).'
        };
      }
    }

    clearSpotlight();
    ensureOverlayStyles();

    const tone = options.tone === 'emerald' ? 'emerald' : 'amber';
    const stepInfo = options.stepInfo || null;

    // Scroll smoothly into view unless caller explicitly suppressed scrolling (e.g. user clicked directly into an input)
    if (!options.noScroll) {
      try {
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      } catch {
        el.scrollIntoView();
      }
    }

    // Ring-only highlight — never covers inputs or prints instructions on top of the website!
    const ring = document.createElement('div');
    ring.className = `waydoc-spotlight-ring tone-${tone}`;
    ring.setAttribute(OVERLAY_ATTR, 'spotlight');

    // Tiny non-blocking step number pill badge in the top-left corner of the ring (if part of a step)
    let badge = null;
    if (stepInfo && stepInfo.stepNumber) {
      badge = document.createElement('div');
      badge.className = `waydoc-step-corner tone-${tone}`;
      badge.setAttribute(OVERLAY_ATTR, 'spotlight');
      badge.style.position = 'fixed';
      badge.style.zIndex = '2147483647';
      badge.style.pointerEvents = 'none';
      badge.style.width = '22px';
      badge.style.height = '22px';
      badge.style.borderRadius = '50%';
      badge.style.display = 'flex';
      badge.style.alignItems = 'center';
      badge.style.justifyContent = 'center';
      badge.style.fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      badge.style.fontSize = '11px';
      badge.style.fontWeight = '800';
      badge.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.45)';
      badge.style.background = tone === 'emerald' ? '#34d399' : '#fbbf24';
      badge.style.color = tone === 'emerald' ? '#052e16' : '#1c1917';
      badge.textContent = String(stepInfo.stepNumber);
    }

    document.documentElement.appendChild(ring);
    if (badge) document.documentElement.appendChild(badge);

    let rafId = null;
    const syncPosition = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => positionSpotlight(el, ring, badge));
    };

    syncPosition();

    // Auto-clear ring as soon as the user clicks the highlighted box/button, and tell the sidebar!
    const onDocumentClick = (e) => {
      if (isOwnOverlay(e.target)) return;
      const clickedTarget = e.target;
      if (clickedTarget === el || (el.contains && el.contains(clickedTarget))) {
        clearSpotlight();
        chrome.runtime
          .sendMessage({
            type: 'HIGHLIGHT_CLICKED',
            targetType,
            targetIndex: Number(targetIndex)
          })
          .catch(() => {});
      }
    };
    document.addEventListener('click', onDocumentClick, true);

    const settleTimer = setInterval(syncPosition, 110);
    const stopSettle = setTimeout(() => clearInterval(settleTimer), 950);

    window.addEventListener('scroll', syncPosition, true);
    window.addEventListener('resize', syncPosition);

    const autoDismissTimer = setTimeout(() => {
      ring.style.opacity = '0';
      if (badge) badge.style.opacity = '0';
      setTimeout(() => clearSpotlight(), 360);
    }, 30000);

    activeSpotlightCleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      clearInterval(settleTimer);
      clearTimeout(stopSettle);
      clearTimeout(autoDismissTimer);
      document.removeEventListener('click', onDocumentClick, true);
      window.removeEventListener('scroll', syncPosition, true);
      window.removeEventListener('resize', syncPosition);
    };

    return { ok: true };
  }

  function highlightFilledBatch(indices) {
    if (!Array.isArray(indices) || indices.length === 0) return;
    clearBatchHighlights();
    ensureOverlayStyles();

    const overlays = [];
    for (const rawIdx of indices) {
      const el = resolveTargetElement('field', rawIdx);
      if (!el || !el.isConnected) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      const ring = document.createElement('div');
      ring.className = 'waydoc-batch-ring';
      ring.setAttribute(OVERLAY_ATTR, 'batch-highlight');

      const pill = document.createElement('span');
      pill.className = 'waydoc-batch-pill';
      pill.textContent = 'Filled';
      ring.appendChild(pill);

      document.documentElement.appendChild(ring);
      overlays.push({ el, ring });
    }

    const syncAll = () => {
      for (const item of overlays) {
        if (!item.el.isConnected) {
          item.ring.remove();
          continue;
        }
        const rect = item.el.getBoundingClientRect();
        const pad = 4;
        item.ring.style.top = `${rect.top - pad}px`;
        item.ring.style.left = `${rect.left - pad}px`;
        item.ring.style.width = `${rect.width + pad * 2}px`;
        item.ring.style.height = `${rect.height + pad * 2}px`;
      }
    };

    syncAll();
    window.addEventListener('scroll', syncAll, true);
    window.addEventListener('resize', syncAll);

    // Scroll first filled element lightly into view for instant visual feedback
    if (overlays.length > 0) {
      try {
        overlays[0].el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch {
        // Ignore scroll errors
      }
    }

    batchHighlightTimer = setTimeout(() => {
      for (const item of overlays) {
        item.ring.style.opacity = '0';
      }
      setTimeout(() => {
        window.removeEventListener('scroll', syncAll, true);
        window.removeEventListener('resize', syncAll);
        overlays.forEach((item) => item.ring.remove());
        batchHighlightTimer = null;
      }, 550);
    }, 4500);
  }

  // ---------------------------------------------------------------------------
  // Action classification & extraction
  // ---------------------------------------------------------------------------
  const ACTION_RULES = [
    {
      category: 'Language',
      priority: 'high',
      score: 96,
      pattern:
        /\b(select\s*language|change\s*language|language|translate|bhasha|english|kannada|hindi|tamil|telugu|malayalam|bengali|marathi|gujarati|punjabi|odia|urdu)\b|(ಕನ್ನಡ|हिन्दी|हिंदी|தமிழ்|తెలుగు|മലയാളം|বাংলা|मराठी|ગુજરાતી|ਪੰਜਾਬੀ|ଓଡ଼ିଆ|اردو|ಭಾಷೆ|भाषा|மொழி|భాష|ഭാഷ|भाषा\s*बदलें|A\s*\/\s*ಅ|ಅ\s*\/\s*A)/i
    },
    {
      category: 'Apply',
      priority: 'high',
      score: 100,
      pattern:
        /\b(apply\s*online|apply\s*now|new\s*application|new\s*registration|fresh\s*application|start\s*application|apply|register\s*now|register|enrol+|book\s*appointment|file\s*now|citizen\s*services|passport\s*seva)\b|(ಅರ್ಜಿ|ನೋಂದಣಿ|आवेदन|पंजीकरण|விண்ணப்பிக்க|దరఖాస్తు|അപേക്ഷിക്കുക)/i
    },
    {
      category: 'Proceed',
      priority: 'high',
      score: 92,
      pattern:
        /\b(save\s*(&|and)\s*(next|continue|proceed)|proceed|continue|next\s*step|next|submit|confirm|verify|validate|make\s*payment|pay\s*now|e-?sign|final\s*submit)\b|(ಮುಂದೆ|ಸಲ್ಲಿಸಿ|ಮುಂದುವರಿಸಿ|आगे|जमा\s*करें|சமர்ப்பிக்க|ముందుకు)/i
    },
    {
      category: 'Upload',
      priority: 'high',
      score: 86,
      pattern:
        /\b(upload|attach|choose\s*file|browse|document|certificate|photo|signature|acknowledg(e)?ment|download\s*(form|receipt|card|certificate)|print\s*receipt)\b|(ಅಪ್‌ಲೋಡ್|ದಾಖಲೆ|ಪ್ರಮಾಣಪತ್ರ|अपलोड|दस्तावेज़|பதிவேற்றம்|అప్‌లోడ్)/i
    },
    {
      category: 'Track',
      priority: 'high',
      score: 84,
      pattern:
        /\b(track\s*(status|application)?|check\s*status|application\s*status|view\s*status|status|my\s*applications?|dashboard|grievance|history)\b|(ಸ್ಥಿತಿ|ಟ್ರ್ಯಾಕ್|स्थिति|ट्रैक|நிலை|స్థితి)/i
    },
    {
      category: 'Account',
      priority: 'medium',
      score: 68,
      pattern:
        /\b(log\s*in|sign\s*in|sign\s*up|create\s*account|send\s*otp|get\s*otp|verify\s*otp|otp|forgot\s*password|applicant\s*login|citizen\s*login|existing\s*user|new\s*user)\b|(ಲಾಗಿನ್|लॉगिन|உள்நுழை|లాగిన్)/i
    },
    {
      category: 'Info',
      priority: 'low',
      score: 48,
      pattern:
        /\b(eligibility|instructions?|guidelines?|checklist|required\s*docs?|requirements?|faq|help|download|services?|forms?)\b|(ಸಹಾಯ|ಸೇವೆಗಳು|मदद|सेवाएं|உதவி|సహాయం)/i
    }
  ];

  const NOISE_ACTION_PATTERN =
    /^(skip to (main )?content|close|×|x|menu|toggle navigation|cookie|accept cookies|facebook|twitter|instagram|youtube|linkedin|a\+|a-|a)$/i;

  const SEARCH_PATTERN =
    /\b(search(\s+for)?(\s+services?)?|search\s+bar|search\s+box|search\s+here|find\s+services?|keyword|filter\s+services?)\b|(ಹುಡುಕಿ|खोजें|தேடு|శోధించండి)/i;

  function isSearchElement(el, text = '') {
    if (!el) return false;
    const tag = el.tagName?.toLowerCase() || '';
    const type = tag === 'input' ? (el.type || '').toLowerCase() : '';
    if (type === 'search') return true;
    if ((el.getAttribute?.('role') || '').toLowerCase() === 'searchbox') return true;
    if (el.closest?.('form[role="search"], [role="search"], .search-bar, .search-box, .searchbox')) {
      return true;
    }
    const meta = [
      text,
      el.getAttribute?.('placeholder') || '',
      el.getAttribute?.('aria-label') || '',
      el.getAttribute?.('name') || '',
      el.id || '',
      el.getAttribute?.('title') || ''
    ].join(' ');
    if (SEARCH_PATTERN.test(meta)) return true;
    return false;
  }

  function getActionText(el) {
    const tag = el.tagName.toLowerCase();
    let text = '';
    if (tag === 'input') {
      text = el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '';
    } else {
      text =
        el.innerText ||
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        el.textContent ||
        '';
      if (!cleanText(text)) {
        const img = el.querySelector('img[alt]');
        if (img) text = img.getAttribute('alt') || '';
      }
    }
    return cleanText(text, 80);
  }

  const SUBMIT_TEXT_PATTERN =
    /^(final\s+)?(submit(\s+(application|form|details|request|now))?|save\s*(&|and)\s*(submit|next|continue|proceed)|confirm\s*(&|and)\s*(submit|proceed)|proceed\s*to\s*(pay|submit))$/i;

  const PROGRESSION_SAVE_PATTERN =
    /\b(save\s*(&|and)\s*(next|continue|proceed|submit))\b/i;

  const UTILITY_ACTION_PATTERN =
    /\b(save\s*(as\s*)?draft|save\s*progress|save\s*form|print(\s*(form|page|application|receipt))?|download\s*draft|export\s*pdf|^save$)\b/i;

  const NAV_HOME_PATTERN =
    /^(home|homepage|main\s*page|back\s*to\s*home|go\s*home)$/i;

  function isNavHomeElement(el, text) {
    const cleaned = cleanText(text, 60);
    if (NAV_HOME_PATTERN.test(cleaned)) return true;
    if (el.closest?.('nav[aria-label*="breadcrumb" i], .breadcrumb, [itemtype*="BreadcrumbList"]')) {
      if (/\bhome\b/i.test(cleaned)) return true;
    }
    return false;
  }

  function isUtilityAction(text) {
    const cleaned = cleanText(text, 60);
    if (PROGRESSION_SAVE_PATTERN.test(cleaned)) return false;
    return UTILITY_ACTION_PATTERN.test(cleaned);
  }

  function classifyAction(el, text) {
    const tag = el.tagName.toLowerCase();
    const inputType = tag === 'input' ? (el.type || '').toLowerCase() : '';
    const isUtility = isUtilityAction(text);
    const isNavHome = isNavHomeElement(el, text);
    const isSubmit =
      !isUtility &&
      (inputType === 'submit' ||
        (tag === 'button' && ((el.getAttribute('type') || '').toLowerCase() === 'submit')) ||
        SUBMIT_TEXT_PATTERN.test(cleanText(text, 60)));

    let category = 'Action';
    let priority = 'low';
    let score = 20;

    for (const rule of ACTION_RULES) {
      if (rule.pattern.test(text)) {
        category = rule.category;
        priority = rule.priority;
        score = rule.score;
        break;
      }
    }

    // Structural boosts
    if (tag === 'button' || inputType === 'submit' || inputType === 'button' || el.getAttribute('role') === 'button') {
      score += 14;
    }
    if (el.closest('main, [role="main"], form, .content, #content, #main')) {
      score += 10;
    }
    if (isSubmit) {
      score += 8;
    }

    // Downrank tiny footer/social links
    if (el.closest('footer')) {
      score -= 12;
    }

    return { category, priority, score, isSubmit, isUtility, isNavHome };
  }

  // ---------------------------------------------------------------------------
  // Foreground Modal / Dialog Detection (universal, zero hardcoding)
  // When a Login/Sign-Up popup modal is open over a page, scan the modal first
  // so WayDoc never highlights buttons trapped underneath the overlay.
  // ---------------------------------------------------------------------------
  function findActiveModalRoot() {
    const candidates = Array.from(
      document.querySelectorAll(
        '[role="dialog"], [aria-modal="true"], dialog[open], .modal.show, .modal.in, .ReactModal__Content, .MuiDialog-paper, .ant-modal-content, .p-dialog'
      )
    );
    let best = null;
    let bestScore = 0;

    for (const el of candidates) {
      if (isOwnOverlay(el) || !isVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 180 || r.height < 120) continue;
      const interactiveCount = el.querySelectorAll(
        'input:not([type="hidden"]), select, textarea, button, a[href]'
      ).length;
      if (interactiveCount < 1) continue;
      const style = window.getComputedStyle(el);
      const z = parseInt(style.zIndex || '0', 10) || 0;
      const score = z * 10 + interactiveCount * 5;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }

    if (best) return best;

    // Fallback: detect centered fixed/high-z-index auth/popup overlays without ARIA roles
    const allDivs = document.querySelectorAll('div, section, form');
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    for (const el of allDivs) {
      if (isOwnOverlay(el)) continue;
      const style = window.getComputedStyle(el);
      if (style.position !== 'fixed' || style.display === 'none' || style.visibility === 'hidden') {
        continue;
      }
      const z = parseInt(style.zIndex || '0', 10) || 0;
      if (z < 50) continue;
      const r = el.getBoundingClientRect();
      // Must look like a centered modal card (not full-screen wrapper or thin navbar)
      const isCardSized = r.width >= 240 && r.width <= vw * 0.9 && r.height >= 160 && r.height <= vh * 0.92;
      if (!isCardSized) continue;
      const inputs = el.querySelectorAll('input:not([type="hidden"]), select, textarea, button').length;
      if (inputs < 2) continue;
      if (z > bestScore) {
        bestScore = z;
        best = el;
      }
    }
    return best;
  }

  function extractActions(scanRoot = document) {
    actionElements.clear();
    const selector = [
      'a[href]',
      'button',
      '[role="button"]',
      '[role="link"]',
      '[role="tab"]',
      '[role="menuitem"]',
      '[data-toggle="tab"]',
      '[data-bs-toggle="tab"]',
      '[onclick]',
      'input[type="submit"]',
      'input[type="button"]',
      'input[type="reset"]'
    ].join(',');

    const candidates = Array.from(scanRoot.querySelectorAll(selector));
    const seen = new Map();

    for (const el of candidates) {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      if (!isVisible(el)) continue;

      const text = getActionText(el);
      if (!text || text.length < 2) continue;
      if (NOISE_ACTION_PATTERN.test(text)) continue;

      // Skip site search buttons so WayDoc never tells users to "use the search bar"
      const isSearch = isSearchElement(el, text);
      if (isSearch) continue;

      const hrefAttr = el.tagName.toLowerCase() === 'a' ? el.getAttribute('href') || '' : '';
      const lowerHref = hrefAttr.toLowerCase();
      if (lowerHref.startsWith('mailto:') || lowerHref.startsWith('tel:')) continue;

      const { category, priority, score, isSubmit, isUtility, isNavHome } = classifyAction(el, text);

      const dedupeKey = `${text.toLowerCase()}|${category}`;
      const existing = seen.get(dedupeKey);
      if (existing && existing.score >= score) {
        continue;
      }

      const item = {
        el,
        text,
        tag: el.tagName.toLowerCase(),
        category,
        priority,
        score,
        isSubmit,
        isUtility,
        isNavHome,
        isSearch: false,
        href: hrefAttr && !lowerHref.startsWith('javascript:') ? hrefAttr.slice(0, 120) : '',
        selector: buildUniqueSelector(el)
      };

      seen.set(dedupeKey, item);
    }

    // Keep top 75 best actions, THEN sort by actual page vertical/horizontal position (top-to-bottom order!)
    const unique = Array.from(seen.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 75)
      .sort((a, b) => {
        const ra = a.el.getBoundingClientRect();
        const rb = b.el.getBoundingClientRect();
        const topDiff = (ra.top + window.scrollY) - (rb.top + window.scrollY);
        if (Math.abs(topDiff) > 24) return topDiff;
        return (ra.left + window.scrollX) - (rb.left + window.scrollX);
      });

    return unique.map((item, idx) => {
      actionElements.set(idx, item.el);
      const r = item.el.getBoundingClientRect();
      return {
        index: idx,
        text: item.text,
        tag: item.tag,
        category: item.category,
        priority: item.priority,
        isSubmit: item.isSubmit,
        isUtility: Boolean(item.isUtility),
        isNavHome: Boolean(item.isNavHome),
        isSearch: false,
        href: item.href,
        selector: item.selector,
        y: Math.round(r.top + window.scrollY),
        x: Math.round(r.left + window.scrollX)
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Headings extraction
  // ---------------------------------------------------------------------------
  function extractHeadings() {
    const nodes = Array.from(document.querySelectorAll('h1, h2, h3'));
    const headings = [];
    const seen = new Set();

    for (const node of nodes) {
      if (!isVisible(node)) continue;
      const text = cleanText(node.innerText || node.textContent, 110);
      if (!text || text.length < 2) continue;
      const key = `${node.tagName}:${text.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      headings.push({
        level: node.tagName.toLowerCase(),
        text
      });

      if (headings.length >= 16) break;
    }

    return headings;
  }

  // ---------------------------------------------------------------------------
  // Form field label resolution & extraction
  // ---------------------------------------------------------------------------
  function humanizeIdentifier(raw) {
    if (!raw) return '';
    return cleanText(
      raw
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[_.$[\]-]+/g, ' ')
        .replace(/\b(ctl\d+|txt|ddl|inp|fld|field|input|form)\b/gi, ' ')
        .replace(/\s{2,}/g, ' '),
      80
    );
  }

  function extractTextWithoutControls(container) {
    if (!container) return '';
    const clone = container.cloneNode(true);
    clone
      .querySelectorAll('input, select, textarea, button, script, style, .error, .invalid-feedback')
      .forEach((child) => child.remove());
    return cleanText(clone.textContent, 90);
  }

  function resolveFieldLabel(el) {
    // 1. Explicit <label for="id">
    if (el.id) {
      const explicitLabels = document.querySelectorAll(`label[for="${safeCssEscape(el.id)}"]`);
      if (explicitLabels.length > 0) {
        const joined = Array.from(explicitLabels)
          .map((lbl) => cleanText(lbl.innerText || lbl.textContent, 90))
          .filter(Boolean)
          .join(' ');
        if (joined) return joined;
      }
    }

    // 2. Wrapping <label>
    const wrappingLabel = el.closest('label');
    if (wrappingLabel) {
      const text = extractTextWithoutControls(wrappingLabel);
      if (text) return text;
    }

    // 3. aria-labelledby
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id))
        .filter(Boolean)
        .map((node) => cleanText(node.innerText || node.textContent, 80))
        .filter(Boolean);
      if (parts.length > 0) return parts.join(' ');
    }

    // 4. aria-label
    const ariaLabel = cleanText(el.getAttribute('aria-label'), 90);
    if (ariaLabel) return ariaLabel;

    // 5. Previous sibling / table cell label (allow real labels like "Select PAN Application Type*",
    //    only skip bare placeholder words like "Select" / "Choose" / "--Select--")
    const prev = el.previousElementSibling;
    if (prev && /^(LABEL|SPAN|DIV|STRONG|B|P|DT)$/i.test(prev.tagName)) {
      const prevText = cleanText(prev.innerText || prev.textContent, 80);
      const isBarePlaceholder = /^(--\s*)?(select|choose|please\s+select|enter)(\s*\.{0,3}|\s*-*)$/i.test(prevText);
      if (prevText && prevText.length <= 80 && !isBarePlaceholder) {
        return prevText;
      }
    }

    const td = el.closest('td');
    if (td && td.previousElementSibling) {
      const prevCell = td.previousElementSibling;
      const cellText = cleanText(prevCell.innerText || prevCell.textContent, 80);
      if (cellText && cellText.length <= 80 && !prevCell.querySelector('input, select, textarea')) {
        return cellText;
      }
    }

    // 6. Field wrapper label element
    const group = el.closest('.form-group, .field, .form-field, .input-group, .mb-3, .col, .row > div');
    if (group) {
      const labelEl = group.querySelector('label, .form-label, .control-label, .field-label');
      if (labelEl && !labelEl.contains(el)) {
        const grpText = cleanText(labelEl.innerText || labelEl.textContent, 80);
        if (grpText) return grpText;
      }
    }

    // 7. Placeholder / title / humanized name or id
    const placeholder = cleanText(el.getAttribute('placeholder'), 80);
    if (placeholder) return placeholder;

    const title = cleanText(el.getAttribute('title'), 80);
    if (title) return title;

    return humanizeIdentifier(el.getAttribute('name') || el.id || '') || 'Untitled field';
  }

  function isSelectPlaceholderOption(option) {
    if (!option) return true;
    const val = (option.value || '').trim().toLowerCase();
    const txt = (option.text || '').trim().toLowerCase();
    if (val === '' || val === '-1' || (val === '0' && /^[-–—=*\s]*(select|choose|please)/i.test(txt))) {
      return true;
    }
    if (/^[-–—=*\s]*(select|choose|please\s+select|pick|none)\b/i.test(txt)) {
      return true;
    }
    if (/^[-–—=*\s.]+$/.test(txt)) {
      return true;
    }
    return false;
  }

  function isSensitiveField(metaText, inputType) {
    if (inputType === 'password') return true;
    // Match OTP / captcha / security credentials, while NOT flagging "PIN code" / "postal PIN"
    const isPostalPin = /\b(pin\s*code|pincode|postal|zip|post\s*code)\b/i.test(metaText);
    if (/\b(captcha|security\s*code|verification\s*code|otp|one[\s-]?time[\s-]?password|password|passcode|cvv|cvc|card\s*number|mpin|tpin|upi\s*pin|atm\s*pin|secret)\b/i.test(metaText)) {
      return true;
    }
    if (!isPostalPin && /\bpin\b/i.test(metaText) && /\b(login|auth|bank|debit|credit|enter\s+pin|your\s+pin|new\s+pin)\b/i.test(metaText)) {
      return true;
    }
    return false;
  }

  function getOptionLabelForInput(input) {
    if (input.id) {
      const lbl = document.querySelector(`label[for="${safeCssEscape(input.id)}"]`);
      if (lbl) return cleanText(lbl.innerText || lbl.textContent, 50);
    }
    const parentLabel = input.closest('label');
    if (parentLabel) {
      const txt = extractTextWithoutControls(parentLabel);
      if (txt) return txt;
    }
    const next = input.nextSibling;
    if (next && next.nodeType === 3 && cleanText(next.textContent)) {
      return cleanText(next.textContent, 50);
    }
    if (input.nextElementSibling && /^(LABEL|SPAN)$/i.test(input.nextElementSibling.tagName)) {
      return cleanText(input.nextElementSibling.innerText || input.nextElementSibling.textContent, 50);
    }
    return cleanText(input.value || '', 50);
  }

  function findVisibleControlProxy(el) {
    if (!el) return null;
    const tag = el.tagName?.toLowerCase() || '';
    const inputType = tag === 'input' ? (el.type || '').toLowerCase() : '';

    // Styled checkboxes / radios often hide the <input> while showing the <label>
    if (inputType === 'checkbox' || inputType === 'radio') {
      if (el.id) {
        const lbl = document.querySelector(`label[for="${safeCssEscape(el.id)}"]`);
        if (lbl && isVisible(lbl)) return lbl;
      }
      const parentLbl = el.closest('label');
      if (parentLbl && isVisible(parentLbl)) return parentLbl;
    }

    // Select2 / Chosen / PrimeNG / Angular / Bootstrap wrappers hide the native <select> and render a sibling/parent container
    if (tag === 'select') {
      const sibling = el.nextElementSibling;
      if (sibling && isVisible(sibling)) {
        const sel = sibling.matches('.select2, .select2-container, .chosen-container, .bootstrap-select, .p-dropdown, .ng-select-container')
          ? sibling.querySelector('.select2-selection, .chosen-single, button.dropdown-toggle, [role="combobox"]') || sibling
          : sibling.matches('.select2-selection, .chosen-single, [role="combobox"], button.dropdown-toggle')
            ? sibling
            : null;
        if (sel && isVisible(sel)) return sel;
      }
      if (el.parentElement) {
        const combo = el.parentElement.querySelector('.select2-selection, .chosen-single, .p-dropdown-label, .ng-select-container, [role="combobox"], button.dropdown-toggle');
        if (combo && combo !== el && isVisible(combo)) return combo;
        if (isVisible(el.parentElement) && /select|dropdown/i.test(el.parentElement.className || '')) {
          return el.parentElement;
        }
      }
    }
    return null;
  }

  function findCommonGroupContainer(groupInputs) {
    if (!Array.isArray(groupInputs) || groupInputs.length === 0) return null;
    if (groupInputs.length === 1) {
      return (
        groupInputs[0].closest('fieldset, .form-group, .field, .form-field, tr, li, label') ||
        groupInputs[0].parentElement ||
        groupInputs[0]
      );
    }

    // Walk up from first input to find the Lowest Common Ancestor containing ALL group inputs
    let node = groupInputs[0].parentElement;
    while (node && node !== document.body && node !== document.documentElement) {
      const containsAll = groupInputs.every((inp) => node.contains(inp));
      if (containsAll) {
        // Avoid accidentally selecting a massive page wrapper or entire <form>
        const tag = node.tagName.toLowerCase();
        const r = node.getBoundingClientRect();
        const isPageHuge =
          tag === 'form' ||
          tag === 'main' ||
          (r.height > window.innerHeight * 0.85 && node.querySelectorAll('input[type="text"], input[type="email"], select').length > 2);
        if (!isPageHuge) {
          return node;
        }
        break;
      }
      node = node.parentElement;
    }

    // Fallback: tight parent of first radio input
    return (
      groupInputs[0].closest('fieldset, .form-group, .field, .form-field') ||
      groupInputs[0].parentElement ||
      groupInputs[0]
    );
  }

  function findGroupHeadingLabel(container, firstEl) {
    if (container) {
      // 1. Explicit <legend> inside <fieldset>
      const legend = container.querySelector('legend');
      if (legend) {
        const txt = cleanText(legend.innerText || legend.textContent, 110);
        if (txt) return txt;
      }

      // 2. Walk UP from container (and its preceding siblings) to find the closest real heading/label
      //    sitting directly ABOVE the radio group (NEVER a promo heading nested inside the middle!)
      let cursor = container;
      let upDepth = 0;
      while (cursor && cursor !== document.body && cursor !== document.documentElement && upDepth < 3) {
        let prev = cursor.previousElementSibling;
        let siblingSteps = 0;
        while (prev && siblingSteps < 3) {
          if (!prev.querySelector('input, select, textarea') && !/^(SCRIPT|STYLE)$/i.test(prev.tagName)) {
            const raw = cleanText(prev.innerText || prev.textContent, 110);
            if (raw && raw.length >= 4 && raw.length <= 110) {
              // Prefer concise headings/questions/labels over long disclaimer paragraphs
              const isHeadingTag = /^(H1|H2|H3|H4|H5|H6|LABEL|STRONG|B)$/i.test(prev.tagName);
              const isShortLabel = raw.length <= 85 || /\?$/.test(raw);
              if (isHeadingTag || isShortLabel) {
                return raw;
              }
            }
          }
          prev = prev.previousElementSibling;
          siblingSteps += 1;
        }
        cursor = cursor.parentElement;
        upDepth += 1;
      }

      // 3. Only if nothing sits above: check text/label appearing inside container STRICTLY BEFORE first radio!
      if (firstEl) {
        const innerCandidates = Array.from(
          container.querySelectorAll('h1, h2, h3, h4, h5, h6, .form-label, .control-label, .section-title, .heading, label, strong')
        );
        for (const cand of innerCandidates) {
          if (cand.contains(firstEl) || cand.querySelector('input[type="radio"]')) continue;
          const pos = cand.compareDocumentPosition(firstEl);
          // Bit 4 = DOCUMENT_POSITION_FOLLOWING (firstEl comes AFTER cand!)
          if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
            const txt = cleanText(cand.innerText || cand.textContent, 110);
            if (txt && txt.length >= 4 && txt.length <= 110) {
              return txt;
            }
          }
        }
      }
    }

    if (firstEl) {
      const td = firstEl.closest('td');
      if (td && td.previousElementSibling) {
        const txt = cleanText(
          td.previousElementSibling.innerText || td.previousElementSibling.textContent,
          90
        );
        if (txt) return txt;
      }
      return humanizeIdentifier(firstEl.name) || 'Choose an option';
    }
    return 'Choose an option';
  }

  function extractFormFields(scanRoot = document) {
    fieldElements.clear();

    const controls = Array.from(
      scanRoot.querySelectorAll(
        'input, select, textarea, [role="combobox"], [role="checkbox"], mat-select, p-dropdown, ng-select, button[aria-haspopup="listbox"], button[data-bs-toggle="dropdown"], button[data-toggle="dropdown"], .select2-selection, .chosen-single'
      )
    );
    const fields = [];
    const processedRadioGroups = new Set();
    const seenVisualElements = new Set();

    for (const el of controls) {
      const tag = el.tagName.toLowerCase();
      const role = (el.getAttribute('role') || '').toLowerCase();
      const isCustomDropdown =
        tag === 'mat-select' ||
        tag === 'p-dropdown' ||
        tag === 'ng-select' ||
        role === 'combobox' ||
        (tag === 'button' &&
          (el.getAttribute('aria-haspopup') === 'listbox' ||
            el.getAttribute('data-bs-toggle') === 'dropdown' ||
            el.getAttribute('data-toggle') === 'dropdown')) ||
        el.classList.contains('select2-selection') ||
        el.classList.contains('chosen-single');
      const isCustomCheckbox = role === 'checkbox' && tag !== 'input';

      const inputType = isCustomDropdown
        ? 'select-one'
        : isCustomCheckbox
          ? 'checkbox'
          : tag === 'input'
            ? (el.type || 'text').toLowerCase()
            : tag;

      if (
        (!isCustomDropdown && !isCustomCheckbox && ['hidden', 'submit', 'button', 'reset', 'image'].includes(inputType)) ||
        el.disabled
      ) {
        continue;
      }

      // Use visible visual proxy when a native <select> or checkbox is styled/hidden by a UI library
      let visualEl = el;
      if (!isVisible(el)) {
        const proxy = findVisibleControlProxy(el);
        if (!proxy) continue;
        visualEl = proxy;
      }

      if (seenVisualElements.has(visualEl)) continue;
      seenVisualElements.add(visualEl);

      // Group ALL radio buttons sharing the same name into ONE section box!
      if (inputType === 'radio' && el.name) {
        const groupKey = `${el.form ? el.form.id || el.form.action || 'f' : 'doc'}::${el.name}`;
        if (processedRadioGroups.has(groupKey)) continue;
        processedRadioGroups.add(groupKey);

        const groupInputs = Array.from(
          (el.form || scanRoot).querySelectorAll(
            `input[type="radio"][name="${safeCssEscape(el.name)}"]`
          )
        ).filter((r) => !r.disabled && (isVisible(r) || Boolean(findVisibleControlProxy(r))));

        if (groupInputs.length === 0) continue;
        const lcaContainer = findCommonGroupContainer(groupInputs) || el.parentElement || el;
        const groupLabel = findGroupHeadingLabel(lcaContainer, el);

        const options = groupInputs.map((r) => ({
          value: r.value || '',
          text: getOptionLabelForInput(r) || r.value || ''
        }));

        const checked = groupInputs.find((r) => r.checked);
        const currentValue = checked
          ? getOptionLabelForInput(checked) || checked.value || 'Selected'
          : '';

        const r = lcaContainer.getBoundingClientRect();
        const entryObj = {
          type: 'radio-group',
          inputs: groupInputs,
          container: lcaContainer
        };

        fields.push({
          _ref: entryObj,
          tag: lcaContainer.tagName.toLowerCase(),
          type: 'radio',
          name: el.name || '',
          id: lcaContainer.id || el.id || '',
          placeholder: '',
          label: groupLabel,
          autocomplete: '',
          required:
            groupInputs.some((r) => r.required || r.getAttribute('aria-required') === 'true') ||
            /\*/.test(groupLabel),
          value: currentValue,
          filled: Boolean(checked),
          options,
          selector: buildUniqueSelector(lcaContainer),
          readOnly: false,
          isFile: false,
          isSensitive: false,
          isLanguage: false,
          isSearch: false,
          y: Math.round(r.top + window.scrollY),
          x: Math.round(r.left + window.scrollX),
          bottomY: Math.round(r.bottom + window.scrollY)
        });
        continue;
      }

      const rawLabel = resolveFieldLabel(el);
      const label = rawLabel.replace(/\s*\*\s*$/, '').trim() || rawLabel;
      const metaText = `${label} ${el.name || ''} ${el.id || ''} ${el.getAttribute('placeholder') || ''}`;
      const isFile = inputType === 'file';
      const isSensitive = isSensitiveField(metaText, inputType);
      let isLanguage =
        tag === 'select' &&
        (/\b(lang|language|translate|bhasha|locale|goog-te-combo)\b|(ಭಾಷೆ|भाषा|மொழி|భాష)/i.test(metaText) ||
          Boolean(el.closest('#google_translate_element, .goog-te-gadget, .language-switcher, .lang-switch')));
      // Also detect language dropdowns universally by inspecting option labels (2+ known languages)
      if (tag === 'select' && !isLanguage) {
        const optTexts = Array.from(el.options || []).slice(0, 20).map((o) => (o.text || '').trim());
        const langNameHits = optTexts.filter((t) =>
          /^(english|hindi|kannada|tamil|telugu|malayalam|marathi|gujarati|bengali|punjabi|odia|urdu|español|français|deutsch|ಕನ್ನಡ|हिन्दी|हिंदी|தமிழ்|తెలుగు|മലയാളം|বাংলা|मराठी|ગુજરાતી|ਪੰਜਾਬੀ)$/i.test(t)
        ).length;
        if (langNameHits >= 2) isLanguage = true;
      }
      const isSearch = isSearchElement(el, rawLabel);

      let value = '';
      let filled = false;
      let options = [];

      if (tag === 'select') {
        const selectOpts = Array.from(el.options || []);
        options = selectOpts.slice(0, 80).map((opt) => ({
          value: opt.value,
          text: cleanText(opt.text, 70)
        }));
        const selectedOpt = selectOpts[el.selectedIndex];
        if (selectedOpt && !isSelectPlaceholderOption(selectedOpt)) {
          value = cleanText(selectedOpt.text || selectedOpt.value, 80);
          filled = true;
        }
      } else if (isCustomDropdown) {
        const txt = cleanText(visualEl.innerText || visualEl.textContent || '', 70);
        if (txt && !/^[-–—=*\s]*(select|choose|please\s+select|pick|none)\b/i.test(txt) && !/^[-–—=*\s.]+$/.test(txt)) {
          value = txt;
          filled = true;
        }
      } else if (isCustomCheckbox) {
        filled = el.getAttribute('aria-checked') === 'true';
        value = filled ? 'Checked' : '';
      } else if (inputType === 'checkbox') {
        filled = !!el.checked;
        value = el.checked ? 'Checked' : '';
      } else if (isSensitive) {
        filled = Boolean(el.value && el.value.trim().length > 0);
        value = filled ? '••••••••' : '';
      } else if (isFile) {
        filled = Boolean(el.files && el.files.length > 0);
        value = filled ? cleanText(el.files[0].name, 60) : '';
      } else {
        value = cleanText(el.value || '', 120);
        filled = value.length > 0;
      }

      const required =
        Boolean(el.required) ||
        el.getAttribute('aria-required') === 'true' ||
        /\*/.test(rawLabel);

      const isTextLikeControl =
        (tag === 'input' && !['radio', 'checkbox', 'file'].includes(inputType)) ||
        tag === 'textarea';
      const rawVal = isTextLikeControl ? String(el.value || '').trim() : '';
      const isMaskedReadOnly = Boolean(
        isTextLikeControl &&
          (el.readOnly ||
            el.getAttribute('aria-readonly') === 'true' ||
            (rawVal.length >= 4 && /^[X*•#\-]+$/i.test(rawVal)))
      );

      const fr = visualEl.getBoundingClientRect();

      fields.push({
        _ref: visualEl,
        tag,
        type: tag === 'select' || isCustomDropdown ? 'select-one' : inputType,
        name: el.getAttribute('name') || '',
        id: el.id || '',
        placeholder: cleanText(el.getAttribute('placeholder') || '', 80),
        label,
        autocomplete: (el.getAttribute('autocomplete') || '').toLowerCase(),
        required,
        value,
        filled,
        options,
        selector: buildUniqueSelector(visualEl),
        readOnly: isMaskedReadOnly,
        isMasked: isMaskedReadOnly,
        isFile,
        isSensitive,
        isLanguage,
        isSearch,
        isCustom: isCustomDropdown || isCustomCheckbox,
        y: Math.round(fr.top + window.scrollY),
        x: Math.round(fr.left + window.scrollX)
      });

      if (fields.length >= 100) break;
    }

    // Detect visible CAPTCHA verification widgets (reCAPTCHA, hCaptcha, Turnstile) so WayDoc
    // reminds the user to complete them manually — never bypasses or automates them!
    const captchaNodes = Array.from(
      scanRoot.querySelectorAll(
        '.g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey], iframe[title*="reCAPTCHA" i], iframe[title*="hCaptcha" i], iframe[title*="challenge" i], iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], iframe[src*="turnstile" i]'
      )
    );
    const seenCaptchaRoots = new Set();
    for (const cNode of captchaNodes) {
      if (!isVisible(cNode)) continue;
      const rootContainer =
        cNode.closest('.g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]') || cNode;
      if (seenCaptchaRoots.has(rootContainer)) continue;
      const cr = rootContainer.getBoundingClientRect();
      // Skip hidden/tiny badge iframes while catching real visible challenge checkboxes (e.g. 304x78)
      if (cr.width < 100 || cr.height < 40) continue;
      // Ignore floating invisible reCAPTCHA bottom-right badges
      if (
        cNode.tagName.toLowerCase() === 'iframe' &&
        /invisible|badge/i.test(`${cNode.getAttribute('src') || ''} ${cNode.className || ''}`)
      ) {
        continue;
      }
      seenCaptchaRoots.add(rootContainer);
      fields.push({
        _ref: rootContainer,
        tag: rootContainer.tagName.toLowerCase(),
        type: 'captcha',
        name: '',
        id: rootContainer.id || '',
        placeholder: '',
        label: "Complete verification ('I'm not a robot' / CAPTCHA)",
        autocomplete: '',
        required: true,
        value: '',
        filled: false,
        options: [],
        selector: buildUniqueSelector(rootContainer),
        readOnly: false,
        isMasked: false,
        isFile: false,
        isSensitive: true,
        isLanguage: false,
        isSearch: false,
        isCaptcha: true,
        y: Math.round(cr.top + window.scrollY),
        x: Math.round(cr.left + window.scrollX)
      });
    }

    // Sort all fields strictly by visual top-to-bottom, left-to-right page order
    fields.sort((a, b) => {
      if (Math.abs(a.y - b.y) > 20) return a.y - b.y;
      return a.x - b.x;
    });

    fieldElements.clear();
    return fields.map((item, idx) => {
      fieldElements.set(idx, item._ref);
      const { _ref, ...clean } = item;
      return { index: idx, ...clean };
    });
  }

  // ---------------------------------------------------------------------------
  // Website language detection (HTML lang + Unicode script analysis)
  // ---------------------------------------------------------------------------
  const LANGUAGE_TABLE = {
    en: { name: 'English', nativeName: 'English' },
    kn: { name: 'Kannada', nativeName: 'ಕನ್ನಡ' },
    hi: { name: 'Hindi', nativeName: 'हिन्दी' },
    mr: { name: 'Marathi', nativeName: 'मराठी' },
    ta: { name: 'Tamil', nativeName: 'தமிழ்' },
    te: { name: 'Telugu', nativeName: 'తెలుగు' },
    ml: { name: 'Malayalam', nativeName: 'മലയാളം' },
    bn: { name: 'Bengali', nativeName: 'বাংলা' },
    gu: { name: 'Gujarati', nativeName: 'ગુજરાતી' },
    pa: { name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ' },
    or: { name: 'Odia', nativeName: 'ଓଡ଼ିଆ' },
    ur: { name: 'Urdu', nativeName: 'اردو' },
    es: { name: 'Spanish', nativeName: 'Español' },
    fr: { name: 'French', nativeName: 'Français' },
    de: { name: 'German', nativeName: 'Deutsch' }
  };

  const SCRIPT_RANGES = [
    { code: 'kn', regex: /[\u0C80-\u0CFF]/g }, // Kannada
    { code: 'hi', regex: /[\u0900-\u097F]/g }, // Devanagari (Hindi / Marathi)
    { code: 'ta', regex: /[\u0B80-\u0BFF]/g }, // Tamil
    { code: 'te', regex: /[\u0C00-\u0C7F]/g }, // Telugu
    { code: 'ml', regex: /[\u0D00-\u0D7F]/g }, // Malayalam
    { code: 'bn', regex: /[\u0980-\u09FF]/g }, // Bengali
    { code: 'gu', regex: /[\u0A80-\u0AFF]/g }, // Gujarati
    { code: 'pa', regex: /[\u0A00-\u0A7F]/g }, // Gurmukhi (Punjabi)
    { code: 'or', regex: /[\u0B00-\u0B7F]/g }, // Odia
    { code: 'ur', regex: /[\u0600-\u06FF]/g }  // Arabic/Urdu
  ];

  function detectPageLanguage() {
    const htmlLangRaw = (
      document.documentElement?.getAttribute('lang') ||
      document.querySelector('meta[http-equiv="content-language"]')?.getAttribute('content') ||
      ''
    )
      .toLowerCase()
      .trim();

    const htmlCode = htmlLangRaw.split(/[-_,\s]/)[0];

    // Sample visible text (headings + body) because many govt sites keep lang="en" even on Kannada/Hindi pages!
    const headingText = Array.from(document.querySelectorAll('h1, h2, h3, nav a, button'))
      .slice(0, 40)
      .map((el) => el.innerText || '')
      .join(' ');
    const bodyText = (document.body?.innerText || '').slice(0, 3200);
    const sample = `${headingText} ${bodyText}`;

    const latinCount = (sample.match(/[A-Za-z]/g) || []).length;
    let bestScript = { code: 'en', count: 0 };

    for (const entry of SCRIPT_RANGES) {
      const count = (sample.match(entry.regex) || []).length;
      if (count > bestScript.count) {
        bestScript = { code: entry.code, count };
      }
    }

    // Distinguish Marathi vs Hindi if Devanagari wins and html lang indicates mr
    if (bestScript.code === 'hi' && htmlCode === 'mr') {
      bestScript.code = 'mr';
    }

    const totalLetters = latinCount + bestScript.count;
    // Strong script presence (even 18%+ or >= 25 characters in Indian script) wins over stale lang="en"
    if (bestScript.count >= 25 && bestScript.count / Math.max(1, totalLetters) >= 0.14) {
      const info = LANGUAGE_TABLE[bestScript.code] || { name: bestScript.code, nativeName: bestScript.code };
      return {
        code: bestScript.code,
        name: info.name,
        nativeName: info.nativeName,
        source: 'script'
      };
    }

    if (htmlCode && LANGUAGE_TABLE[htmlCode]) {
      const info = LANGUAGE_TABLE[htmlCode];
      return {
        code: htmlCode,
        name: info.name,
        nativeName: info.nativeName,
        source: 'html-lang'
      };
    }

    return {
      code: 'en',
      name: 'English',
      nativeName: 'English',
      source: 'default'
    };
  }

  function extractLanguageSwitchers(actions, fields) {
    const switchers = [];
    for (const a of actions) {
      if (a.category === 'Language') {
        switchers.push({
          targetType: 'action',
          targetIndex: a.index,
          text: a.text
        });
      }
    }
    for (const f of fields) {
      if (f.isLanguage) {
        switchers.push({
          targetType: 'field',
          targetIndex: f.index,
          text: f.label || 'Language selector'
        });
      }
    }
    return switchers.slice(0, 10);
  }

  // ---------------------------------------------------------------------------
  // Full page snapshot (modal-aware!)
  // ---------------------------------------------------------------------------
  function scanCurrentPage() {
    clearSpotlight();
    const modalRoot = findActiveModalRoot();
    const scanRoot = modalRoot || document;
    const language = detectPageLanguage();
    const headings = extractHeadings();
    let actions = extractActions(scanRoot);
    let fields = extractFormFields(scanRoot);

    // If a tiny modal somehow returned nothing useful, fall back to full document
    if (modalRoot && actions.length === 0 && fields.length === 0) {
      actions = extractActions(document);
      fields = extractFormFields(document);
    }

    const languageSwitchers = extractLanguageSwitchers(actions, fields);

    return {
      ok: true,
      snapshot: {
        title: cleanText(document.title || window.location.hostname || 'Untitled page', 120),
        url: window.location.href,
        hostname: window.location.hostname,
        scannedAt: new Date().toISOString(),
        hasActiveModal: Boolean(modalRoot),
        language,
        languageSwitchers,
        headings,
        actions,
        fields,
        stats: {
          headings: headings.length,
          actions: actions.length,
          fields: fields.length,
          filledFields: fields.filter((f) => f.filled).length,
          emptyFields: fields.filter((f) => !f.filled).length
        }
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Safe Auto-Fill (NEVER submits forms)
  // ---------------------------------------------------------------------------
  function setNativeValue(el, value) {
    const tag = el.tagName.toLowerCase();
    const proto =
      tag === 'textarea'
        ? window.HTMLTextAreaElement.prototype
        : tag === 'select'
          ? window.HTMLSelectElement.prototype
          : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  function dispatchFormEvents(el) {
    try {
      el.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
    } catch {
      // Ignore
    }

    try {
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText'
        })
      );
    } catch {
      el.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    }

    el.dispatchEvent(new Event('change', { bubbles: true }));

    try {
      el.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
    } catch {
      // Ignore
    }
  }

  function normalizeMatchString(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  const VALUE_SYNONYMS = {
    male: ['male', 'm', 'man', 'mr', 'boy'],
    female: ['female', 'f', 'woman', 'ms', 'mrs', 'miss', 'girl'],
    other: ['other', 'others', 'o', 'transgender', 'third gender', 'tg', 'non binary']
  };

  function findBestOption(options, rawTargetValue) {
    const target = normalizeMatchString(rawTargetValue);
    if (!target) return null;

    const validOptions = options.filter((opt) => !opt.disabled && !isSelectPlaceholderOption(opt));
    if (validOptions.length === 0) return null;

    // 1. Exact value or text match
    for (const opt of validOptions) {
      if (
        normalizeMatchString(opt.value) === target ||
        normalizeMatchString(opt.text) === target
      ) {
        return opt;
      }
    }

    // 2. Synonym match (especially useful for Gender selects)
    for (const group of Object.values(VALUE_SYNONYMS)) {
      if (group.includes(target)) {
        for (const opt of validOptions) {
          const ov = normalizeMatchString(opt.value);
          const ot = normalizeMatchString(opt.text);
          if (group.includes(ov) || group.includes(ot)) {
            return opt;
          }
        }
      }
    }

    // 3. Careful substring match (for state names like "NCT of Delhi" / "Delhi", "Maharashtra")
    if (target.length >= 3) {
      for (const opt of validOptions) {
        const ot = normalizeMatchString(opt.text);
        if (ot && (ot.includes(target) || (ot.length >= 3 && target.includes(ot)))) {
          return opt;
        }
      }
    }

    return null;
  }

  function formatDateForInput(rawValue, el) {
    const str = String(rawValue || '').trim();
    if (!str) return '';

    // Parse YYYY-MM-DD or DD/MM/YYYY or DD-MM-YYYY
    let yyyy = '';
    let mm = '';
    let dd = '';

    const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    const dmyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);

    if (isoMatch) {
      yyyy = isoMatch[1];
      mm = isoMatch[2].padStart(2, '0');
      dd = isoMatch[3].padStart(2, '0');
    } else if (dmyMatch) {
      dd = dmyMatch[1].padStart(2, '0');
      mm = dmyMatch[2].padStart(2, '0');
      yyyy = dmyMatch[3];
    } else {
      return str;
    }

    if ((el.type || '').toLowerCase() === 'date') {
      return `${yyyy}-${mm}-${dd}`;
    }

    // For text inputs, respect placeholder hint if provided
    const ph = (el.getAttribute('placeholder') || '').toLowerCase();
    if (ph.includes('yyyy-mm-dd') || ph.includes('yyyy/mm/dd')) {
      return `${yyyy}-${mm}-${dd}`;
    }
    if (ph.includes('dd-mm-yyyy')) {
      return `${dd}-${mm}-${yyyy}`;
    }
    if (ph.includes('mm/dd/yyyy')) {
      return `${mm}/${dd}/${yyyy}`;
    }
    return `${dd}/${mm}/${yyyy}`;
  }

  function sanitizeValueForField(value, el, fieldKey) {
    let result = String(value ?? '').trim();
    if (!result) return '';

    if (fieldKey === 'dob') {
      result = formatDateForInput(result, el);
    }

    if (fieldKey === 'mobile') {
      const digitsOnly = result.replace(/\D/g, '');
      const maxLen = Number(el.getAttribute('maxlength') || 0);
      if (maxLen === 10 && digitsOnly.length > 10) {
        result = digitsOnly.slice(-10);
      } else if ((el.type || '').toLowerCase() === 'number') {
        result = digitsOnly;
      }
    }

    if (fieldKey === 'pinCode') {
      const digitsOnly = result.replace(/\D/g, '');
      if (digitsOnly.length >= 4 && ((el.type || '').toLowerCase() === 'number' || Number(el.getAttribute('maxlength')) > 0)) {
        result = digitsOnly;
      }
    }

    const maxLen = Number(el.getAttribute('maxlength') || 0);
    if (maxLen > 0 && result.length > maxLen) {
      result = result.slice(0, maxLen);
    }

    return result;
  }

  function autoFillFields(assignments) {
    if (!Array.isArray(assignments) || assignments.length === 0) {
      return { ok: true, filledIndices: [], skippedIndices: [], errors: [] };
    }

    const filledIndices = [];
    const skippedIndices = [];
    const errors = [];

    for (const item of assignments) {
      const idx = Number(item.index);
      const rawValue = String(item.value ?? '').trim();
      const fieldKey = item.fieldKey || '';

      if (!rawValue) {
        skippedIndices.push({ index: idx, reason: 'Empty profile value' });
        continue;
      }

      const entry = fieldElements.get(idx);
      if (!entry) {
        skippedIndices.push({ index: idx, reason: 'Field no longer found on page' });
        continue;
      }

      try {
        // Radio group handling
        if (entry.type === 'radio-group') {
          const optList = entry.inputs.map((inp) => ({
            el: inp,
            value: inp.value,
            text: getOptionLabelForInput(inp),
            disabled: inp.disabled
          }));
          const best = findBestOption(optList, rawValue);
          if (!best) {
            skippedIndices.push({ index: idx, reason: 'No matching radio option' });
            continue;
          }
          best.el.checked = true;
          best.el.dispatchEvent(new Event('click', { bubbles: true }));
          dispatchFormEvents(best.el);
          filledIndices.push(idx);
          continue;
        }

        const el = entry;
        if (!el.isConnected || !isVisible(el) || el.disabled || el.readOnly) {
          skippedIndices.push({ index: idx, reason: 'Field is hidden or read-only' });
          continue;
        }

        const tag = el.tagName.toLowerCase();
        const type = tag === 'input' ? (el.type || 'text').toLowerCase() : tag;

        // Hard safety guards: never fill files or passwords automatically
        if (type === 'file' || type === 'password' || type === 'checkbox') {
          skippedIndices.push({ index: idx, reason: 'Manual entry required' });
          continue;
        }

        if (tag === 'select') {
          const bestOpt = findBestOption(Array.from(el.options || []), rawValue);
          if (!bestOpt) {
            skippedIndices.push({
              index: idx,
              reason: `No matching dropdown option for "${rawValue}"`
            });
            continue;
          }
          setNativeValue(el, bestOpt.value);
          bestOpt.selected = true;
          dispatchFormEvents(el);
          filledIndices.push(idx);
          continue;
        }

        const finalValue = sanitizeValueForField(rawValue, el, fieldKey);
        if (!finalValue) {
          skippedIndices.push({ index: idx, reason: 'Value incompatible with field format' });
          continue;
        }

        setNativeValue(el, finalValue);
        dispatchFormEvents(el);
        filledIndices.push(idx);
      } catch (err) {
        errors.push({ index: idx, error: err?.message || 'Fill failed' });
      }
    }

    // Flash newly filled fields briefly in emerald (non-destructive overlay)
    if (filledIndices.length > 0) {
      highlightFilledBatch(filledIndices);
    }

    return {
      ok: true,
      filledIndices,
      skippedIndices,
      errors
    };
  }

  // ---------------------------------------------------------------------------
  // Lightweight DOM & SPA Route Change Watcher (0 API tokens!)
  // Notifies the side panel only when the page's visible URL or structure
  // meaningfully changes (never fires on WayDoc's own spotlight overlays).
  // ---------------------------------------------------------------------------
  let lastWatchedUrl = window.location.href;
  let lastDomFingerprint = '';
  let watchDebounceTimer = null;

  function computeQuickFingerprint() {
    const h = Array.from(document.querySelectorAll('h1, h2'))
      .slice(0, 4)
      .map((el) => (el.innerText || '').trim().slice(0, 30))
      .join('|');
    const visControls = Array.from(
      document.querySelectorAll('input:not([type="hidden"]), select, textarea, [role="combobox"], [role="checkbox"], mat-select, p-dropdown, ng-select')
    )
      .filter((el) => isVisible(el) || Boolean(findVisibleControlProxy(el)))
      .slice(0, 35)
      .map((el) => el.id || el.name || el.tagName)
      .join(',');
    const btnCount = document.querySelectorAll('button, a[href], input[type="submit"]').length;
    return `${window.location.href}#${h}#c:${visControls}#b${Math.floor(btnCount / 2)}`;
  }

  function emitPageChangedIfMeaningful() {
    const currentUrl = window.location.href;
    const fp = computeQuickFingerprint();
    const urlChanged = currentUrl !== lastWatchedUrl;
    const fpChanged = fp !== lastDomFingerprint;

    if (!urlChanged && !fpChanged) return;

    lastWatchedUrl = currentUrl;
    lastDomFingerprint = fp;

    chrome.runtime
      .sendMessage({
        type: 'PAGE_CONTENT_CHANGED',
        url: currentUrl,
        title: cleanText(document.title || window.location.hostname || 'Untitled page', 120),
        urlChanged,
        fingerprint: fp
      })
      .catch(() => {
        // Side panel may be closed — ignore safely.
      });
  }

  function scheduleWatchCheck(delayMs = 950) {
    if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
    watchDebounceTimer = setTimeout(emitPageChangedIfMeaningful, delayMs);
  }

  function startLightweightWatcher() {
    lastDomFingerprint = computeQuickFingerprint();

    // SPA route listeners
    window.addEventListener('popstate', () => scheduleWatchCheck(550));
    window.addEventListener('hashchange', () => scheduleWatchCheck(550));

    // Real-time field-to-field focus tracking (0 API tokens!):
    // When the user fills field A (e.g. First Name) and moves focus to field B (e.g. Middle Name),
    // notify the sidebar to mark A completed (✓) and focus step B.
    let lastFocusedFieldEl = null;
    document.addEventListener(
      'focusin',
      (e) => {
        const el = e.target;
        if (!el || isOwnOverlay(el)) return;
        const tag = el.tagName?.toLowerCase() || '';
        const inputType = tag === 'input' ? (el.type || '').toLowerCase() : '';
        const isTrackableField =
          (tag === 'input' && !['hidden', 'submit', 'button', 'reset', 'image', 'checkbox', 'radio'].includes(inputType)) ||
          tag === 'textarea' ||
          tag === 'select';
        if (!isTrackableField) return;
        if (isSearchElement(el, resolveFieldLabel(el))) return;

        const prevEl = lastFocusedFieldEl;
        lastFocusedFieldEl = el;
        if (prevEl === el) return;

        let prevHasValue = false;
        let prevSelector = '';
        let prevLabel = '';
        if (prevEl && prevEl.isConnected) {
          const prevTag = prevEl.tagName?.toLowerCase() || '';
          if (prevTag === 'select') {
            const opt = prevEl.options?.[prevEl.selectedIndex];
            prevHasValue = Boolean(opt && !isSelectPlaceholderOption(opt));
          } else {
            prevHasValue = Boolean((prevEl.value || '').trim().length > 0);
          }
          prevSelector = buildUniqueSelector(prevEl);
          prevLabel = resolveFieldLabel(prevEl);
        }

        chrome.runtime
          .sendMessage({
            type: 'FIELD_FOCUSED',
            selector: buildUniqueSelector(el),
            label: resolveFieldLabel(el),
            prevSelector,
            prevLabel,
            prevHasValue
          })
          .catch(() => {});
      },
      true
    );

    // Real-time listener for dropdown selections & checkbox toggles (0 API tokens!)
    // Also catches dynamic show/hide triggered by JS after a selection.
    document.addEventListener(
      'change',
      (e) => {
        const el = e.target;
        if (!el || isOwnOverlay(el)) return;
        const tag = el.tagName?.toLowerCase() || '';
        const inputType = tag === 'input' ? (el.type || '').toLowerCase() : '';

        if (tag === 'select') {
          const opt = el.options?.[el.selectedIndex];
          const valid = Boolean(opt && !isSelectPlaceholderOption(opt));
          const sel = buildUniqueSelector(el);
          const lbl = resolveFieldLabel(el);
          setTimeout(() => {
            chrome.runtime
              .sendMessage({
                type: 'CONTROL_INTERACTED',
                controlKind: 'select',
                selector: sel,
                label: lbl,
                value: opt ? cleanText(opt.text || opt.value, 60) : '',
                valid
              })
              .catch(() => {});
          }, 220);
          scheduleWatchCheck(280);
          return;
        }

        if (inputType === 'radio' && el.name) {
          const groupInputs = Array.from(
            (el.form || document).querySelectorAll(
              `input[type="radio"][name="${safeCssEscape(el.name)}"]`
            )
          ).filter((r) => !r.disabled && (isVisible(r) || Boolean(findVisibleControlProxy(r))));
          const lca = findCommonGroupContainer(groupInputs) || el.parentElement || el;
          const groupLbl = findGroupHeadingLabel(lca, el);
          const groupSel = buildUniqueSelector(lca);
          const optLbl = getOptionLabelForInput(el) || el.value || '';
          setTimeout(() => {
            chrome.runtime
              .sendMessage({
                type: 'CONTROL_INTERACTED',
                controlKind: 'radio',
                groupName: el.name,
                selector: groupSel,
                label: groupLbl,
                value: cleanText(optLbl, 60),
                valid: Boolean(el.checked)
              })
              .catch(() => {});
          }, 220);
          scheduleWatchCheck(280);
          return;
        }

        if (inputType === 'checkbox') {
          const proxy = findVisibleControlProxy(el);
          const sel = buildUniqueSelector(proxy || el);
          const rawSel = buildUniqueSelector(el);
          const lbl = resolveFieldLabel(el);
          setTimeout(() => {
            chrome.runtime
              .sendMessage({
                type: 'CONTROL_INTERACTED',
                controlKind: 'checkbox',
                selector: sel,
                altSelector: rawSel,
                label: lbl,
                checked: Boolean(el.checked),
                valid: true
              })
              .catch(() => {});
          }, 160);
          scheduleWatchCheck(260);
        }
      },
      true
    );

    // Detect custom dropdown option picks (Select2, Chosen, ARIA listbox, Material) & custom ARIA checkboxes
    document.addEventListener(
      'click',
      (e) => {
        const target = e.target;
        if (!target || isOwnOverlay(target)) return;
        const optEl = target.closest?.('[role="option"], .select2-results__option, .chosen-results li, mat-option');
        if (optEl) {
          const txt = cleanText(optEl.innerText || optEl.textContent || '', 60);
          const valid = Boolean(txt && !/^(--\s*)?(select|choose|please\s+select|pick|none)/i.test(txt));
          setTimeout(() => {
            chrome.runtime
              .sendMessage({
                type: 'CONTROL_INTERACTED',
                controlKind: 'select',
                selector: '',
                label: '',
                value: txt,
                valid
              })
              .catch(() => {});
          }, 240);
          scheduleWatchCheck(300);
          return;
        }

        const ariaChk = target.closest?.('[role="checkbox"]');
        if (ariaChk && ariaChk.tagName?.toLowerCase() !== 'input') {
          const sel = buildUniqueSelector(ariaChk);
          const lbl = resolveFieldLabel(ariaChk);
          setTimeout(() => {
            chrome.runtime
              .sendMessage({
                type: 'CONTROL_INTERACTED',
                controlKind: 'checkbox',
                selector: sel,
                label: lbl,
                checked: ariaChk.getAttribute('aria-checked') === 'true',
                valid: true
              })
              .catch(() => {});
          }, 160);
          scheduleWatchCheck(260);
        }
      },
      true
    );

    // Observe structural additions/removals AND style/class/hidden changes (catches display:none toggles!)
    const observer = new MutationObserver((mutations) => {
      let relevant = false;
      for (const m of mutations) {
        if (isOwnOverlay(m.target)) continue;
        if (m.type === 'attributes') {
          const attr = m.attributeName;
          if (attr === 'style' || attr === 'class' || attr === 'hidden' || attr === 'aria-hidden') {
            if (m.target.querySelector?.('input, select, textarea, button, [role="combobox"]')) {
              relevant = true;
              break;
            }
          }
          continue;
        }
        if (m.type === 'childList' && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
          for (const node of [...m.addedNodes, ...m.removedNodes]) {
            if (node.nodeType === 1 && !node.hasAttribute?.(OVERLAY_ATTR) && !isOwnOverlay(node)) {
              const tag = node.tagName;
              if (tag === 'FORM' || tag === 'MAIN' || tag === 'SECTION' || tag === 'INPUT' || tag === 'SELECT' || tag === 'DIV' || tag === 'DIALOG') {
                relevant = true;
                break;
              }
            }
          }
          if (relevant) break;
        }
      }
      if (relevant) {
        scheduleWatchCheck(550);
      }
    });

    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden', 'aria-hidden', 'disabled']
      });
    }
  }

  startLightweightWatcher();

  // ---------------------------------------------------------------------------
  // Click / Focus resolved element directly on the live webpage
  // ---------------------------------------------------------------------------
  function clickElement(targetIndex, options = {}) {
    const targetType = options.targetType || 'action';
    const el = resolveTargetElement(targetType, targetIndex, options);
    if (!el || !el.isConnected) {
      return {
        ok: false,
        error: 'Could not find that button on screen. Try refreshing or scanning again.'
      };
    }

    clearSpotlight();

    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    } catch {
      el.scrollIntoView();
    }

    const tag = el.tagName?.toLowerCase() || '';
    const inputType = tag === 'input' ? (el.type || '').toLowerCase() : '';
    const isTextField =
      (tag === 'input' && !['button', 'submit', 'reset', 'checkbox', 'radio'].includes(inputType)) ||
      tag === 'textarea' ||
      tag === 'select';

    try {
      el.focus?.();
    } catch {
      // Ignore focus errors
    }

    if (!isTextField) {
      try {
        el.click();
      } catch {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      }
    }

    const label =
      targetType === 'field' ? resolveFieldLabel(el) : getActionText(el);

    return {
      ok: true,
      action: isTextField ? 'focused' : 'clicked',
      clickedText: label || options.expectedText || ''
    };
  }

  // ---------------------------------------------------------------------------
  // Message Listener
  // ---------------------------------------------------------------------------
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') {
      return false;
    }

    try {
      switch (message.type) {
        case 'GET_VIEWPORT_INFO': {
          sendResponse({
            ok: true,
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            devicePixelRatio: window.devicePixelRatio || 1
          });
          return false;
        }
        case 'SCAN_PAGE': {
          sendResponse(scanCurrentPage());
          return false;
        }
        case 'HIGHLIGHT_ELEMENT': {
          const {
            targetIndex,
            targetType,
            tone,
            label,
            dimBackdrop,
            stepInfo,
            selector,
            expectedText,
            noScroll
          } = message.payload || {};
          sendResponse(
            highlightElement(targetIndex, {
              targetType,
              tone,
              label,
              dimBackdrop,
              stepInfo,
              selector,
              expectedText,
              noScroll: Boolean(noScroll)
            })
          );
          return false;
        }
        case 'CLICK_ELEMENT': {
          const { targetIndex, targetType, selector, expectedText } = message.payload || {};
          sendResponse(
            clickElement(targetIndex, {
              targetType,
              selector,
              expectedText
            })
          );
          return false;
        }
        case 'CLEAR_HIGHLIGHT': {
          clearSpotlight();
          clearBatchHighlights();
          sendResponse({ ok: true });
          return false;
        }
        case 'AUTO_FILL_FIELDS': {
          const { assignments } = message.payload || {};
          sendResponse(autoFillFields(assignments));
          return false;
        }
        default:
          return false;
      }
    } catch (err) {
      sendResponse({
        ok: false,
        error: err?.message || 'Unexpected error in content script.'
      });
      return false;
    }
  });
})();
