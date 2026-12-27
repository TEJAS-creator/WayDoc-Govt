# Chrome Web Store Listing & Launch Kit — WayDoc Govt

## 1. Store Listing Copy

**Name:**
`WayDoc Govt — AI Portal Guide & Form Assistant`

**Short Summary (max 132 chars):**
`Navigate any government portal step-by-step with glowing AI spotlights, 12+ Indian languages, and safe local form auto-fill.`

**Detailed Description:**
Confused by complex government websites? **WayDoc Govt** turns any national, state, or municipal portal into a simple, guided step-by-step walkthrough.

### Key Features
- **Glowing On-Page Spotlights:** Ask *"How do I apply for a fresh passport?"* or *"Where do I check my application status?"* and watch WayDoc highlight the exact button or link to click next—right on the live page.
- **Auto-Follows Multi-Page Flows:** Keep **Auto · On** enabled and WayDoc automatically scans the next page after you click, continuing your guide without starting over.
- **12+ Indian & English Languages:** Automatically detects portals in Kannada (`ಕನ್ನಡ`), Hindi (`हिन्दी`), Tamil (`தமிழ்`), Telugu (`తెలుగు`), Malayalam, Marathi, Bengali, Gujarati, Punjabi, Odia, Urdu, and English—and translates instructions + on-screen spotlights into your chosen language.
- **Safe Local Form Auto-Fill:** Save your citizen details once in **My Profile** and preview-fill application forms in one click. Sensitive fields (OTP, CAPTCHA, passwords, file uploads) are **always skipped**, and forms are **never auto-submitted**.
- **Full Desktop View:** Automatically fits wide desktop government portals cleanly beside the Chrome Side Panel so menus and login buttons never get cut off.
- **100% Private:** Your profile and optional Groq API key stay strictly in `chrome.storage.local` on your device.

### Getting Started
1. Click the **WayDoc Govt** icon on any portal to open the Side Panel.
2. Click **⚙ Settings** and paste a free Groq API key from `console.groq.com/keys` (or connect your local `.env` proxy).
3. Type what you want to do and click **Guide Me**!

---

## 2. Chrome Web Store Permission Justifications (Copy-Paste for Review Form)

- **Why `<all_urls>` host permission?**
  > Government and citizen-service portals do not share a single domain—they span thousands of federal, state, district, and municipal domains worldwide (`.gov`, `.gov.in`, `.nic.in`, state portals, utility boards, scholarship portals, etc.). `<all_urls>` is required so users can invoke the step-by-step guide and form helper on any portal they visit. The extension only scans or modifies the DOM when the user opens the Side Panel and actively uses the guide or form helper.
- **Why `scripting`?**
  > Used to inject the spotlight overlay and read visible form/button metadata on the active tab when the user requests step-by-step guidance or form auto-fill preview.
- **Why `storage`?**
  > Used strictly to persist the user's local citizen profile for form auto-fill, language preference, and AI settings inside `chrome.storage.local`. No data is synced or sent to any WayDoc server.
- **Why `sidePanel` & `activeTab`?**
  > Displays the interactive step-by-step guide beside the active government portal and interacts with the current tab on user action.

---

## 3. Packaging Command for Chrome Web Store Upload
Zip **only** the `extension/` folder contents (so `manifest.json` is at the root of the `.zip`):
```powershell
Compress-Archive -Path .\extension\* -DestinationPath .\waydoc-govt-v2.0.0.zip -Force
```

---

## 4. Growth & Traffic Checklist
1. **5 Store Screenshots (`1280x800`):**
   - Screenshot 1: Glowing numbered spotlight on Passport Seva / DigiLocker with Side Panel open.
   - Screenshot 2: Kannada / Hindi automatic language detection + translated on-screen tooltip.
   - Screenshot 3: Safe Form Auto-Fill preview showing OTP/CAPTCHA skipped.
   - Screenshot 4: Full Desktop View toggle keeping wide portals legible beside the Side Panel.
   - Screenshot 5: Privacy-first local profile & free Groq API key setup.
2. **30-Second Demo Video (YouTube + Reels + Shorts + X):**
   - Hook (0–3s): *"Government websites are a maze. Watch AI highlight every single button for you."*
   - Demo (3–22s): Open portal -> type question -> glowing spotlight jumps from button 1 to 2 -> switch to Kannada/Hindi -> auto-fill form.
   - CTA (22–30s): *"Free on Chrome Web Store — search WayDoc Govt."*
3. **Launch Communities:** Product Hunt, Reddit (`r/india`, `r/developersIndia`, `r/chrome_extensions`), Hacker News (`Show HN`), and LinkedIn.
