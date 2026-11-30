/**
 * NanoNotes — Hybrid AI note-taking (offline-first)
 * #BuildHybridAI entry — Devpost, 30 Nov 2026
 *
 * Hybrid story:
 *  1. ON-DEVICE (primary): Chrome built-in Prompt API (Gemini Nano) summarises
 *     and organises notes locally, no internet needed.
 *  2. CLOUD (fallback): Firebase AI Logic (Gemini cloud) for long documents
 *     when online — requires the user to fill FIREBASE_CONFIG below.
 *  3. LOCAL FALLBACK: deterministic extractive summariser + keyword tagger,
 *     so the app always works even when neither AI path is available.
 *
 * No API keys or secrets are stored in this file. FIREBASE_CONFIG below holds
 * obvious placeholders only; the cloud path stays disabled until the user
 * fills real values (see README.md).
 */

'use strict';

/* ------------------------------------------------------------------ */
/* Configuration (placeholders only — no real keys)                     */
/* ------------------------------------------------------------------ */

const FIREBASE_CONFIG = {
  apiKey: 'YOUR_API_KEY',
  authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
  projectId: 'YOUR_PROJECT_ID',
  storageBucket: 'YOUR_PROJECT_ID.firebasestorage.app',
  messagingSenderId: 'YOUR_MESSAGING_SENDER_ID',
  appId: 'YOUR_APP_ID',
};

// reCAPTCHA v3 site key for Firebase App Check (web). Placeholder only.
const APP_CHECK_CONFIG = {
  siteKey: 'YOUR_RECAPTCHA_V3_SITE_KEY',
};

const STORAGE_KEY = 'nanonotes-v1';
const MAX_SUMMARY_SENTENCES = 3;
const MAX_TAGS = 5;

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function uid() {
  return 'n_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function isPlaceholder(value) {
  return typeof value !== 'string' || value.trim() === '' || value.startsWith('YOUR_');
}

function isFirebaseConfigured(config) {
  if (!config || typeof config !== 'object') return false;
  return ['apiKey', 'authDomain', 'projectId', 'appId']
    .every((k) => !isPlaceholder(config[k]));
}

function isAppCheckConfigured(config) {
  return !!config && !isPlaceholder(config.siteKey);
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'at',
  'by', 'for', 'with', 'about', 'against', 'between', 'into', 'through',
  'during', 'before', 'after', 'above', 'below', 'to', 'from', 'up', 'down',
  'in', 'out', 'on', 'off', 'over', 'under', 'again', 'further', 'once',
  'here', 'there', 'all', 'any', 'both', 'each', 'few', 'more', 'most',
  'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so',
  'than', 'too', 'very', 'can', 'will', 'just', 'should', 'now', 'is', 'are',
  'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'having', 'do',
  'does', 'did', 'doing', 'would', 'could', 'shall', 'may', 'might', 'must',
  'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us',
  'them', 'my', 'your', 'his', 'its', 'our', 'their', 'this', 'that',
  'these', 'those', 'am', 'of', 'as', 'yang', 'dan', 'di', 'ke', 'dari',
  'untuk', 'dengan', 'pada', 'adalah', 'ini', 'itu', 'saya', 'kamu',
]);

function splitSentences(text) {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function tokenize(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
}

/* ------------------------------------------------------------------ */
/* Local fallback: extractive summariser + keyword tagger              */
/* ------------------------------------------------------------------ */

/**
 * Deterministic extractive summary: scores sentences by keyword frequency
 * (plus a small bonus for the opening sentence) and returns the top ones
 * in their original order. Pure function — no network, no model.
 */
function summarizeFallback(text, maxSentences) {
  const clean = (text || '').trim();
  if (!clean) return '';
  const sentences = splitSentences(clean);
  if (sentences.length <= (maxSentences || MAX_SUMMARY_SENTENCES)) {
    return sentences.join(' ');
  }
  const limit = maxSentences || MAX_SUMMARY_SENTENCES;
  const freq = new Map();
  for (const w of tokenize(clean)) freq.set(w, (freq.get(w) || 0) + 1);

  const scored = sentences.map((s, i) => {
    let score = 0;
    for (const w of tokenize(s)) score += freq.get(w) || 0;
    if (i === 0) score += 2; // opening sentence usually frames the note
    return { i, s, score };
  });
  const picked = scored
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s);
  return picked.join(' ');
}

/**
 * Keyword tag suggestion: most frequent content words, top N.
 */
function suggestTagsFallback(text, maxTags) {
  const clean = (text || '').trim();
  if (!clean) return [];
  const freq = new Map();
  for (const w of tokenize(clean)) freq.set(w, (freq.get(w) || 0) + 1);
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxTags || MAX_TAGS)
    .map(([w]) => w);
}

/* ------------------------------------------------------------------ */
/* Note store (localStorage-backed, injectable storage for tests)      */
/* ------------------------------------------------------------------ */

function createStore(storage, key) {
  const backend = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  const storeKey = key || STORAGE_KEY;

  function loadAll() {
    if (!backend) return [];
    try {
      const raw = backend.getItem(storeKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveAll(notes) {
    if (!backend) return false;
    try {
      backend.setItem(storeKey, JSON.stringify(notes));
      return true;
    } catch (e) {
      return false;
    }
  }

  // Monotonic sequence: tiebreaker when two notes share a millisecond.
  let seqCounter = loadAll().reduce((m, n) => Math.max(m, n.seq || 0), 0);

  return {
    list() {
      return loadAll().sort((a, b) => (b.updatedAt - a.updatedAt) || ((b.seq || 0) - (a.seq || 0)));
    },
    get(id) {
      return loadAll().find((n) => n.id === id) || null;
    },
    add(data) {
      const now = Date.now();
      const note = {
        id: uid(),
        seq: ++seqCounter,
        title: (data.title || '').trim() || 'Untitled note',
        body: data.body || '',
        tags: Array.isArray(data.tags) ? data.tags : [],
        summary: '',
        summarySource: '',
        createdAt: now,
        updatedAt: now,
      };
      const notes = loadAll();
      notes.push(note);
      saveAll(notes);
      return note;
    },
    update(id, patch) {
      const notes = loadAll();
      const note = notes.find((n) => n.id === id);
      if (!note) return null;
      Object.assign(note, patch, { updatedAt: Date.now() });
      saveAll(notes);
      return note;
    },
    remove(id) {
      const notes = loadAll().filter((n) => n.id !== id);
      saveAll(notes);
      return true;
    },
    search(query) {
      const q = (query || '').trim().toLowerCase();
      if (!q) return this.list();
      return this.list().filter((n) =>
        (n.title + '\n' + n.body + '\n' + (n.tags || []).join(' ')).toLowerCase().includes(q));
    },
    count() {
      return loadAll().length;
    },
    clear() {
      saveAll([]);
    },
  };
}

/* ------------------------------------------------------------------ */
/* On-device AI: Chrome built-in Prompt API (Gemini Nano)              */
/* ------------------------------------------------------------------ */

/**
 * Returns a normalised Prompt API handle, or null when the browser has none.
 * Supports the current `LanguageModel` global and the older `window.ai`
 * (ai.languageModel) shape.
 */
function getNanoAPI(scope) {
  const g = scope || globalThis;
  if (g.LanguageModel && typeof g.LanguageModel.availability === 'function') {
    return g.LanguageModel;
  }
  if (g.ai && g.ai.languageModel && typeof g.ai.languageModel.availability === 'function') {
    return g.ai.languageModel;
  }
  return null;
}

/**
 * 'available' | 'downloadable' | 'unavailable' | 'unsupported'
 */
async function detectNano(scope) {
  const api = getNanoAPI(scope);
  if (!api) return 'unsupported';
  try {
    const status = await api.availability();
    if (status === 'available' || status === 'readily') return 'available';
    if (status === 'downloadable' || status === 'after-download') return 'downloadable';
    return 'unavailable';
  } catch (e) {
    return 'unavailable';
  }
}

async function summarizeWithNano(text, scope) {
  const api = getNanoAPI(scope);
  if (!api) throw new Error('Prompt API not available in this browser');
  const session = await api.create({
    systemPrompt: 'You are a concise note summariser. Summarise the note in 2-3 short sentences, keeping the key facts. Reply in the same language as the note.',
  });
  try {
    const out = await session.prompt(
      'Summarise this note:\n\n' + text,
    );
    return (out || '').trim();
  } finally {
    if (typeof session.destroy === 'function') session.destroy();
  }
}

async function tagWithNano(text, scope) {
  const api = getNanoAPI(scope);
  if (!api) throw new Error('Prompt API not available in this browser');
  const session = await api.create({
    systemPrompt: 'You suggest short lowercase tags for notes. Reply with 3-5 tags separated by commas, nothing else.',
  });
  try {
    const out = await session.prompt('Suggest tags for this note:\n\n' + text);
    return (out || '')
      .split(',')
      .map((t) => t.trim().toLowerCase().replace(/[^a-z0-9-]/g, ''))
      .filter(Boolean)
      .slice(0, MAX_TAGS);
  } finally {
    if (typeof session.destroy === 'function') session.destroy();
  }
}

/* ------------------------------------------------------------------ */
/* Cloud AI: Firebase AI Logic (Gemini cloud) — placeholder-guarded    */
/* ------------------------------------------------------------------ */

/**
 * Cloud summarise via Firebase AI Logic. Dynamic import so the app loads
 * fine without Firebase. Throws a clear error when config is placeholder.
 * In the browser this imports the Firebase JS SDK from the Google CDN.
 */
async function summarizeWithCloud(text, config) {
  const cfg = config || FIREBASE_CONFIG;
  if (!isFirebaseConfigured(cfg)) {
    throw new Error('Firebase not configured — fill FIREBASE_CONFIG in app.js (see README.md)');
  }
  // Dynamic imports: only fetched when a real config is present.
  const { initializeApp, getApps } = await import('https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js');
  const { getAI, getGenerativeModel } = await import('https://www.gstatic.com/firebasejs/11.0.2/firebase-ai.js');
  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  const ai = getAI(app);
  const model = getGenerativeModel(ai, { model: 'gemini-2.0-flash' });
  const result = await model.generateContent(
    'Summarise this note in 2-3 short sentences, keeping the key facts. Reply in the same language as the note:\n\n' + text,
  );
  return (result.response.text() || '').trim();
}

/**
 * App Check initialisation (web: reCAPTCHA v3 provider). Only runs when
 * both Firebase and App Check are configured. Call once at startup.
 */
async function initAppCheck(config, appCheckConfig) {
  const cfg = config || FIREBASE_CONFIG;
  const ac = appCheckConfig || APP_CHECK_CONFIG;
  if (!isFirebaseConfigured(cfg) || !isAppCheckConfigured(ac)) {
    return { enabled: false, reason: 'App Check not configured (see README.md)' };
  }
  const { initializeApp, getApps } = await import('https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js');
  const { initializeAppCheck, ReCaptchaV3Provider } = await import('https://www.gstatic.com/firebasejs/11.0.2/firebase-app-check.js');
  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  initializeAppCheck(app, {
    provider: new ReCaptchaV3Provider(ac.siteKey),
    isTokenAutoRefreshEnabled: true,
  });
  return { enabled: true };
}

/* ------------------------------------------------------------------ */
/* Orchestration: pick the best available engine, always answer        */
/* ------------------------------------------------------------------ */

/**
 * Summarise a note. Mode:
 *  - 'auto'   : on-device first, then local fallback (default, offline-first)
 *  - 'nano'   : on-device only (throws when unavailable)
 *  - 'cloud'  : Firebase AI Logic first, then on-device, then local fallback
 *  - 'local'  : local extractive fallback only
 * Returns { text, source: 'nano' | 'cloud' | 'local' }.
 */
async function summarize(text, mode, deps) {
  const clean = (text || '').trim();
  if (!clean) return { text: '', source: 'local' };
  const d = deps || {};
  const nanoScope = d.scope || globalThis;
  const want = mode || 'auto';

  if (want === 'local') {
    return { text: summarizeFallback(clean), source: 'local' };
  }

  if (want === 'cloud') {
    try {
      const out = await summarizeWithCloud(clean, d.firebaseConfig);
      if (out) return { text: out, source: 'cloud' };
    } catch (e) {
      // fall through to on-device, then local
    }
  }

  if (want === 'auto' || want === 'nano' || want === 'cloud') {
    const status = await detectNano(nanoScope);
    if (status === 'available' || status === 'downloadable') {
      try {
        const out = await summarizeWithNano(clean, nanoScope);
        if (out) return { text: out, source: 'nano' };
      } catch (e) {
        if (want === 'nano') throw e;
      }
    } else if (want === 'nano') {
      throw new Error('Gemini Nano not available in this browser (status: ' + status + ')');
    }
  }

  return { text: summarizeFallback(clean), source: 'local' };
}

async function suggestTags(text, deps) {
  const clean = (text || '').trim();
  if (!clean) return [];
  const d = deps || {};
  const status = await detectNano(d.scope || globalThis);
  if (status === 'available' || status === 'downloadable') {
    try {
      const tags = await tagWithNano(clean, d.scope || globalThis);
      if (tags.length) return tags;
    } catch (e) {
      // fall through to local keyword tagging
    }
  }
  return suggestTagsFallback(clean);
}

/* ------------------------------------------------------------------ */
/* Browser UI wiring (skipped when loaded in Node for tests)           */
/* ------------------------------------------------------------------ */

function formatDate(ts) {
  try {
    return new Date(ts).toLocaleString(undefined, {
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
    });
  } catch (e) {
    return '';
  }
}

function el(id) {
  return document.getElementById(id);
}

function escapeHtml(s) {
  return (s || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

let store = null;
let currentId = null;
let aiStatus = 'checking';

function setStatus(msg) {
  const n = el('statusBar');
  if (n) n.textContent = msg;
}

function renderList(filter) {
  const list = el('notesList');
  if (!list) return;
  const notes = filter !== undefined ? store.search(filter) : store.list();
  if (!notes.length) {
    list.innerHTML = '<p class="empty">No notes yet. Click “New note” to start.</p>';
    return;
  }
  list.innerHTML = notes.map((n) => {
    const preview = (n.body || '').replace(/\s+/g, ' ').slice(0, 90);
    const tags = (n.tags || []).map((t) => '<span class="tag">' + escapeHtml(t) + '</span>').join('');
    return '<article class="note-item' + (n.id === currentId ? ' active' : '') + '" data-id="' + n.id + '">' +
      '<h3>' + escapeHtml(n.title) + '</h3>' +
      '<p>' + escapeHtml(preview) + '</p>' +
      '<div class="meta"><span>' + formatDate(n.updatedAt) + '</span>' + tags + '</div>' +
      '</article>';
  }).join('');
  list.querySelectorAll('.note-item').forEach((item) => {
    item.addEventListener('click', () => openNote(item.dataset.id));
  });
}

function openNote(id) {
  const note = store.get(id);
  if (!note) return;
  currentId = id;
  el('noteTitle').value = note.title;
  el('noteBody').value = note.body;
  el('noteTags').textContent = (note.tags || []).join(', ') || '—';
  el('summaryOut').textContent = note.summary || 'No summary yet.';
  el('summarySource').textContent = note.summary
    ? 'Source: ' + note.summarySource
    : '';
  el('deleteBtn').disabled = false;
  renderList(el('searchInput').value);
}

function newNote() {
  const note = store.add({ title: '', body: '' });
  currentId = note.id;
  el('noteTitle').value = '';
  el('noteBody').value = '';
  el('noteTags').textContent = '—';
  el('summaryOut').textContent = 'No summary yet.';
  el('summarySource').textContent = '';
  el('deleteBtn').disabled = false;
  el('noteTitle').focus();
  renderList(el('searchInput').value);
}

function saveCurrent() {
  if (!currentId) return;
  const title = el('noteTitle').value;
  const body = el('noteBody').value;
  store.update(currentId, { title: title.trim() || 'Untitled note', body });
  renderList(el('searchInput').value);
}

async function doSummarize(mode) {
  const body = el('noteBody').value.trim();
  if (!body) { setStatus('Write something in the note first.'); return; }
  const out = el('summaryOut');
  const src = el('summarySource');
  out.textContent = 'Summarising…';
  src.textContent = '';
  setStatus('Summarising (' + mode + ')…');
  try {
    const res = await summarize(body, mode);
    out.textContent = res.text || '(empty summary)';
    src.textContent = 'Source: ' + res.source +
      (res.source === 'nano' ? ' — Gemini Nano, on-device' :
        res.source === 'cloud' ? ' — Firebase AI Logic (Gemini cloud)' :
          ' — local extractive fallback');
    if (currentId) store.update(currentId, { summary: res.text, summarySource: res.source });
    setStatus('Summary ready (' + res.source + ').');
  } catch (e) {
    out.textContent = 'Summary failed: ' + e.message;
    setStatus('Summary failed: ' + e.message);
  }
}

async function doAutoTag() {
  const body = (el('noteTitle').value + '\n' + el('noteBody').value).trim();
  if (!body) { setStatus('Write something in the note first.'); return; }
  setStatus('Suggesting tags…');
  const tags = await suggestTags(body);
  el('noteTags').textContent = tags.join(', ') || '—';
  if (currentId) {
    store.update(currentId, { tags });
    renderList(el('searchInput').value);
  }
  setStatus(tags.length ? 'Tags suggested.' : 'No tags found.');
}

async function refreshAiStatus() {
  const badge = el('aiBadge');
  const detail = el('aiDetail');
  const status = await detectNano();
  aiStatus = status;
  const cloudReady = isFirebaseConfigured(FIREBASE_CONFIG);
  if (badge) {
    badge.textContent =
      status === 'available' ? 'On-device AI: Gemini Nano ready' :
      status === 'downloadable' ? 'On-device AI: Gemini Nano downloadable' :
      status === 'unavailable' ? 'On-device AI: unavailable' :
        'On-device AI: not supported in this browser';
    badge.className = 'badge ' + (status === 'available' ? 'ok' : status === 'downloadable' ? 'warn' : 'off');
  }
  if (detail) {
    detail.textContent =
      'Engine: ' + (status === 'available' ? 'Gemini Nano (Prompt API, on-device)' :
        status === 'downloadable' ? 'Gemini Nano — first use downloads the model' :
          'local extractive fallback') +
      ' · Cloud fallback (Firebase AI Logic): ' +
      (cloudReady ? 'configured' : 'not configured — fill FIREBASE_CONFIG to enable') +
      ' · App Check: ' + (isAppCheckConfigured(APP_CHECK_CONFIG) ? 'configured' : 'not configured');
  }
  const cloudBtn = el('summarizeCloudBtn');
  if (cloudBtn) cloudBtn.disabled = false; // clickable; shows a clear error when unconfigured
  setStatus('Ready. ' + store.count() + ' note(s) stored locally.');
}

function initBrowser() {
  store = createStore();
  el('newBtn').addEventListener('click', newNote);
  el('deleteBtn').addEventListener('click', () => {
    if (!currentId) return;
    if (window.confirm('Delete this note?')) {
      store.remove(currentId);
      currentId = null;
      el('noteTitle').value = '';
      el('noteBody').value = '';
      el('noteTags').textContent = '—';
      el('summaryOut').textContent = 'No summary yet.';
      el('summarySource').textContent = '';
      el('deleteBtn').disabled = true;
      renderList(el('searchInput').value);
      setStatus('Note deleted.');
    }
  });
  el('searchInput').addEventListener('input', (e) => renderList(e.target.value));
  el('noteTitle').addEventListener('input', saveCurrent);
  el('noteBody').addEventListener('input', saveCurrent);
  el('summarizeBtn').addEventListener('click', () => doSummarize('auto'));
  el('summarizeCloudBtn').addEventListener('click', () => doSummarize('cloud'));
  el('tagBtn').addEventListener('click', doAutoTag);
  el('organizeBtn').addEventListener('click', async () => {
    setStatus('Organising all notes…');
    for (const n of store.list()) {
      if (!n.tags || !n.tags.length) {
        const tags = await suggestTags(n.title + '\n' + n.body);
        if (tags.length) store.update(n.id, { tags });
      }
    }
    renderList(el('searchInput').value);
    setStatus('Done organising.');
  });
  renderList('');
  const notes = store.list();
  if (notes.length) openNote(notes[0].id);
  refreshAiStatus();
  initAppCheck().then((r) => {
    if (r.enabled) setStatus('App Check enabled.');
  }).catch(() => { /* App Check is optional; failure is non-fatal */ });
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initBrowser);
  } else {
    initBrowser();
  }
}

/* Node export for tests */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    FIREBASE_CONFIG,
    APP_CHECK_CONFIG,
    STORAGE_KEY,
    uid,
    isPlaceholder,
    isFirebaseConfigured,
    isAppCheckConfigured,
    splitSentences,
    tokenize,
    summarizeFallback,
    suggestTagsFallback,
    createStore,
    getNanoAPI,
    detectNano,
    summarizeWithNano,
    tagWithNano,
    summarizeWithCloud,
    initAppCheck,
    summarize,
    suggestTags,
  };
}
