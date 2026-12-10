// content.js — runs inside the Meet tab, reads the live captions DOM.
//
// Google Meet has no official captions API, so this scrapes the captions
// panel. Meet's DOM/attributes change over time — if captions stop being
// picked up, right-click a caption line -> Inspect, and update the
// selectors in findCaptionsRoot() / extractLines() below.

(() => {
  const FINALIZE_DELAY_MS = 1200; // wait for a caption line to stop changing before treating it as final
  const FIND_INTERVAL_MS = 2000;
  const currentMeetingId = (() => {
    try {
      const match = window.location.href.match(/meet\.google\.com\/([a-z0-9-]+)/i);
      return match?.[1] || 'unknown';
    } catch (e) {
      return 'unknown';
    }
  })();

  let observer = null;
  let captionsRoot = null;
  const lineTimers = new WeakMap();
  const lastSentText = new WeakMap();

  function normalizeCaptionText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function findCaptionsRoot() {
    const selectors = [
      'div[aria-label="Captions"]',
      'div[aria-label="Live captions"]',
      'div[aria-label="Subtitles"]',
      'div[jsname="tgaKEf"]',
      'div[aria-live="polite"]',
      '[aria-live="polite"][role="list"]',
      '[aria-live="polite"]',
      '[data-sender-name]',
      '[data-self-name]',
      '[role="list"]',
      '[role="log"]',
      '[aria-label*="caption" i]',
      '[aria-label*="transcript" i]'
    ];

    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (el) return el;
    }

    const candidates = Array.from(document.querySelectorAll('div, span, p'));
    for (const el of candidates) {
      const label = (el.getAttribute?.('aria-label') || '').toLowerCase();
      const role = (el.getAttribute?.('role') || '').toLowerCase();
      const text = normalizeCaptionText(el.innerText || el.textContent || '');
      const looksLikeCaptionContainer =
        (label.includes('caption') || label.includes('transcript')) &&
        text.length > 0 &&
        /[A-Za-z]{3,}/.test(text);
      const looksLikeLiveLog =
        (role === 'list' || role === 'log') &&
        text.length > 0 &&
        /[A-Za-z]{3,}/.test(text);

      if (looksLikeCaptionContainer || looksLikeLiveLog) {
        return el;
      }
    }

    return null;
  }

  function extractLineElements(root) {
    if (!root) return [];

    const seen = new Set();
    const nodes = Array.from(root.querySelectorAll('div, span, p'));

    return nodes.filter((el) => {
      const text = normalizeCaptionText(el.innerText || el.textContent || '');
      if (!text || text.length < 4) return false;
      if (/^(captions?|live captions?|transcript|subtitles?)$/i.test(text)) return false;
      if (el.closest?.('button')) return false;

      const parentText = normalizeCaptionText(el.parentElement?.innerText || el.parentElement?.textContent || '');
      if (parentText && parentText.includes(text) && parentText.length > text.length * 1.5) {
        return false;
      }

      if (seen.has(text)) return false;
      seen.add(text);
      return true;
    });
  }

  function safeRuntimeSend(message) {
    try {
      if (!chrome.runtime || !chrome.runtime.id) {
        return false;
      }
      chrome.runtime.sendMessage(message);
      return true;
    } catch (e) {
      console.warn('[Meet Summarizer] runtime send failed:', e.message);
      return false;
    }
  }

  function scheduleFinalize(el) {
    const existing = lineTimers.get(el);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      const text = normalizeCaptionText(el.innerText || el.textContent || '');
      if (isPaused) return;
      if (text && text !== lastSentText.get(el)) {
        lastSentText.set(el, text);
        safeRuntimeSend({ type: 'CAPTION_LINE', text, ts: Date.now(), meetingId: currentMeetingId });
      }
    }, FINALIZE_DELAY_MS);

    lineTimers.set(el, timer);
  }

  function attachObserver(root) {
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => {
      const lines = extractLineElements(root);
      lines.forEach(scheduleFinalize);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
  }

  let panel = null;
  let panelBody = null;
  let panelHeader = null;
  let isCollapsed = true;
  let isPaused = false;
  let currentSummary = '';
  let statusEl = null;

  function updateStatus(status) {
    if (statusEl) statusEl.textContent = status;
  }

  function createPanel() {
    if (document.getElementById('meet-summarizer-panel')) return;

    // Create container
    panel = document.createElement('div');
    panel.id = 'meet-summarizer-panel';
    panel.classList.add('collapsed');

    // Inject styling
    const style = document.createElement('style');
    style.textContent = `
      #meet-summarizer-panel {
        position: fixed;
        right: 16px;
        top: 80px;
        width: 370px;
        max-width: calc(100vw - 32px);
        height: 480px;
        max-height: calc(100vh - 96px);
        box-sizing: border-box;
        background: rgba(18, 30, 25, 0.96);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        border: 1px solid rgba(211, 241, 225, 0.16);
        border-radius: 18px;
        color: #e9f4ed;
        font-family: 'Google Sans', Roboto, Helvetica, Arial, sans-serif;
        box-shadow: 0 18px 48px rgba(0, 0, 0, 0.34);
        z-index: 10001;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        transition: width 0.24s ease, height 0.24s ease, border-radius 0.24s ease;
      }
      #meet-summarizer-panel.collapsed {
        width: 48px;
        height: 48px;
        border-radius: 24px;
        cursor: pointer;
      }
      #meet-summarizer-header,
      #meet-summarizer-badge {
        cursor: grab;
        user-select: none;
        touch-action: none;
      }
      #meet-summarizer-header:active,
      #meet-summarizer-badge:active {
        cursor: grabbing;
      }
      #meet-summarizer-header {
        padding: 13px 15px;
        border-bottom: 1px solid rgba(211, 241, 225, 0.12);
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto;
        grid-template-rows: auto auto;
        align-items: center;
        gap: 7px 8px;
        background: rgba(255, 255, 255, 0.035);
      }
      #meet-summarizer-title {
        grid-column: 1;
        grid-row: 1;
        min-width: 0;
        color: #f1f8f3;
        font-size: 13px;
        font-weight: 650;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #meet-summarizer-status {
        grid-column: 1;
        grid-row: 2;
        color: #a7b9ae;
        font-size: 11px;
      }
      #meet-summarizer-pause-btn,
      #meet-summarizer-toggle-btn,
      #meet-summarizer-save-btn {
        white-space: nowrap;
        cursor: pointer;
        font-family: inherit;
        font-size: 11px;
        font-weight: 600;
        transition: background 0.15s ease, border-color 0.15s ease;
      }
      #meet-summarizer-pause-btn {
        grid-column: 2;
        grid-row: 1;
        padding: 6px 9px;
        border: 1px solid rgba(207, 228, 214, 0.2);
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.06);
        color: #e0ece4;
      }
      #meet-summarizer-pause-btn:hover {
        background: rgba(255, 255, 255, 0.12);
      }
      #meet-summarizer-toggle-btn {
        grid-column: 2;
        grid-row: 2;
        padding: 3px 4px;
        border: 0;
        background: transparent;
        color: #a7b9ae;
      }
      #meet-summarizer-toggle-btn:hover {
        color: #fff;
      }
      #meet-summarizer-save-btn {
        grid-column: 3;
        grid-row: 1;
        padding: 6px 9px;
        border: 1px solid rgba(88, 202, 149, 0.35);
        border-radius: 8px;
        background: rgba(43, 157, 101, 0.2);
        color: #a9edc8;
      }
      #meet-summarizer-save-btn:hover {
        background: rgba(43, 157, 101, 0.34);
      }
      #meet-summarizer-body {
        box-sizing: border-box;
        margin: 14px;
        padding: 18px;
        min-height: 0;
        overflow-y: auto;
        flex: 1;
        border: 1px solid rgba(226, 238, 229, 0.9);
        border-radius: 12px;
        background: #f5faf6;
        color: #293a30;
        font-size: 14px;
        line-height: 1.75;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        scrollbar-color: rgba(180, 205, 190, 0.35) transparent;
      }
      #meet-summarizer-badge {
        display: none;
        box-sizing: border-box;
        padding: 0;
        border: 0;
        border-radius: inherit;
        background: transparent;
        color: inherit;
        font-size: 20px;
        font-family: inherit;
        cursor: pointer;
      }
      #meet-summarizer-badge:focus-visible {
        outline: 2px solid #a9edc8;
        outline-offset: -5px;
      }
      #meet-summarizer-panel.collapsed #meet-summarizer-header,
      #meet-summarizer-panel.collapsed #meet-summarizer-body {
        display: none;
      }
      #meet-summarizer-panel.collapsed #meet-summarizer-badge {
        display: flex;
        width: 100%;
        height: 100%;
        align-items: center;
        justify-content: center;
      }
    `;
    document.head.appendChild(style);

    // Header
    panelHeader = document.createElement('div');
    panelHeader.id = 'meet-summarizer-header';
    
    const title = document.createElement('span');
    title.id = 'meet-summarizer-title';
    title.textContent = 'Meeting notes';
    panelHeader.appendChild(title);

    statusEl = document.createElement('span');
    statusEl.id = 'meet-summarizer-status';
    statusEl.textContent = 'Captions not detected';
    panelHeader.appendChild(statusEl);

    const pauseBtn = document.createElement('button');
    pauseBtn.id = 'meet-summarizer-pause-btn';
    pauseBtn.textContent = 'Pause';
    pauseBtn.title = 'Pause caption capture';
    pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      isPaused = !isPaused;
      pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
      updateStatus(isPaused ? 'Paused' : (captionsRoot ? 'Captions detected' : 'Captions not detected'));
      safeSendMessage({ type: isPaused ? 'PAUSE' : 'RESUME', meetingId: currentMeetingId });
    });
    panelHeader.appendChild(pauseBtn);

    const toggleBtn = document.createElement('button');
    toggleBtn.id = 'meet-summarizer-toggle-btn';
    toggleBtn.textContent = 'Minimize';
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleCollapse();
    });
    panelHeader.appendChild(toggleBtn);

    const saveBtn = document.createElement('button');
    saveBtn.id = 'meet-summarizer-save-btn';
    saveBtn.textContent = 'Save note';
    saveBtn.title = 'Save the current summary';
    saveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const text = currentSummary.trim();
      if (!text) {
        saveBtn.textContent = 'Nothing to save';
        setTimeout(() => { saveBtn.textContent = 'Save note'; }, 1600);
        return;
      }

      safeSendMessage({ type: 'SAVE_NOTE', text, meetingId: currentMeetingId }, (res) => {
        saveBtn.textContent = res?.error ? 'Save failed' : 'Saved';
        setTimeout(() => { saveBtn.textContent = 'Save note'; }, 1600);
      });
    });
    panelHeader.insertBefore(saveBtn, toggleBtn);
    panel.appendChild(panelHeader);

    // Body
    panelBody = document.createElement('div');
    panelBody.id = 'meet-summarizer-body';
    panelBody.textContent = 'Waiting for conversation…';
    panel.appendChild(panelBody);

    // Badge (visible when collapsed)
    const badge = document.createElement('button');
    badge.id = 'meet-summarizer-badge';
    badge.type = 'button';
    badge.textContent = '📝';
    badge.title = 'Click to open meeting notes';
    badge.setAttribute('aria-label', 'Open meeting notes');
    panel.appendChild(badge);

    let dragState = null;

    const startDrag = (event) => {
    if (dragState) return;
      if (event.button !== 0 || event.target.closest?.('button')) return;

      const rect = panel.getBoundingClientRect();
      dragState = {
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        moved: false
      };
      panel.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    };

    const moveDrag = (event) => {
      if (!dragState) return;

      const maxLeft = Math.max(0, window.innerWidth - panel.offsetWidth);
      const maxTop = Math.max(0, window.innerHeight - panel.offsetHeight);
      const left = Math.min(Math.max(0, event.clientX - dragState.offsetX), maxLeft);
      const top = Math.min(Math.max(0, event.clientY - dragState.offsetY), maxTop);

      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      panel.style.right = 'auto';
      dragState.moved = true;
    };

    const endDrag = () => {
      if (!dragState) return;
      const moved = dragState.moved;
      dragState = null;
      if (moved) panel.dataset.dragged = 'true';
    };

    const handlePanelClick = (event) => {
      if (panel.dataset.dragged === 'true') {
        delete panel.dataset.dragged;
        event.stopPropagation();
        return;
      }
      if (isCollapsed) {
        toggleCollapse();
      }
    };

    panelHeader.addEventListener('pointerdown', startDrag);
    badge.addEventListener('pointerdown', startDrag);
    panelHeader.addEventListener('mousedown', startDrag);
    badge.addEventListener('mousedown', startDrag);
    document.addEventListener?.('pointermove', moveDrag);
    document.addEventListener?.('pointerup', endDrag);
    document.addEventListener?.('mousemove', moveDrag);
    document.addEventListener?.('mouseup', endDrag);

    // Click collapsed panel to expand
    panel.addEventListener('click', handlePanelClick);

    document.body.appendChild(panel);
  }

  function toggleCollapse() {
    isCollapsed = !isCollapsed;
    const btn = document.getElementById('meet-summarizer-toggle-btn');
    if (isCollapsed) {
      panel.classList.add('collapsed');
      if (btn) btn.textContent = 'Expand';
    } else {
      panel.classList.remove('collapsed');
      if (btn) btn.textContent = 'Minimize';
    }
  }

  function updatePanelSummary(text) {
    if (!panelBody) createPanel();
    currentSummary = String(text || '');
    panelBody.textContent = text;
    panelBody.style.color = '#293a30';
    panelBody.scrollTop = panelBody.scrollHeight;
  }

  function updatePanelError(err) {
    if (!panelBody) createPanel();
    panelBody.textContent = `Error: ${err}`;
    panelBody.style.color = '#ea4335';
  }

  function safeSendMessage(message, callback) {
    try {
      chrome.runtime.sendMessage(message, (res) => {
        if (chrome.runtime.lastError) {
          console.warn('[Meet Summarizer] runtime message failed:', chrome.runtime.lastError.message);
          return;
        }
        callback?.(res);
      });
    } catch (e) {
      console.warn('[Meet Summarizer] sendMessage failed:', e.message);
    }
  }

  function init() {
    createPanel();

    safeSendMessage({ type: 'GET_STATE', meetingId: currentMeetingId }, (res) => {
      if (res?.status) updateStatus(res.status);
      if (res?.paused) {
        isPaused = true;
        const pauseBtn = document.getElementById('meet-summarizer-pause-btn');
        if (pauseBtn) pauseBtn.textContent = 'Resume';
      }
      if (res?.error) {
        updatePanelError(res.error);
      } else if (res?.summary) {
        updatePanelSummary(res.summary);
      } else {
        currentSummary = '';
        panelBody.textContent = 'Waiting for conversation…';
      }
    });

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.meetingId && msg.meetingId !== currentMeetingId) return;
      if (msg.type === 'SUMMARY_UPDATED') {
        updatePanelSummary(msg.summary);
      }
      if (msg.type === 'STATUS_UPDATED') {
        updateStatus(msg.status);
      }
      if (msg.type === 'SUMMARY_ERROR') {
        updatePanelError(msg.error);
      }
    });

    setInterval(() => {
      const root = findCaptionsRoot();
      if (root && root !== captionsRoot) {
        captionsRoot = root;
        attachObserver(root);
        if (!isPaused) updateStatus('Captions detected');
        safeSendMessage({ type: 'CAPTIONS_FOUND', meetingId: currentMeetingId });
      } else if (!root && captionsRoot) {
        captionsRoot = null;
        observer?.disconnect();
        observer = null;
        if (!isPaused) updateStatus('Captions not detected');
      }
    }, FIND_INTERVAL_MS);
  }

  init();
})();
