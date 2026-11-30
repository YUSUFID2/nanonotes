# NanoNotes — Hybrid AI Notes

Offline-first note-taking app for the **#BuildHybridAI** hackathon (Devpost, $30K).
Gemini Nano (Chrome built-in Prompt API) summarises and organises your notes
**on-device, with no internet**. Firebase AI Logic (Gemini cloud) is the
fallback for long documents when you're online. That is the "hybrid AI".

- **Category:** Web · **AI use:** Medium · **Firebase AI Logic:** yes (cloud fallback)
- **License:** Apache-2.0 (see `LICENSE`)
- **No build step, no dependencies, no tracking.** Open the file and it works.

## Quick start

**Option A — double-click:** open `index.html` in Chrome. Everything runs
locally; notes are stored in the browser's localStorage.

**Option B — local server (recommended for the demo video):**

```bash
cd buildhybridai
python3 -m http.server 8000
# open http://localhost:8000
```

## What it does

- Add / edit / delete notes (auto-saved to localStorage), search, auto-tag.
- **Summarise (on-device):** uses the Chrome Prompt API (Gemini Nano) when
  available. If the model isn't ready, the app says so and uses the built-in
  local extractive summariser instead — always labelled with its source.
- **Summarise (cloud):** uses Firebase AI Logic (Gemini cloud). Disabled
  until you configure Firebase below; the button shows a clear error until then.
- **Organise all:** auto-tags every untagged note (on-device when possible,
  local keywords otherwise).
- The header badge always shows which engine is active — no silent fallbacks.

## Trying Gemini Nano (on-device)

The Prompt API needs **Chrome 138+** (desktop) with the on-device model.
In the browser, open `chrome://flags` and enable:

1. `#prompt-api-for-gemini-nano` → **Enabled**
2. `#optimization-guide-on-device-model` → **Enabled (BypassPerfRequirement)**
3. Restart Chrome, then open `chrome://components` → **Optimization Guide
   On Device Model** → "Check for update" (downloads the model, ~1.5 GB,
   one-time).
4. Reload NanoNotes. The badge should read **"On-device AI: Gemini Nano ready"**.

You can verify in DevTools console: `await LanguageModel.availability()`
should return `"available"`. If it returns `"downloadable"` or
`"unavailable"`, NanoNotes still works — summaries come from the local
extractive fallback and are labelled as such.

## Enabling the cloud fallback (Firebase AI Logic)

The app ships with **placeholder config only** — no real keys anywhere.
To enable the cloud path, do this once in the Firebase console
(console.firebase.google.com — free Spark plan is enough):

1. **Create a project** (or open your existing one).
2. **Register a Web app:** Project settings → Your apps → `</>` Web app →
   give it a nickname → copy the `firebaseConfig` object.
3. **Paste it into `app.js`:** replace the placeholder values in
   `FIREBASE_CONFIG` (`apiKey`, `authDomain`, `projectId`,
   `storageBucket`, `messagingSenderId`, `appId`) with the real values.
   Never commit real keys to a public repo if the repo is shared — for this
   demo they live only in your local copy.
4. **Enable the AI Logic API:** in Google Cloud Console for the same project,
   enable **Firebase AI Logic API** (and billing is NOT required for the
   Gemini Developer API path used here; the free tier applies).
5. **(Optional, recommended) Enable App Check** — see below.
6. Reload NanoNotes. The status line will say the cloud fallback is
   **configured**. "Summarise (cloud)" now calls Gemini in the cloud.

## Enabling App Check (web, reCAPTCHA v3)

App Check protects the Firebase backend from abuse. Steps in the Firebase
console (free):

1. **Get a reCAPTCHA v3 site key:** go to the
   [reCAPTCHA admin console](https://www.google.com/recaptcha/admin),
   register a site with type **reCAPTCHA v3**, add your domain
   (for local testing: `localhost`), copy the **site key**.
2. **Register the app in App Check:** Firebase console → **App Check** →
   your Web app → **Register** → choose **reCAPTCHA v3** → paste the site
   key → Save.
3. **Paste the site key into `app.js`:** set `APP_CHECK_CONFIG.siteKey`
   to your reCAPTCHA v3 site key (replace the `YOUR_…` placeholder).
4. Reload NanoNotes. App Check initialises on startup (token auto-refresh
   on). If it is not configured, the app still works — App Check is
   optional for the demo and is never silently claimed as active.

> **Honest status:** App Check and the Firebase cloud path are
> **placeholders in this repo** until you do the steps above. The code
> is written and guarded; nothing is faked as "already enabled".

## Tests

```bash
node --test tests/core.test.js
```

18 automated tests, no dependencies: note store CRUD, local summariser and
tagger, config validation, Prompt API detection and the summary
orchestration (on-device / cloud / local) with a mocked `LanguageModel`.
See `BUILD-REPORT.md` for the latest run.

> The real Gemini Nano API cannot be tested in this Linux VM (no Chrome
> with the Prompt API here). The on-device path is implemented against
> the published Prompt API (`LanguageModel.availability()` /
> `LanguageModel.create()` / `session.prompt()`) and tested with a mock;
> verify it live in Chrome using the steps above.

## Project structure

```
index.html      UI shell (sidebar, editor, summary panel)
app.js          All logic: store, local AI fallback, Prompt API, Firebase AI Logic, App Check, UI
styles.css      Styling (no frameworks)
tests/          Automated tests (node --test)
README.md       This file
LICENSE         Apache-2.0
BUILD-REPORT.md What was built, test results, honest limitations
SUBMISSION-DRAFT.md  Devpost submission text (paste-ready)
```

## Privacy

Notes never leave your device unless you press **"Summarise (cloud)"** —
that sends only the note text to Gemini via Firebase AI Logic. The
on-device path and the local fallback send nothing anywhere.
