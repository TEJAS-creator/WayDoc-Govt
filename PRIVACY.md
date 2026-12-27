# Privacy Policy — WayDoc Govt

**Last updated:** December 27, 2026

WayDoc Govt ("the Extension") is designed with privacy first. We do not collect, sell, rent, or store your personal data on any WayDoc-owned servers.

## 1. Data Stored Locally in Your Browser
- **Citizen Profile & Form Auto-Fill Data:** Any personal details you enter under **My Profile** (such as name, date of birth, address, email, or phone number) are stored **exclusively in your browser's `chrome.storage.local`** on your device.
- **Settings & API Key:** Your selected Groq model, language preference, and optional Groq API key are stored **exclusively in `chrome.storage.local`**.

## 2. Website Content & AI Requests
- When you click **Guide Me** or **Scan**, the Extension reads visible interactive elements (buttons, links, headings, and form field labels—never passwords, OTPs, or CAPTCHA values) on the active tab so it can generate step-by-step navigation instructions.
- That page structure snapshot and your question are sent **only** to the AI endpoint you configured:
  - **Direct Mode:** Directly from your browser to `https://api.groq.com/openai/v1/chat/completions` using your own Groq API key.
  - **Proxy Mode:** To the local or self-hosted proxy URL you configured (default: `http://localhost:8787`).
- **Sensitive fields** (passwords, OTPs, CAPTCHAs, credit/debit card inputs, and file uploads) are never auto-filled and forms are never auto-submitted.

## 3. Permissions Used
- `sidePanel`: Displays the WayDoc Govt assistant in Chrome's side panel.
- `activeTab` & `scripting`: Scans the active portal's interactive elements and renders on-page glowing step spotlights when you request guidance.
- `storage`: Saves your local citizen profile, language preference, and AI settings on your device.
- `<all_urls>` host permission: Required because government and citizen service portals operate across thousands of distinct national, state, and municipal domains (`.gov`, `.gov.in`, `.nic.in`, state portals, etc.).

## 4. Third-Party Services
If you use Direct Mode, requests to the Groq API are subject to [Groq's Privacy Policy](https://groq.com/privacy-policy/).

## 5. Data Deletion
You can delete all saved profile data at any time inside the Extension via **My Profile → Clear → Delete**, or by uninstalling the Extension.
