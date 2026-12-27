<p align="center">
  <img src="./extension/icons/icon128.png" alt="WayDoc Govt Logo" width="96" height="96" />
</p>

<h1 align="center">WayDoc Govt — AI Portal Guide &amp; Form Assistant</h1>

<p align="center">
  Navigate <strong>any</strong> government website step-by-step with <strong>Groq AI</strong>, glowing on-screen button spotlights, automatic website-language instructions (Kannada, Hindi, Tamil, Telugu, English &amp; more), and safe local form auto-fill.
</p>

<p align="center">
  <a href="https://waydoc.vercel.app/">
    <img src="https://img.shields.io/badge/Visit-Website-0f172a?style=for-the-badge&logo=vercel&logoColor=white" alt="Visit WayDoc Govt Website" />
  </a>
  &nbsp;
  <a href="https://github.com/TEJAS-creator/WayDoc-Govt/releases/latest/download/waydoc-govt.zip">
    <img src="https://img.shields.io/badge/Download-waydoc--govt.zip-10b981?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Download WayDoc Govt Chrome Extension" />
  </a>
</p>

> **No API keys are hardcoded.** Secrets live only in your local `.env` file (gitignored) or inside your browser's local `chrome.storage.local` if you choose Direct Mode.

<p align="center">
  <img src="./assets/waydoc-extension-preview.jpg" alt="WayDoc Govt Chrome Extension Side Panel Preview" width="360" />
</p>

---

## Download & Install (For Users — 1 Minute)

1. **[Download WayDoc Govt (`waydoc-govt.zip`)](https://github.com/TEJAS-creator/WayDoc-Govt/releases/latest/download/waydoc-govt.zip)** (auto-downloads the latest release).
2. Unzip the downloaded `waydoc-govt.zip` folder on your computer.
3. Open `chrome://extensions` in Google Chrome and turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped folder.
5. Pin **WayDoc Govt** in your toolbar, open **⚙ Settings**, and paste a free Groq API key from [console.groq.com/keys](https://console.groq.com/keys) (stored strictly in your browser).

---

## 1. Developer Setup (Optional: `.env` + Local Groq Proxy)

1. Get a free API key from [Groq Console](https://console.groq.com/keys).
2. Open [`.env`](./.env) (created from [`.env.example`](./.env.example)) and add your key:
   ```env
   GROQ_API_KEY=gsk_your_real_key_here
   GROQ_MODEL=qwen/qwen3.8-27b
   PORT=8787
   ```
3. Start the zero-dependency proxy server (requires Node 18+):
   ```bash
   npm start
   ```
   You should see:
   ```
   WayDoc Govt Groq Proxy running at http://localhost:8787
   GROQ_API_KEY : Loaded from .env ✓
   ```

## 2. Optional: Direct Mode (No Server Needed)

If you don't want to run the proxy server, open the extension side panel, click the **⚙ Settings** button in the top right, and paste your Groq API key (`gsk_...`). It is stored strictly locally in `chrome.storage.local`.

## 3. Load the Extension in Chrome

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and pick the `extension/` folder
4. Pin **WayDoc Govt** and click its toolbar icon on any portal!

## 4. Try It Out

- **Passport Seva Kendra:** Open the portal, type *"How do I apply for a fresh passport?"*, and click **Guide Me**. Watch the side panel generate steps and highlight each button one-by-one with glowing numbered beacons right on the live page (with **Next →** right on the spotlight!).
- **Multilingual Portals (e.g. Kannada):** Open a Kannada website (`ಕನ್ನಡ`). WayDoc automatically detects the script, switches instructions + on-screen spotlight tooltips into **ಕನ್ನಡ**, and points out the website's language switcher if you want to change languages.
- **Safe Form Auto-Fill:** Save your citizen details once under **My Profile**, open an application form, and use **Form Helper → Preview & Auto-Fill Page**. Sensitive fields (OTP, CAPTCHA, passwords, file uploads) are always skipped, and forms are never auto-submitted.

## Project Structure

```
.
├── .env                  # Your private local Groq API key (gitignored)
├── .env.example          # Template for teammates
├── .gitignore            # Keeps .env out of git
├── package.json          # npm start / npm run check
├── server/
│   └── groq-proxy.js     # Zero-dependency Node proxy reading .env
└── extension/
    ├── manifest.json     # Manifest V3 config
    ├── background.js     # Side panel launcher, DOM relay & Groq API bridge
    ├── content.js        # DOM scanner, language detector, spotlight stepper & auto-fill
    ├── sidepanel.html    # Glassmorphic Side Panel UI (AI Guide, Form Helper, Profile, Settings)
    ├── sidepanel.css     # Dark charcoal + emerald/amber glassmorphic theme
    └── sidepanel.js      # Prompt flow, step player, language UI & smart field mapper
```
