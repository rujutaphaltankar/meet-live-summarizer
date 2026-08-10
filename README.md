# Meet Live Summarizer

A Google Chrome extension that generates a real-time, running, bullet-pointed summary of a Google Meet call directly on your screen.

---

## Features

- 🎙️ **Real-time Caption Scraping**: Automatically grabs live caption text from Google Meet.
- ⚡ **Low-Latency Updates**: Summarization runs every 6 seconds to provide quick, immediate context so you can join the conversation confidently.
- 📺 **On-Screen Floating Panel**: A beautiful, glassmorphic overlay panel injected directly into the Google Meet window.
- 🔍 **Collapsible UI**: Minimize the floating panel into a small `📝` badge at any time to keep your screen clean.
- 🔧 **OpenRouter API Integration**: Leverages Claude 3.5 Sonnet via OpenRouter for high-quality summarizing.
- 🚨 **Visual Error Handling**: Displays connectivity and API authentication errors directly on the screen and in the popup for easy debugging.

---

## File Architecture

- [manifest.json](manifest.json): Registers permissions, scripts, popup, and options page.
- [content.js](content.js): Injected into Google Meet. Scrapes captions and renders the floating UI panel.
- [background.js](background.js): Manages the API calls to OpenRouter, buffers caption text, and broadcasts summaries.
- [options.html](options.html) / [options.js](options.js): Settings page to configure the OpenRouter API Key.
- [popup.html](popup.html) / [popup.js](popup.js): Extension toolbar popup UI showing the current summary.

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

3. **Configure API Key**:
   - Right-click the extension icon in your toolbar and select **Options** (or click **Set API key / settings** in the extension popup).
   - Enter your OpenRouter API Key (e.g. `sk-or-v1-...`) and click **Save**.

4. **Run Google Meet**:
   - Start or join a Google Meet call.
   - Click the **"CC"** button in Google Meet to turn on captions.
   - The floating summary overlay will appear on the right side of the screen and start updating live!
