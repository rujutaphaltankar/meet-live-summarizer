// background.js — service worker. Buffers caption lines and periodically
// asks the selected OpenRouter model to fold new lines into a running summary.

const SUMMARIZE_INTERVAL_MS = 6000; // how often to re-summarize (tune for latency vs. API cost)
const DEFAULT_MODEL = 'openai/gpt-4o-mini';
const MAX_SAVED_NOTES = 100;
const VALID_MODELS = new Set([
  'openai/gpt-4o-mini',
  'anthropic/claude-3.5-haiku',
  'google/gemini-2.0-flash-exp',
  'meta-llama/llama-3.1-8b-instruct'
]);

let selectedModel = DEFAULT_MODEL;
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
      status: 'Captions not detected',
      paused: false,
      summarizeTimer: null,
      isSummarizing: false
    };
  }
  if (!Array.isArray(meetingStates[key].transcriptBuffer)) {
    meetingStates[key].transcriptBuffer = [];
  }
  if (typeof meetingStates[key].runningSummary !== 'string') {
    meetingStates[key].runningSummary = '';
  }
  if (!Number.isInteger(meetingStates[key].generation)) {
    meetingStates[key].generation = 0;
  }
  if (!meetingStates[key].status) {
    meetingStates[key].status = meetingStates[key].runningSummary ? 'Up to date' : 'Captions not detected';
  }
  if (typeof meetingStates[key].paused !== 'boolean') {
    meetingStates[key].paused = false;
  }
  return meetingStates[key];
}

function saveMeetingStates() {
  const persistedStates = {};
  Object.keys(meetingStates).forEach((key) => {
    const { summarizeTimer, isSummarizing, ...state } = meetingStates[key];
    persistedStates[key] = state;
  });
  chrome.storage.local.set({ meetingStates: persistedStates }).catch((error) => {
    console.error('[Meet Summarizer] Could not persist meeting state:', error);
  });
}

function downloadNoteAsText(note) {
  const safeMeetingId = note.meetingId.replace(/[^a-z0-9_-]/gi, '-');
  const filename = `meet-summary-${safeMeetingId}-${note.savedAt}.txt`;
  const url = `data:text/plain;charset=utf-8,${encodeURIComponent(note.text)}`;
  return chrome.downloads.download({ url, filename, saveAs: true });
}

// Restore running summary, chosen model, and last error from storage on service worker startup
const stateRestoration = chrome.storage.local.get(['summary', 'lastError', 'model', 'meetingStates']).then(({ summary, lastError: storedError, model, meetingStates: storedMeetings }) => {
  if (storedMeetings && typeof storedMeetings === 'object' && Object.keys(storedMeetings).length > 0) {
    meetingStates = storedMeetings;
  } else if (summary) {
    meetingStates['unknown'] = {
      transcriptBuffer: [],
      runningSummary: summary,
      lastError: storedError || null,
      status: storedError ? 'Error' : 'Up to date',
      paused: false,
      summarizeTimer: null,
      isSummarizing: false
    };
  }

  const safeModel = normalizeModel(model);
  selectedModel = safeModel;
  if (safeModel !== model) {
    chrome.storage.local.set({ model: safeModel }).catch(() => {});
  }

  Object.keys(meetingStates).forEach((meetingId) => {
    const state = ensureMeetingState(meetingId);
    state.summarizeTimer = null;
    state.isSummarizing = false;
    if (state.transcriptBuffer.length && !state.paused) {
      scheduleSummary(meetingId);
    }
  });
  return true;
}).catch((error) => {
  console.error('[Meet Summarizer] Could not restore saved state:', error);
  return false;
});

function handleRuntimeMessage(msg, _sender, sendResponse) {
  const meetingId = msg.meetingId || 'unknown';
  const state = ensureMeetingState(meetingId);

  if (msg.type === 'CAPTION_LINE') {
    if (state.paused) return true;
    const text = String(msg.text || '').trim();
    if (!text) return true;
    state.transcriptBuffer.push(text);
    state.status = 'Summarizing';
    saveMeetingStates();
    scheduleSummary(meetingId);
  }
  if (msg.type === 'GET_STATE') {
    sendResponse({ summary: state.runningSummary, pendingLines: state.transcriptBuffer.length, error: state.lastError, status: state.status, paused: state.paused });
  }
  if (msg.type === 'CAPTIONS_FOUND') {
    if (!state.paused && state.status === 'Captions not detected') {
      state.status = state.runningSummary ? 'Up to date' : 'Captions detected';
      saveMeetingStates();
    }
  }
  if (msg.type === 'PAUSE' || msg.type === 'RESUME') {
    state.paused = msg.type === 'PAUSE';
    state.status = state.paused ? 'Paused' : (state.runningSummary ? 'Up to date' : 'Captions detected');
    if (state.paused && state.summarizeTimer) {
      clearTimeout(state.summarizeTimer);
      state.summarizeTimer = null;
    }
    saveMeetingStates();
    broadcastMessage({ type: 'STATUS_UPDATED', status: state.status, meetingId });
    if (!state.paused && state.transcriptBuffer.length) {
      scheduleSummary(meetingId);
    }
  }
  if (msg.type === 'API_KEY_UPDATED') {
    Object.keys(meetingStates).forEach((id) => {
      const meeting = ensureMeetingState(id);
      if (meeting.transcriptBuffer.length && !meeting.paused) {
        meeting.lastError = null;
        meeting.status = 'Summarizing';
        scheduleSummary(id);
        broadcastMessage({ type: 'STATUS_UPDATED', status: meeting.status, meetingId: id });
      }
    });
    saveMeetingStates();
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
    state.generation += 1;
    state.transcriptBuffer = [];
    state.runningSummary = '';
    state.lastError = null;
    state.status = 'Captions detected';
    if (state.summarizeTimer) {
      clearTimeout(state.summarizeTimer);
      state.summarizeTimer = null;
    }
    saveMeetingStates();
    chrome.storage.local.set({ summary: '', lastError: null }).catch((error) => {
      console.error('[Meet Summarizer] Could not reset saved summary:', error);
    });
  }
  return true; // keep the message channel open for async sendResponse
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  stateRestoration.then((restored) => {
    if (!restored) {
      sendResponse({ error: 'Could not load saved extension state.' });
      return;
    }
    handleRuntimeMessage(msg, sender, sendResponse);
  }).catch((error) => {
    console.error('[Meet Summarizer] Could not handle extension message:', error);
    sendResponse({ error: 'Could not load saved extension state.' });
  });
  return true;
});

function scheduleSummary(meetingId) {
  const state = ensureMeetingState(meetingId);
  if (state.summarizeTimer || state.isSummarizing || state.paused) return;
  state.summarizeTimer = setTimeout(() => runSummarization(meetingId), SUMMARIZE_INTERVAL_MS);
}

async function runSummarization(meetingId) {
  const state = ensureMeetingState(meetingId);
  state.summarizeTimer = null;
  if (state.paused || state.isSummarizing || state.transcriptBuffer.length === 0) return;

  const lines = state.transcriptBuffer;
  state.transcriptBuffer = [];
  const chunk = lines.join('\n');
  const generation = state.generation;
  state.isSummarizing = true;

  try {
    const { apiKey, model } = await chrome.storage.local.get(['apiKey', 'model']);
    if (!apiKey) {
      throw new Error('OpenRouter API key is missing. Add it in the extension settings.');
    }

    state.status = 'Summarizing';
    broadcastMessage({ type: 'STATUS_UPDATED', status: state.status, meetingId });

    selectedModel = normalizeModel(model);
    if (selectedModel !== model) {
      await chrome.storage.local.set({ model: selectedModel });
    }
    const activeModel = selectedModel;

    const prompt = `You are maintaining a running summary of a live meeting transcript.

Existing summary:
${state.runningSummary || '(none yet)'}

New transcript chunk (most recent captions):
${chunk}

Update the summary. Keep it concise and bullet-pointed. Preserve key points, decisions, and action items already captured; merge in anything new. Return only the updated summary, no preamble.`;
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
      throw new Error(`API error ${res.status}: ${errText}`);
    }

    const data = await res.json();
    const text = data.choices?.[0]?.message?.content?.trim() || '';

    if (!text) throw new Error('OpenRouter returned an empty summary.');
    if (generation !== state.generation) return;

    await chrome.storage.local.set({
      summary: text,
      lastError: null,
      updatedAt: Date.now()
    });
    state.runningSummary = text;
    state.lastError = null;
    state.status = 'Up to date';
    broadcastMessage({ type: 'SUMMARY_UPDATED', summary: state.runningSummary, meetingId });
    broadcastMessage({ type: 'STATUS_UPDATED', status: state.status, meetingId });
  } catch (e) {
    if (generation === state.generation) {
      state.transcriptBuffer = lines.concat(state.transcriptBuffer);
      state.lastError = e.message || String(e);
      state.status = 'Error';
      console.error('[Meet Summarizer] Summarization failed:', e);
      broadcastMessage({ type: 'SUMMARY_ERROR', error: state.lastError, meetingId });
      broadcastMessage({ type: 'STATUS_UPDATED', status: state.status, meetingId });
    }
  } finally {
    state.isSummarizing = false;
    saveMeetingStates();
    if (!state.lastError && state.transcriptBuffer.length && !state.paused) {
      scheduleSummary(meetingId);
    }
  }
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

