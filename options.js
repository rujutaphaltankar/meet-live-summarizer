const input = document.getElementById('apiKey');
const savedLabel = document.getElementById('saved');

chrome.storage.local.get('apiKey', ({ apiKey }) => {
  if (apiKey) input.value = apiKey;
});

document.getElementById('save').addEventListener('click', async () => {
  await chrome.storage.local.set({ apiKey: input.value.trim() });
  savedLabel.textContent = 'Saved ✓';
  setTimeout(() => (savedLabel.textContent = ''), 1500);
});
