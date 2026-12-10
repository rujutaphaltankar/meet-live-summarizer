const input = document.getElementById('apiKey');
const modelSelect = document.getElementById('model');
const savedLabel = document.getElementById('saved');

chrome.storage.local.get(['apiKey', 'model'], ({ apiKey, model }) => {
  if (apiKey) input.value = apiKey;
  if (model) modelSelect.value = model;
});

document.getElementById('save').addEventListener('click', async () => {
  const model = modelSelect.value;
  await chrome.storage.local.set({ apiKey: input.value.trim(), model });
  chrome.runtime.sendMessage({ type: 'API_KEY_UPDATED' }).catch((error) => {
    console.warn('[Meet Summarizer] Could not notify the background worker:', error);
  });
  savedLabel.textContent = 'Saved ✓';
  setTimeout(() => (savedLabel.textContent = ''), 1500);
});
