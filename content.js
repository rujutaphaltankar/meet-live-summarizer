// content.js — runs inside the Meet tab, reads the live captions DOM.
//
// Google Meet has no official captions API, so this scrapes the captions
// panel. Meet's DOM/attributes change over time — if captions stop being
// picked up, right-click a caption line -> Inspect, and update the
// selectors in findCaptionsRoot() / extractLines() below.

(() => {
  const FINALIZE_DELAY_MS = 1200; // wait for a caption line to stop changing before treating it as final
  const FIND_INTERVAL_MS = 2000;

  let observer = null;
  let captionsRoot = null;
  const lineTimers = new WeakMap();
  const lastSentText = new WeakMap();

  function findCaptionsRoot() {
    return (
      document.querySelector('div[aria-label="Captions"]') ||
      document.querySelector('div[jsname="tgaKEf"]') ||
      null
    );
  }

  function extractLineElements(root) {
    // Each row is usually a speaker block containing name + spoken text.
    return Array.from(root.querySelectorAll('div')).filter(
      (el) => el.children.length === 0 && el.innerText && el.innerText.trim().length > 0
    );
  }

  function scheduleFinalize(el) {
    const existing = lineTimers.get(el);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      const text = el.innerText.trim();
      if (text && text !== lastSentText.get(el)) {
        lastSentText.set(el, text);
        chrome.runtime.sendMessage({ type: 'CAPTION_LINE', text, ts: Date.now() });
      }
    }, FINALIZE_DELAY_MS);
    lineTimers.set(el, timer);
  }

  function attachObserver(root) {
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => {
      extractLineElements(root).forEach(scheduleFinalize);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
  }

  let panel = null;
  let panelBody = null;
  let panelHeader = null;
  let isCollapsed = false;

  function createPanel() {
    if (document.getElementById('meet-summarizer-panel')) return;

    // Create container
    panel = document.createElement('div');
    panel.id = 'meet-summarizer-panel';

    // Inject styling
    const style = document.createElement('style');
    style.textContent = `
      #meet-summarizer-panel {
        position: fixed;
        right: 16px;
        top: 80px;
        width: 320px;
        height: 400px;
        background: rgba(30, 31, 34, 0.85);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 16px;
        color: #e3e3e3;
        font-family: 'Google Sans', Roboto, Helvetica, Arial, sans-serif;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
        z-index: 10001;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        transition: width 0.3s cubic-bezier(0.4, 0, 0.2, 1), height 0.3s cubic-bezier(0.4, 0, 0.2, 1), border-radius 0.3s cubic-bezier(0.4, 0, 0.2, 1);
      }
      #meet-summarizer-panel.collapsed {
        width: 48px;
        height: 48px;
        border-radius: 24px;
        cursor: pointer;
      }
      #meet-summarizer-header {
        padding: 12px 16px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-weight: 500;
        font-size: 13px;
        background: rgba(255, 255, 255, 0.03);
      }
      #meet-summarizer-title {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #meet-summarizer-toggle-btn {
        background: none;
        border: none;
        color: #9aa0a6;
        cursor: pointer;
        font-size: 12px;
        padding: 2px 6px;
        border-radius: 4px;
      }
      #meet-summarizer-toggle-btn:hover {
        background: rgba(255, 255, 255, 0.1);
        color: #fff;
      }
      #meet-summarizer-body {
        padding: 16px;
        overflow-y: auto;
        flex: 1;
        font-size: 13px;
        line-height: 1.5;
        white-space: pre-wrap;
      }
      #meet-summarizer-badge {
        display: none;
        font-size: 20px;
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
    title.textContent = 'Live Meeting Summary';
    panelHeader.appendChild(title);

    const toggleBtn = document.createElement('button');
    toggleBtn.id = 'meet-summarizer-toggle-btn';
    toggleBtn.textContent = 'Minimize';
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleCollapse();
    });
    panelHeader.appendChild(toggleBtn);
    panel.appendChild(panelHeader);

    // Body
    panelBody = document.createElement('div');
    panelBody.id = 'meet-summarizer-body';
    panelBody.textContent = 'Waiting for conversation…';
    panel.appendChild(panelBody);

    // Badge (visible when collapsed)
    const badge = document.createElement('div');
    badge.id = 'meet-summarizer-badge';
    badge.textContent = '📝';
    badge.title = 'Show Meeting Summary';
    panel.appendChild(badge);

    // Click collapsed panel to expand
    panel.addEventListener('click', () => {
      if (isCollapsed) {
        toggleCollapse();
      }
    });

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
    panelBody.textContent = text;
    panelBody.style.color = '#e3e3e3';
    panelBody.scrollTop = panelBody.scrollHeight;
  }

  function updatePanelError(err) {
    if (!panelBody) createPanel();
    panelBody.innerHTML = `<span style="color: #ea4335;">Error: ${err}</span>`;
  }

  function init() {
    createPanel();

    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
      if (res?.error) {
        updatePanelError(res.error);
      } else if (res?.summary) {
        updatePanelSummary(res.summary);
      }
    });

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.type === 'SUMMARY_UPDATED') {
        updatePanelSummary(msg.summary);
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
        chrome.runtime.sendMessage({ type: 'CAPTIONS_FOUND' });
      }
    }, FIND_INTERVAL_MS);
  }

  init();
})();
