const summaryEl = document.getElementById('summary');
const statusEl = document.getElementById('status');

function render(summary, pendingLines, error) {
  if (error) {
    statusEl.innerHTML = `<span style="color: red; word-break: break-all;">Error: ${error}</span>`;
  } else {
    summaryEl.textContent = summary && summary.length > 0 ? summary : 'Waiting for conversation…';
    if (typeof pendingLines === 'number') {
      statusEl.textContent = pendingLines > 0 ? `${pendingLines} new caption line(s) queued…` : 'Up to date';
    }
  }
}

chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
  render(res?.summary, res?.pendingLines, res?.error);
});

// Live updates while the popup is open
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'SUMMARY_UPDATED') {
    render(msg.summary, 0, null);
  }
  if (msg.type === 'SUMMARY_ERROR') {
    render(null, 0, msg.error);
  }
});

