# Meet Live Summarizer

A Google Chrome extension that generates a real-time, running, bullet-pointed summary of a Google Meet call directly on your screen.

---

## Features

- 🎙️ **Real-time Caption Scraping**: Automatically grabs live caption text from Google Meet.
- ⚡ **Low-Latency Updates**: Summarization runs every 6 seconds to provide quick, immediate context so you can join the conversation confidently.
- 📺 **On-Screen Floating Panel**: A beautiful, glassmorphic overlay panel injected directly into the Google Meet window.
- 🔍 **Collapsible UI**: Minimize the floating panel into a small `📝` badge at any time to keep your screen clean.
- 🔧 **OpenRouter API Integration**: Uses your selected OpenRouter model. The default is `openai/gpt-4o-mini`.
- 🚨 **Visual Error Handling**: Displays connectivity and API authentication errors directly on the screen and in the popup for easy debugging.

---

## File Architecture

- [manifest.json](manifest.json): Registers permissions, scripts, popup, and options page.
- [content.js](content.js): Injected into Google Meet. Scrapes captions and renders the floating UI panel.
- [background.js](background.js): Manages the API calls to OpenRouter, buffers caption text, and broadcasts summaries.
- [options.html](options.html) / [options.js](options.js): Settings page to configure the OpenRouter API Key.
- [popup.html](popup.html) / [popup.js](popup.js): Extension toolbar popup UI showing the current summary.
- [PRIVACY.md](PRIVACY.md): Data handling and privacy information.

---

## Permissions

- **Storage** keeps the user's API key, pending caption text, summaries, and saved notes in local extension storage.
- **Active tab** lets the popup identify the current Google Meet tab so its summary and pause control target the right meeting.
- **Downloads** saves a note when the user selects **Save note**.
- **Google Meet access** reads captions from Meet pages; **OpenRouter access** sends caption text and the current summary for summarization.

## Tests

Run the focused checks with `node background.test.js` and `node caption-detection.test.js`.

---

## Installation & Setup

1. **Clone the Repository**:
   ```bash
   git clone https://github.com/rujutaphaltankar/meet-live-summarizer.git
   ```

2. **Load in Chrome**:
   - Open Chrome and navigate to `chrome://extensions/`.
   - Enable **Developer mode** (toggle in the top-right corner).
   - Click **Load unpacked** and select the root directory of this project (`meet-live-summarizer`).

3. **Configure your API key**:
   - Right-click the extension icon in your toolbar and select **Options** (or click **Set API key / settings** in the extension popup).
   - Create an OpenRouter account and API key, then enter it and click **Save**. You are responsible for any OpenRouter usage charges.

4. **Run Google Meet**:
   - Start or join a Google Meet call.
   - Click the **"CC"** button in Google Meet to turn on captions.
   - The floating summary overlay will appear and start updating. Caption text and the current summary are sent to OpenRouter for processing.

## Sharing and publishing

- For testing or source-based sharing, users can install the unpacked extension using the steps above and supply their own OpenRouter key.
- For a general Chrome audience, package the extension and submit it to the Chrome Web Store. The listing needs accurate permission and data-use disclosures, screenshots, and a public privacy policy; store review is required before public listing.
- Do not bundle or publish an API key. This project uses a per-user key and does not provide a shared hosted service.
- Review [PRIVACY.md](PRIVACY.md) before publishing and host a publicly accessible copy for the store listing.
