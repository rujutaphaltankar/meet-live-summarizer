const summaryEl = document.getElementById('summary');
const statusEl = document.getElementById('status');
const savedNotesListEl = document.getElementById('saved-notes-list');
const pauseBtn = document.getElementById('pause');
let isPaused = false;

function render(summary, pendingLines, error) {
  if (error) {
    summaryEl.textContent = 'Waiting for conversation…';
    statusEl.innerHTML = `<span style="color: red; word-break: break-all;">Error: ${error}</span>`;
    return;
  }

  summaryEl.textContent = summary && summary.length > 0 ? summary : 'Waiting for conversation…';
  if (typeof pendingLines === 'number') {
    statusEl.textContent = pendingLines > 0 ? `${pendingLines} new caption line(s) queued…` : 'Up to date';
  }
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

function renderSavedNotes(notes) {
  savedNotesListEl.replaceChildren();
  if (!notes.length) {
    savedNotesListEl.textContent = 'No saved notes yet.';
    return;
  }

  notes.forEach((note) => {
    const noteEl = document.createElement('article');
    noteEl.className = 'saved-note';
    const timeEl = document.createElement('time');
    timeEl.textContent = new Date(note.savedAt).toLocaleString();
    const textEl = document.createElement('div');
    textEl.textContent = note.text;
    noteEl.append(timeEl, textEl);
    savedNotesListEl.appendChild(noteEl);
  });
}

safeSendMessage({ type: 'GET_STATE' }, (res) => {
  render(res?.summary, res?.pendingLines, res?.error);
  if (res?.status) statusEl.textContent = res.status;
  isPaused = Boolean(res?.paused);
  pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
});

pauseBtn.addEventListener('click', () => {
  isPaused = !isPaused;
  pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
  statusEl.textContent = isPaused ? 'Paused' : 'Captions detected';
  safeSendMessage({ type: isPaused ? 'PAUSE' : 'RESUME' });
});

safeSendMessage({ type: 'GET_SAVED_NOTES' }, (res) => {
  renderSavedNotes(Array.isArray(res?.savedNotes) ? res.savedNotes : []);
});

// Live updates while the popup is open
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'SUMMARY_UPDATED') {
    render(msg.summary, 0, null);
  }
  if (msg.type === 'STATUS_UPDATED') {
    statusEl.textContent = msg.status;
  }
  if (msg.type === 'SUMMARY_ERROR') {
    render(null, 0, msg.error);
  }
});

