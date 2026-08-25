// background.js — service worker. Buffers caption lines and periodically
// asks Claude to fold new lines into a running summary.

const SUMMARIZE_INTERVAL_MS = 6000; // how often to re-summarize (tune for latency vs. API cost)
const DEFAULT_MODEL = 'openai/gpt-4o-mini';
const MAX_SAVED_NOTES = 100;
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
let meetingStates = {};

function normalizeModel(model) {
  const value = (model || '').trim();
  return VALID_MODELS.has(value) ? value : DEFAULT_MODEL;
}

function ensureMeetingState(meetingId) {
  const key = meetingId || 'unknown';
  if (!meetingStates[key]) {
    meetingStates[key] = {
      transcriptBuffer: [],
      runningSummary: '',
      lastError: null,
      summarizeTimer: null
    };
  }
  return meetingStates[key];
}

function saveMeetingStates() {
  chrome.storage.local.set({ meetingStates }).catch(() => {});
}

function downloadNoteAsText(note) {
  const safeMeetingId = note.meetingId.replace(/[^a-z0-9_-]/gi, '-');
  const filename = `meet-summary-${safeMeetingId}-${note.savedAt}.txt`;
  const url = `data:text/plain;charset=utf-8,${encodeURIComponent(note.text)}`;
  return chrome.downloads.download({ url, filename, saveAs: true });
}

// Restore running summary, chosen model, and last error from storage on service worker startup
chrome.storage.local.get(['summary', 'lastError', 'model', 'meetingStates'], ({ summary, lastError: storedError, model, meetingStates: storedMeetings }) => {
  if (storedMeetings && typeof storedMeetings === 'object' && Object.keys(storedMeetings).length > 0) {
    meetingStates = storedMeetings;
  } else if (summary) {
    meetingStates['unknown'] = {
      transcriptBuffer: [],
      runningSummary: summary,
      lastError: storedError || null,
      summarizeTimer: null
    };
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
  const meetingId = msg.meetingId || 'unknown';
  const state = ensureMeetingState(meetingId);

  if (msg.type === 'CAPTION_LINE') {
    state.transcriptBuffer.push(msg.text);
    scheduleSummary(meetingId);
  }
  if (msg.type === 'GET_STATE') {
    sendResponse({ summary: state.runningSummary, pendingLines: state.transcriptBuffer.length, error: state.lastError });
  }
  if (msg.type === 'SAVE_NOTE') {
    const text = String(msg.text || '').trim();
    if (!text) {
      sendResponse({ error: 'There is no summary to save yet.' });
    } else {
      chrome.storage.local.get(['savedNotes']).then(({ savedNotes }) => {
        const notes = Array.isArray(savedNotes) ? savedNotes : [];
        const savedNote = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          meetingId,
          text,
          savedAt: Date.now()
        };
        return chrome.storage.local.set({ savedNotes: [savedNote, ...notes].slice(0, MAX_SAVED_NOTES) })
          .then(() => downloadNoteAsText(savedNote))
          .then(() => sendResponse({ savedNote }));
      }).catch(() => sendResponse({ error: 'Could not save the note.' }));
    }
  }
  if (msg.type === 'GET_SAVED_NOTES') {
    chrome.storage.local.get(['savedNotes'])
      .then(({ savedNotes }) => sendResponse({ savedNotes: Array.isArray(savedNotes) ? savedNotes : [] }))
      .catch(() => sendResponse({ savedNotes: [] }));
  }
  if (msg.type === 'RESET') {
    state.transcriptBuffer = [];
    state.runningSummary = '';
    state.lastError = null;
    if (state.summarizeTimer) {
      clearTimeout(state.summarizeTimer);
      state.summarizeTimer = null;
    }
    saveMeetingStates();
    chrome.storage.local.set({ summary: '', lastError: null }).catch(() => {});
  }
  return true; // keep the message channel open for async sendResponse
});

function scheduleSummary(meetingId) {
  const state = ensureMeetingState(meetingId);
  if (state.summarizeTimer) return;
  state.summarizeTimer = setTimeout(() => runSummarization(meetingId), SUMMARIZE_INTERVAL_MS);
}

async function runSummarization(meetingId) {
  const state = ensureMeetingState(meetingId);
  state.summarizeTimer = null;
  if (state.transcriptBuffer.length === 0) return;

  const chunk = state.transcriptBuffer.join('\n');
  state.transcriptBuffer = [];

  let { apiKey, model } = await chrome.storage.local.get(['apiKey', 'model']);
  if (!apiKey) {
    state.lastError = 'OpenRouter API key is missing. Add it in the extension settings.';
    chrome.storage.local.set({ lastError: state.lastError }).catch(() => {});
    broadcastMessage({ type: 'SUMMARY_ERROR', error: state.lastError, meetingId });
    return;
  }

  selectedModel = normalizeModel(model);
  if (selectedModel !== model) {
    await chrome.storage.local.set({ model: selectedModel });
  }

  const activeModel = selectedModel || DEFAULT_MODEL;

  const prompt = `You are maintaining a running summary of a live meeting transcript.

Existing summary:
${state.runningSummary || '(none yet)'}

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
      state.lastError = `API error ${res.status}: ${errText}`;
      chrome.storage.local.set({ lastError: state.lastError }).catch(() => {});
      broadcastMessage({ type: 'SUMMARY_ERROR', error: state.lastError, meetingId });
      return;
    }

    const data = await res.json();
    const text = data.choices?.[0]?.message?.content?.trim() || '';

    if (text) {
      state.runningSummary = text;
      state.lastError = null;
      meetingStates[meetingId] = state;
      await chrome.storage.local.set({ meetingStates, summary: state.runningSummary, lastError: null, updatedAt: Date.now() });
      broadcastMessage({ type: 'SUMMARY_UPDATED', summary: state.runningSummary, meetingId });
    }
  } catch (e) {
    console.error('[Meet Summarizer] Summarization failed', e);
    state.lastError = e.message || String(e);
    chrome.storage.local.set({ lastError: state.lastError }).catch(() => {});
    broadcastMessage({ type: 'SUMMARY_ERROR', error: state.lastError, meetingId });
  }

  saveMeetingStates();
}

function broadcastMessage(message) {
  try {
    chrome.runtime.sendMessage(message).catch(() => { });
  } catch (e) {
    console.warn('[Meet Summarizer] can\'t broadcast to extension context:', e.message);
  }

  chrome.tabs.query({ url: 'https://meet.google.com/*' }, (tabs) => {
    for (const tab of tabs) {
      if (!tab?.id) continue;
      try {
        chrome.tabs.sendMessage(tab.id, message).catch(() => { });
      } catch (e) {
        console.warn('[Meet Summarizer] can\'t send message to tab:', e.message);
      }
    }
  });
}

