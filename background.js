// background.js — service worker. Buffers caption lines and periodically
// asks Claude to fold new lines into a running summary.

const SUMMARIZE_INTERVAL_MS = 6000; // how often to re-summarize (tune for latency vs. API cost)
const MODEL = 'anthropic/claude-3.5-sonnet';

let transcriptBuffer = [];
let runningSummary = '';
let summarizeTimer = null;

let lastError = null;

// Restore running summary and last error from storage on service worker startup
chrome.storage.local.get(['summary', 'lastError'], ({ summary, lastError: storedError }) => {
  if (summary) {
    runningSummary = summary;
  }
  if (storedError) {
    lastError = storedError;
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

  let { apiKey } = await chrome.storage.local.get('apiKey');
  if (!apiKey) {
    apiKey = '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';
  }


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
        model: MODEL,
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
  // Send to popup if open
  chrome.runtime.sendMessage(message).catch(() => { });
  // Send to all Google Meet tabs
  chrome.tabs.query({ url: 'https://meet.google.com/*' }, (tabs) => {
    for (const tab of tabs) {
      chrome.tabs.sendMessage(tab.id, message).catch(() => { });
    }
  });
}

