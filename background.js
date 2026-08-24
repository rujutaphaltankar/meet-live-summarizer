// background.js — service worker. Buffers caption lines and periodically
// asks Claude to fold new lines into a running summary.

const SUMMARIZE_INTERVAL_MS = 6000; // how often to re-summarize (tune for latency vs. API cost)
const DEFAULT_MODEL = 'openai/gpt-4o-mini';
const VALID_MODELS = new Set([
  'openai/gpt-4o-mini',
  'anthropic/claude-3.5-haiku',
  'google/gemini-2.0-flash-exp',
  'meta-llama/llama-3.1-8b-instruct'
]);

let transcriptBuffer = [];
let runningSummary = '';
let summarizeTimer = null;
let selectedModel = DEFAULT_MODEL;

let lastError = null;

function normalizeModel(model) {
  const value = (model || '').trim();
  return VALID_MODELS.has(value) ? value : DEFAULT_MODEL;
}

// Restore running summary, chosen model, and last error from storage on service worker startup
chrome.storage.local.get(['summary', 'lastError', 'model'], ({ summary, lastError: storedError, model }) => {
  if (summary) {
    runningSummary = summary;
  }
  if (storedError) {
    lastError = storedError;
  }

  const safeModel = normalizeModel(model);
  selectedModel = safeModel;
  if (safeModel !== model) {
    chrome.storage.local.set({ model: safeModel }).catch(() => {});
  }
});


chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'CAPTION_LINE') {
    transcriptBuffer.push(msg.text);
    scheduleSummary();
  }
  if (msg.type === 'GET_STATE') {
    sendResponse({ summary: runningSummary, pendingLines: transcriptBuffer.length, error: lastError });
  }
  if (msg.type === 'RESET') {
    transcriptBuffer = [];
    runningSummary = '';
    lastError = null;
    chrome.storage.local.set({ summary: '', lastError: null });
  }
  return true; // keep the message channel open for async sendResponse
});

function scheduleSummary() {
  if (summarizeTimer) return;
  summarizeTimer = setTimeout(runSummarization, SUMMARIZE_INTERVAL_MS);
}

async function runSummarization() {
  summarizeTimer = null;
  if (transcriptBuffer.length === 0) return;

  const chunk = transcriptBuffer.join('\n');
  transcriptBuffer = [];

  let { apiKey, model } = await chrome.storage.local.get(['apiKey', 'model']);
  if (!apiKey) {
    lastError = 'OpenRouter API key is missing. Add it in the extension settings.';
    chrome.storage.local.set({ lastError });
    broadcastMessage({ type: 'SUMMARY_ERROR', error: lastError });
    return;
  }

  selectedModel = normalizeModel(model);
  if (selectedModel !== model) {
    await chrome.storage.local.set({ model: selectedModel });
  }

  const activeModel = selectedModel || DEFAULT_MODEL;

  const prompt = `You are maintaining a running summary of a live meeting transcript.

Existing summary:
${runningSummary || '(none yet)'}

New transcript chunk (most recent captions):
${chunk}

Update the summary. Keep it concise and bullet-pointed. Preserve key points, decisions, and action items already captured; merge in anything new. Return only the updated summary, no preamble.`;

  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: activeModel,
        messages: [{ role: 'user', content: prompt }]
      })
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error('[Meet Summarizer] API error', res.status, errText);
      lastError = `API error ${res.status}: ${errText}`;
      chrome.storage.local.set({ lastError });
      broadcastMessage({ type: 'SUMMARY_ERROR', error: lastError });
      return;
    }

    const data = await res.json();
    const text = data.choices?.[0]?.message?.content?.trim() || '';

    if (text) {
      runningSummary = text;
      lastError = null;
      await chrome.storage.local.set({ summary: runningSummary, lastError: null, updatedAt: Date.now() });
      broadcastMessage({ type: 'SUMMARY_UPDATED', summary: runningSummary });
    }
  } catch (e) {
    console.error('[Meet Summarizer] Summarization failed', e);
    lastError = e.message || String(e);
    chrome.storage.local.set({ lastError });
    broadcastMessage({ type: 'SUMMARY_ERROR', error: lastError });
  }
}

function broadcastMessage(message) {
  try {
    chrome.runtime.sendMessage(message).catch(() => { });
  } catch (e) {
    console.warn("[Meet Summarizer] can't broadcast to extension context:", e.message);
  }

  chrome.tabs.query({ url: 'https://meet.google.com/*' }, (tabs) => {
    for (const tab of tabs) {
      if (!tab?.id) continue;
      try {
        chrome.tabs.sendMessage(tab.id, message).catch(() => { });
      } catch (e) {
        console.warn("[Meet Summarizer] can't send message to tab:", e.message);
      }
    }
  });
}

