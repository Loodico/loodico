/* Stapje — Dutch A2 → B1 trainer
 * Frontend only. Talks to YOUR server proxy (server.js or api.php), which holds the Claude API key.
 */
(() => {
"use strict";

const CFG = Object.assign({ apiUrl: "api/claude" }, window.STAPJE_CONFIG || {});
const UNITS = window.CURRICULUM;
const SECTIONS = window.SECTIONS;

/* ---------------- tiny DOM helper ---------------- */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const app = document.getElementById("app");
const nav = document.getElementById("nav");

function toast(msg, ms = 2600) {
  const t = h("div", { class: "toast" }, msg);
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add("show"));
  setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 300); }, ms);
}

/* ---------------- state ---------------- */
const STORE_KEY = "stapje-v1";
const defaults = () => ({
  xp: 0, streak: 0, lastDay: null, today: { day: null, xp: 0 },
  units: {}, review: [], writings: 0, convoTurns: 0,
  settings: { rate: 0.95, voiceURI: "", unlockAll: false, dailyGoal: 30, autoplay: true, convoLevel: "A2", convoSpeak: true, handsfree: false },
});
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (!raw) return defaults();
    const d = defaults();
    return { ...d, ...raw, today: { ...d.today, ...raw.today }, settings: { ...d.settings, ...raw.settings } };
  } catch { return defaults(); }
}
let S = load();
function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch {} }

const dayStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const yesterdayStr = () => { const d = new Date(); d.setDate(d.getDate() - 1); return dayStr(d); };
function todayXp() { return S.today.day === dayStr() ? S.today.xp : 0; }
function currentStreak() { return (S.lastDay === dayStr() || S.lastDay === yesterdayStr()) ? S.streak : 0; }
function addXp(n) {
  const today = dayStr();
  if (S.today.day !== today) S.today = { day: today, xp: 0 };
  S.today.xp += n; S.xp += n;
  if (S.lastDay !== today) {
    S.streak = S.lastDay === yesterdayStr() ? S.streak + 1 : 1;
    S.lastDay = today;
  }
  save();
}
const unitLessons = id => (S.units[id] && S.units[id].lessons) || 0;

/* ---------------- review queue (spaced repetition of mistakes) ---------------- */
const REVIEW_STEPS_DAYS = [1, 3, 7, 14];
function exKey(ex) { return JSON.stringify([ex.type, ex.sentence || ex.source || ex.text || ex.question || (ex.tokens || []).join(" ")]); }
function addReview(unitId, ex) {
  const clean = { ...ex }; delete clean._reviewId;
  const id = exKey(clean);
  const existing = S.review.find(r => r.id === id);
  if (existing) { existing.step = 0; existing.due = Date.now(); }
  else S.review.push({ id, unit: unitId, ex: clean, step: 0, due: Date.now() });
  if (S.review.length > 300) S.review.splice(0, S.review.length - 300);
  save();
}
function reviewSuccess(id) {
  const r = S.review.find(x => x.id === id); if (!r) return;
  r.step++;
  if (r.step > REVIEW_STEPS_DAYS.length) S.review = S.review.filter(x => x.id !== id);
  else r.due = Date.now() + REVIEW_STEPS_DAYS[r.step - 1] * 864e5;
  save();
}
const dueReview = () => S.review.filter(r => r.due <= Date.now());

/* ---------------- text matching ---------------- */
const norm = s => (s || "").toLowerCase().normalize("NFC")
  .replace(/[’‘`]/g, "'").replace(/[.,!?;:"“”„()¿¡…–—-]/g, " ").replace(/\s+/g, " ").trim();
function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j), cur = new Array(n + 1);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}
function checkAnswer(input, answers) {
  const n = norm(input); if (!n) return "wrong";
  let best = Infinity, bestLen = 1;
  for (const a of answers) { const na = norm(a); const d = lev(n, na); if (d < best) { best = d; bestLen = na.length; } }
  if (best === 0) return "correct";
  // typo tolerance only for longer answers — "of" vs "op" is a different word, not a typo
  if (bestLen >= 6 && best <= (bestLen >= 20 ? 2 : 1)) return "almost";
  return "wrong";
}
const NUMS = { "0":"nul","1":"een","2":"twee","3":"drie","4":"vier","5":"vijf","6":"zes","7":"zeven","8":"acht","9":"negen","10":"tien","11":"elf","12":"twaalf","20":"twintig" };
function speechNorm(s) { return norm(s).split(" ").map(w => NUMS[w] || w.replace(/^één$/, "een")).filter(Boolean); }
function wordSimilarity(said, target) {
  const A = speechNorm(said), B = speechNorm(target);
  if (!B.length) return 0;
  const m = A.length, n = B.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
  return Math.max(0, 1 - dp[m][n] / Math.max(m, n));
}
function shuffle(arr) { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/* ---------------- sounds ---------------- */
let actx;
function beep(ok) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const notes = ok ? [660, 880] : [300, 220];
    notes.forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = f; o.type = "sine"; o.connect(g); g.connect(actx.destination);
      const t = actx.currentTime + i * 0.09;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.15, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.start(t); o.stop(t + 0.2);
    });
  } catch {}
}

/* ---------------- voice: TTS + speech recognition ---------------- */
const Speech = {
  voices: [], rec: null,
  init() {
    if (!("speechSynthesis" in window)) return;
    const loadV = () => { this.voices = speechSynthesis.getVoices().filter(v => (v.lang || "").toLowerCase().replace("_", "-").startsWith("nl")); };
    loadV(); speechSynthesis.addEventListener?.("voiceschanged", loadV);
  },
  voice() {
    return this.voices.find(v => v.voiceURI === S.settings.voiceURI)
      || this.voices.find(v => /nl[-_]nl/i.test(v.lang) && /google|natural|online|neural|premium|enhanced/i.test(v.name))
      || this.voices.find(v => /nl[-_]nl/i.test(v.lang)) || this.voices[0] || null;
  },
  canSpeak() { return "speechSynthesis" in window; },
  speak(text, opts = {}) {
    return new Promise(resolve => {
      if (!this.canSpeak() || !text) return resolve();
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "nl-NL"; const v = this.voice(); if (v) u.voice = v;
      u.rate = opts.rate ?? S.settings.rate;
      let done = false; const fin = () => { if (!done) { done = true; resolve(); } };
      u.onend = fin; u.onerror = fin;
      setTimeout(fin, 1500 + text.length * 120); // safety net (some browsers never fire onend)
      speechSynthesis.speak(u);
    });
  },
  canListen() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); },
  listen() {
    return new Promise((resolve, reject) => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) return reject("not-supported");
      try { this.rec?.abort(); } catch {}
      if (this.canSpeak()) speechSynthesis.cancel();
      const r = new SR(); this.rec = r;
      r.lang = "nl-NL"; r.interimResults = false; r.maxAlternatives = 5; r.continuous = false;
      let settled = false;
      r.onresult = e => { settled = true; resolve([...e.results[0]].map(a => a.transcript.trim())); };
      r.onerror = e => { if (!settled) { settled = true; e.error === "no-speech" ? resolve([]) : reject(e.error || "error"); } };
      r.onend = () => { if (!settled) { settled = true; resolve([]); } };
      try { r.start(); } catch (err) { settled = true; reject(err.message || "error"); }
    });
  },
  stop() { try { this.rec?.stop(); } catch {} if (this.canSpeak()) speechSynthesis.cancel(); },
};
function micError(err) {
  if (err === "not-allowed" || err === "service-not-allowed") return "Microfoon geblokkeerd. Sta microfoontoegang toe in je browser.";
  if (err === "not-supported") return "Spraakherkenning werkt niet in deze browser. Gebruik Chrome, Edge of Safari.";
  if (err === "network") return "Spraakherkenning heeft internet nodig.";
  return "Er ging iets mis met de microfoon (" + err + ").";
}
function speakBtn(text, slow) {
  return h("button", { class: "speak-btn" + (slow ? " slow" : ""), type: "button", title: slow ? "Langzaam" : "Luister", "aria-label": slow ? "Langzaam afspelen" : "Afspelen",
    onclick: e => { e.stopPropagation(); Speech.speak(text, slow ? { rate: 0.6 } : {}); } }, slow ? "🐢" : "🔊");
}
function micButton(onText, cls = "mic-btn") {
  const b = h("button", { class: cls, type: "button", title: "Spreek in", "aria-label": "Spreek in" }, "🎤");
  b.onclick = async () => {
    if (b.classList.contains("listening")) { Speech.stop(); return; }
    b.classList.add("listening");
    try { const alts = await Speech.listen(); b.classList.remove("listening"); if (alts.length) onText(alts[0], alts); else toast("Niets gehoord — probeer het nog eens."); }
    catch (err) { b.classList.remove("listening"); toast(micError(err), 4000); }
  };
  return b;
}

/* ---------------- Claude API (via your server) ---------------- */
const TOKEN_KEY = "stapje-token";
const API = {
  online: null, model: null, configured: false, authed: false,
  token() { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; } },
  headers(extra = {}) { const t = this.token(); return { ...extra, ...(t ? { Authorization: "Bearer " + t } : {}) }; },
  async health() {
    try {
      const r = await fetch(CFG.apiUrl, { method: "GET", headers: this.headers({ Accept: "application/json" }) });
      const d = await r.json();
      this.configured = !!(r.ok && d.ok && d.configured);
      this.authed = d.authed !== false; // servers without login (server.js/api.php) don't send "authed"
      this.online = this.configured && this.authed; this.model = d.model || null;
    } catch { this.online = false; this.configured = false; }
    return this.online;
  },
  async login(passcode) {
    const r = await fetch(CFG.apiUrl.replace(/\/$/, "") + "/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ passcode }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
    try { localStorage.setItem(TOKEN_KEY, d.token); } catch {}
    return this.health();
  },
  logout() { try { localStorage.removeItem(TOKEN_KEY); } catch {} this.authed = false; this.online = false; },
  async call({ system, messages, max_tokens = 1200 }) {
    const r = await fetch(CFG.apiUrl, { method: "POST", headers: this.headers({ "Content-Type": "application/json" }), body: JSON.stringify({ system, messages, max_tokens }) });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { this.logout(); setTimeout(() => renderLogin(), 50); }
    if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
    return d.text || "";
  },
  async json(opts) { return parseJSON(await this.call(opts)); },
};

/* ---------------- login (one time per device) ---------------- */
function renderLogin() {
  nav.hidden = true; current = "login";
  const input = h("input", { class: "chat-input", type: "password", placeholder: "Code", autocomplete: "current-password", "aria-label": "Code" });
  const err = h("p", { class: "warn small" });
  const btn = h("button", { class: "btn primary big" }, "Inloggen");
  const submit = async () => {
    if (!input.value.trim()) return;
    btn.disabled = true; err.textContent = "";
    try { await API.login(input.value.trim()); go("path"); toast("Welkom! 👋"); }
    catch (e) { err.textContent = e.message; btn.disabled = false; }
  };
  btn.onclick = submit;
  input.addEventListener("keydown", e => { if (e.key === "Enter") submit(); });
  show(h("div", { class: "screen center-screen" },
    h("div", { class: "big-emoji" }, "🌷"), h("h1", {}, "Stapje"),
    h("p", { class: "muted" }, "Voer je code in om Claude te gebruiken. Je blijft 90 dagen ingelogd op dit apparaat."),
    h("div", { class: "stack" }, input, btn, err,
      h("button", { class: "btn ghost", onclick: () => go("path") }, "Doorgaan zonder Claude (offline oefeningen)"))));
  setTimeout(() => input.focus(), 50);
}
function parseJSON(t) {
  t = t.replace(/```json|```/g, "");
  const s = t.indexOf("{"), e = t.lastIndexOf("}");
  if (s === -1 || e === -1) throw new Error("No JSON in response");
  return JSON.parse(t.slice(s, e + 1));
}

const LEARNER = "The learner is an adult English speaker living in the Netherlands, currently around CEFR A2 and working toward B1 (inburgering / Staatsexamen NT2 level). Use standard Netherlands Dutch (not Flemish).";

const LESSON_SYSTEM = `You generate exercises for a Duolingo-style Dutch learning app. ${LEARNER}
Return ONLY valid JSON, no prose, in the form {"exercises":[...]}.
Exercise types and exact fields:
- {"type":"mc","question":"(English or Dutch)","nl":"optional Dutch sentence to read aloud","options":["4 options"],"answer":0,"explanation":"short English"}
- {"type":"translate","direction":"en-nl" | "nl-en","source":"sentence","answers":["all common correct translations, with punctuation"],"explanation":"short English"}
- {"type":"fill","sentence":"Dutch sentence with exactly one ___ blank","answers":["accepted words"],"hint":"optional short hint, e.g. base verb","translation":"English","explanation":"short English"}
- {"type":"order","tokens":["Dutch","words","in","correct","order"],"translation":"English","explanation":"short English"}
- {"type":"listen","text":"Dutch sentence to dictate","translation":"English"}
- {"type":"speak","text":"Dutch sentence to pronounce","translation":"English"}
Rules: natural everyday Dutch; sentences 4–14 words; correct de/het and word order; no ambiguous answers for fill/order (only one valid order); vary vocabulary; for "translate" list several accepted variants (je/jij, ze/zij, word-order variants); 'answer' is the 0-based index of the correct option; shuffle the correct option position.`;

function lessonPrompt(unit, weak, lessonNo) {
  const difficulty = lessonNo < 1 ? "easy (A2)" : lessonNo < 3 ? "medium (A2+)" : "challenging (B1)";
  return `Unit: ${unit.title} (${unit.en}). Level: ${unit.level}. Difficulty for this lesson: ${difficulty}.
Grammar focus: ${unit.grammar}
Can-do goal: ${unit.canDo}
Core vocabulary: ${unit.vocab.map(v => v[0] + " = " + v[1]).join("; ")}
${weak.length ? "Items the learner recently got wrong (recycle these points): " + weak.join(" | ") : ""}
Create 9 exercises in this mix and order: mc, translate (en-nl), fill, order, listen, translate (nl-en), fill, speak, order. Mostly practise the grammar focus; bring in vocabulary from earlier A2 topics too.`;
}

const VALID = {
  mc: e => Array.isArray(e.options) && e.options.length >= 2 && Number.isInteger(e.answer) && e.answer >= 0 && e.answer < e.options.length && e.question,
  translate: e => e.source && Array.isArray(e.answers) && e.answers.length,
  fill: e => typeof e.sentence === "string" && e.sentence.split("___").length === 2 && Array.isArray(e.answers) && e.answers.length,
  order: e => Array.isArray(e.tokens) && e.tokens.length >= 3 && e.tokens.length <= 14,
  listen: e => typeof e.text === "string" && e.text.length > 2,
  speak: e => typeof e.text === "string" && e.text.length > 2,
};
const validExercises = list => (Array.isArray(list) ? list : []).filter(e => e && VALID[e.type] && VALID[e.type](e));

async function buildLesson(unit) {
  const weak = S.review.filter(r => r.unit === unit.id).slice(-4).map(r => summarize(r.ex));
  if (API.online) {
    try {
      const d = await API.json({ system: LESSON_SYSTEM, messages: [{ role: "user", content: lessonPrompt(unit, weak, unitLessons(unit.id)) }], max_tokens: 3000 });
      const ex = validExercises(d.exercises);
      if (ex.length >= 5) {
        // also mix in up to 2 review items from this unit
        const rev = dueReview().filter(r => r.unit === unit.id).slice(0, 2).map(r => ({ ...r.ex, _reviewId: r.id }));
        return [...ex, ...rev];
      }
    } catch (err) { console.warn("Lesson generation failed:", err); toast("Claude niet bereikbaar — offline oefeningen gebruikt."); }
  }
  const rev = dueReview().filter(r => r.unit === unit.id).slice(0, 2).map(r => ({ ...r.ex, _reviewId: r.id }));
  return [...shuffle(unit.seed), ...rev];
}
function summarize(ex) {
  return ex.sentence ? ex.sentence.replace("___", "[" + ex.answers[0] + "]") : ex.source || ex.text || (ex.tokens || []).join(" ") || ex.question;
}
async function gradeTranslation(ex, answer) {
  const system = `You grade a learner's translation in a Dutch learning app. ${LEARNER}
Be fair: accept any natural, grammatically correct translation that keeps the meaning, even if it differs from the reference. Minor typos (1–2 letters) → "almost": true.
Return ONLY JSON: {"correct":bool,"almost":bool,"corrected":"best correct version close to the learner's wording","feedback":"one or two short English sentences explaining the key mistake (empty if correct)"}`;
  const user = `Direction: ${ex.direction === "nl-en" ? "Dutch → English" : "English → Dutch"}\nSource: ${ex.source}\nReference answers: ${ex.answers.join(" / ")}\nLearner's answer: ${answer}`;
  return API.json({ system, messages: [{ role: "user", content: user }], max_tokens: 300 });
}

/* ---------------- navigation ---------------- */
let current = "path";
let cleanup = null;
function show(el) { if (cleanup) { cleanup(); cleanup = null; } app.replaceChildren(el); window.scrollTo(0, 0); }
function go(name, arg) {
  current = name; Speech.stop();
  nav.hidden = false;
  nav.querySelectorAll("button").forEach(b => b.classList.toggle("active", b.dataset.go === name));
  ({ path: renderPath, convo: renderConvo, write: renderWrite, review: renderReview, profile: renderProfile })[name](arg);
}
nav.addEventListener("click", e => { const b = e.target.closest("button[data-go]"); if (b) go(b.dataset.go); });

function header() {
  const goal = S.settings.dailyGoal, txp = todayXp();
  return h("div", { class: "topbar" },
    h("div", { class: "brand" }, h("span", { class: "logo" }, "🌷"), "Stapje"),
    h("div", { class: "stats" },
      h("span", { class: "stat", title: "Reeks (dagen op rij)" }, "🔥 ", currentStreak()),
      h("span", { class: "stat", title: "Totaal XP" }, "⭐ ", S.xp),
      h("span", { class: "stat goal", title: "Dagdoel" },
        h("span", { class: "goal-bar" }, h("span", { style: `width:${Math.min(100, txp / goal * 100)}%` })), `${txp}/${goal}`)),
    API.online === false ? h("div", { class: "offline-pill", title: "Geen verbinding met de Claude-server. Les gebruikt vaste oefeningen; gesprek & schrijven werken niet." }, "offline") : null);
}

/* ---------------- PATH ---------------- */
const OFFSETS = [0, 48, 72, 48, 0, -48, -72, -48];
function renderPath() {
  const root = h("div", { class: "screen" }, header());
  let prevStarted = true, i = 0;
  for (const sec of SECTIONS) {
    root.append(h("div", { class: "section-banner s" + sec.id }, h("div", { class: "sec-level" }, sec.level), h("div", { class: "sec-title" }, sec.title), h("div", { class: "sec-sub" }, sec.sub)));
    const list = h("div", { class: "units" });
    for (const u of UNITS.filter(u => u.section === sec.id)) {
      const done = unitLessons(u.id);
      const unlocked = S.settings.unlockAll || prevStarted;
      const isNext = unlocked && done === 0;
      const node = h("button", { class: `unit-node ${done >= 3 ? "gold" : done > 0 ? "started" : ""} ${unlocked ? "" : "locked"} ${isNext ? "next" : ""}`,
        style: `transform:translateX(${OFFSETS[i++ % OFFSETS.length]}px)`, "aria-label": u.title,
        onclick: () => unlocked ? openUnit(u) : toast("Maak eerst de vorige unit af — of zet 'Alles ontgrendelen' aan bij Profiel.") },
        h("span", { class: "unit-icon" }, unlocked ? u.icon : "🔒"),
        h("span", { class: "crowns" }, "●".repeat(Math.min(done, 3)) + "○".repeat(3 - Math.min(done, 3))));
      list.append(h("div", { class: "unit-row" }, node, h("div", { class: "unit-label", style: `transform:translateX(${OFFSETS[(i - 1) % OFFSETS.length]}px)` }, h("b", {}, u.title), h("small", {}, u.en))));
      prevStarted = done > 0;
    }
    root.append(list);
  }
  root.append(h("p", { class: "muted center small" }, "Doel: B1 — veel succes! 🇳🇱"));
  show(root);
}

function openUnit(u) {
  const done = unitLessons(u.id);
  const close = () => sheet.remove();
  const sheet = h("div", { class: "sheet-backdrop", onclick: e => { if (e.target === sheet) close(); } },
    h("div", { class: "sheet" },
      h("div", { class: "sheet-head" }, h("span", { class: "sheet-icon" }, u.icon), h("div", {}, h("h2", {}, u.title), h("div", { class: "muted" }, `${u.en} · ${u.level} · ${Math.min(done, 3)}/3 lessen`))),
      h("p", { class: "cando" }, "🎯 ", u.canDo),
      h("details", { class: "grammar" }, h("summary", {}, "📘 Grammatica & woorden"), h("p", {}, u.grammar),
        h("ul", { class: "vocab" }, u.vocab.map(([nl, en]) => h("li", {}, speakBtn(nl), h("b", {}, nl), " — ", en)))),
      h("div", { class: "sheet-actions" },
        h("button", { class: "btn primary big", onclick: () => { close(); startLesson(u); } }, done ? "Volgende les ▶" : "Start les ▶"),
        h("button", { class: "btn", onclick: () => { close(); go("convo", u.id); } }, "🗣️ Gesprek: ", u.scenario.title),
        h("button", { class: "btn", onclick: () => { close(); go("write", u.id); } }, "✍️ Schrijfopdracht")),
      h("button", { class: "btn ghost", onclick: close }, "Sluiten")));
  document.body.append(sheet);
}

/* ---------------- LESSON RUNNER ---------------- */
function loadingScreen(msg) {
  return h("div", { class: "screen center-screen" }, h("div", { class: "spinner" }), h("p", {}, msg), h("p", { class: "muted small" }, API.online ? "Claude maakt nieuwe oefeningen voor je…" : ""));
}
async function startLesson(unit, { review = false } = {}) {
  current = "lesson"; nav.hidden = true;
  if (API.online === null) await API.health();
  show(loadingScreen(review ? "Herhaling voorbereiden…" : "Les wordt gemaakt…"));
  let exercises;
  if (review) exercises = shuffle(dueReview()).slice(0, 10).map(r => ({ ...r.ex, _reviewId: r.id, _unit: r.unit }));
  else exercises = await buildLesson(unit);
  if (!exercises.length) { toast("Niets te herhalen!"); return go("review"); }
  runLesson({ unit, exercises, review });
}

function runLesson(ctx) {
  const L = { queue: [...ctx.exercises], total: ctx.exercises.length, done: 0, hearts: 5, correct: 0, mistakes: 0, retried: new Set() };
  const fill = h("div", { class: "progress-fill" });
  const hearts = h("div", { class: "hearts" });
  const body = h("div", { class: "lesson-body" });
  const footer = h("div", { class: "lesson-footer" });
  const screen = h("div", { class: "screen lesson" },
    h("div", { class: "lesson-top" },
      h("button", { class: "icon-btn", "aria-label": "Stoppen", onclick: () => { if (confirm("Les stoppen? Je voortgang in deze les gaat verloren.")) go(ctx.review ? "review" : "path"); } }, "✕"),
      h("div", { class: "progress" }, fill), hearts),
    body, footer);
  show(screen);
  let primary = null, view = null;
  const onKey = e => {
    if (e.key === "Enter" && !e.shiftKey && primary && !primary.disabled) { e.preventDefault(); primary.click(); }
    else if (view?.keys && /^[1-9]$/.test(e.key) && document.activeElement?.tagName !== "TEXTAREA" && document.activeElement?.tagName !== "INPUT") view.keys(e.key);
  };
  document.addEventListener("keydown", onKey);
  cleanup = () => document.removeEventListener("keydown", onKey);

  function updateTop() { fill.style.width = (L.done / L.total * 100) + "%"; hearts.textContent = "❤️ " + L.hearts; }
  function next() {
    updateTop();
    if (L.hearts <= 0) return finish(false);
    if (!L.queue.length) return finish(true);
    const ex = L.queue.shift();
    view = renderExercise(ex);
    body.replaceChildren(view.el);
    const checkBtn = h("button", { class: "btn primary big", disabled: true }, "Controleer");
    primary = checkBtn;
    view.onReady = ok => { checkBtn.disabled = !ok; };
    view.forceCheck = () => { checkBtn.disabled = false; checkBtn.click(); };
    checkBtn.onclick = async () => {
      checkBtn.disabled = true; checkBtn.textContent = "…";
      let r; try { r = await view.check(); } catch (err) { console.error(err); r = { result: "wrong", answer: "" }; }
      feedback(ex, r);
    };
    footer.className = "lesson-footer";
    footer.replaceChildren(...(view.extraFooter || []), checkBtn);
    if (view.autoplay && S.settings.autoplay) setTimeout(view.autoplay, 350);
    setTimeout(() => view.focus?.(), 50);
  }
  function feedback(ex, r) {
    const unitId = ctx.unit?.id || ex._unit;
    const good = r.result === "correct" || r.result === "almost";
    if (r.result === "skip") { L.done++; }
    else if (good) { L.done++; L.correct++; if (ex._reviewId) reviewSuccess(ex._reviewId); beep(true); }
    else {
      beep(false); L.mistakes++;
      if (!r.noPenalty) { L.hearts--; addReview(unitId, ex); }
      if (!L.retried.has(ex)) { L.retried.add(ex); L.queue.push(ex); L.total++; } else L.done++;
    }
    const nlText = dutchOf(ex, r);
    const titles = { correct: ["Goed zo! 🎉", "Prima!", "Uitstekend!", "Heel goed!"], almost: ["Bijna goed! Let op de spelling."], wrong: ["Helaas, niet goed."], skip: ["Overgeslagen."] };
    const t = titles[r.result] || titles.wrong;
    const cont = h("button", { class: "btn primary big" }, "Doorgaan");
    cont.onclick = next; primary = cont;
    footer.className = "lesson-footer fb " + (good ? "ok" : r.result === "skip" ? "neutral" : "bad");
    footer.replaceChildren(
      h("div", { class: "fb-text" },
        h("div", { class: "fb-title" }, t[Math.floor(Math.random() * t.length)]),
        (!good || r.result === "almost") && r.answer ? h("div", { class: "fb-answer" }, h("span", { class: "muted" }, "Juist antwoord: "), r.answer) : null,
        r.note ? h("div", { class: "fb-note" }, r.note) : null,
        ex.explanation ? h("div", { class: "fb-note" }, "💡 ", ex.explanation) : null,
        nlText ? h("div", { class: "fb-speak" }, speakBtn(nlText), speakBtn(nlText, true)) : null),
      cont);
    if (nlText && S.settings.autoplay && ex.type !== "listen" && ex.type !== "speak") Speech.speak(nlText);
    updateTop();
    setTimeout(() => cont.focus(), 30);
  }
  function finish(success) {
    cleanup?.(); cleanup = null; Speech.stop();
    let xp = 0;
    if (success) {
      xp = 10 + L.correct + (L.mistakes === 0 ? 5 : 0);
      addXp(xp);
      if (!ctx.review && ctx.unit) { S.units[ctx.unit.id] = { lessons: unitLessons(ctx.unit.id) + 1 }; save(); }
      beep(true);
    }
    const acc = Math.round(L.correct / Math.max(1, L.correct + L.mistakes) * 100);
    nav.hidden = true;
    show(h("div", { class: "screen center-screen result" },
      h("div", { class: "big-emoji" }, success ? (L.mistakes === 0 ? "🏆" : "🎉") : "💔"),
      h("h1", {}, success ? (L.mistakes === 0 ? "Foutloos!" : "Les voltooid!") : "Geen hartjes meer"),
      success ? h("div", { class: "result-stats" },
        h("div", { class: "rs" }, h("b", {}, "+" + xp), h("span", {}, "XP")),
        h("div", { class: "rs" }, h("b", {}, acc + "%"), h("span", {}, "juist")),
        h("div", { class: "rs" }, h("b", {}, "🔥 " + currentStreak()), h("span", {}, "reeks"))) : h("p", {}, "Geen probleem — fouten maken hoort erbij. Je fouten staan nu in Herhalen."),
      todayXp() >= S.settings.dailyGoal && success ? h("p", { class: "goal-done" }, "✅ Dagdoel gehaald!") : null,
      h("div", { class: "stack" },
        !success && ctx.unit ? h("button", { class: "btn primary big", onclick: () => startLesson(ctx.unit) }, "Opnieuw proberen") : null,
        success && ctx.unit && !ctx.review ? h("button", { class: "btn primary big", onclick: () => startLesson(ctx.unit) }, "Nog een les") : null,
        h("button", { class: success && !ctx.unit ? "btn primary big" : "btn big", onclick: () => go(ctx.review ? "review" : "path") }, "Terug"))));
  }
  next();
}
function dutchOf(ex, r) {
  switch (ex.type) {
    case "fill": return ex.sentence.replace("___", ex.answers[0]);
    case "order": return ex.tokens.join(" ");
    case "listen": case "speak": return ex.text;
    case "translate": return ex.direction === "nl-en" ? ex.source : (r.answer || ex.answers[0]);
    case "mc": return ex.nl || null;
  }
  return null;
}

/* ---------------- exercise renderers ---------------- */
const title = t => h("h2", { class: "ex-title" }, t);
function renderExercise(ex) {
  const f = { mc: exMC, translate: exTranslate, fill: exFill, order: exOrder, listen: exListen, speak: exSpeak }[ex.type];
  const v = f(ex);
  if (ex._reviewId) v.el.prepend(h("div", { class: "tag" }, "🔁 Herhaling"));
  return v;
}
function exMC(ex) {
  const v = {}; let sel = -1;
  const opts = ex.options.map((o, i) => h("button", { class: "option", type: "button", onclick: () => { sel = i; opts.forEach((b, j) => b.classList.toggle("selected", j === i)); v.onReady?.(true); } }, h("span", { class: "opt-key" }, i + 1), h("span", {}, o)));
  v.el = h("div", { class: "ex" }, title("Kies het juiste antwoord"), h("div", { class: "ex-question" }, ex.nl ? speakBtn(ex.nl) : null, h("span", {}, ex.question)), ex.nl ? h("div", { class: "nl-line" }, ex.nl) : null, h("div", { class: "options" }, opts));
  v.keys = k => { const n = +k; if (n >= 1 && n <= opts.length) opts[n - 1].click(); };
  v.autoplay = ex.nl ? () => Speech.speak(ex.nl) : null;
  v.check = async () => {
    opts.forEach((b, j) => { b.disabled = true; if (j === ex.answer) b.classList.add("right"); else if (j === sel) b.classList.add("wrongopt"); });
    return { result: sel === ex.answer ? "correct" : "wrong", answer: ex.options[ex.answer] };
  };
  return v;
}
function answerBox(placeholder, lang, v) {
  const input = h("textarea", { class: "answer-input", rows: 3, placeholder, lang, autocapitalize: "off", autocomplete: "off", spellcheck: "false" });
  input.addEventListener("input", () => v.onReady?.(input.value.trim().length > 0));
  return input;
}
function exTranslate(ex) {
  const v = {}; const toNl = ex.direction !== "nl-en";
  const input = answerBox(toNl ? "Typ in het Nederlands…" : "Type in English…", toNl ? "nl" : "en", v);
  const mic = toNl && Speech.canListen() ? micButton(t => { input.value = t; v.onReady?.(true); }) : null;
  v.el = h("div", { class: "ex" }, title(toNl ? "Vertaal naar het Nederlands" : "Vertaal naar het Engels"),
    h("div", { class: "ex-question bubble" }, !toNl ? speakBtn(ex.source) : null, h("span", {}, ex.source)),
    input, mic ? h("div", { class: "row muted small" }, mic, "of spreek je antwoord in") : null);
  v.focus = () => input.focus();
  v.autoplay = !toNl ? () => Speech.speak(ex.source) : null;
  v.check = async () => {
    const ans = input.value; input.disabled = true;
    const local = checkAnswer(ans, ex.answers);
    if (local === "correct") return { result: "correct", answer: ex.answers[0] };
    if (API.online) {
      try {
        const g = await gradeTranslation(ex, ans);
        const result = g.correct ? (local === "almost" ? "almost" : "correct") : (g.almost || local === "almost") ? "almost" : "wrong";
        return { result, answer: g.corrected || ex.answers[0], note: g.feedback || "" };
      } catch (err) { console.warn(err); }
    }
    return { result: local, answer: ex.answers[0] };
  };
  return v;
}
function exFill(ex) {
  const v = {}; const [a, b] = ex.sentence.split("___");
  const input = h("input", { class: "blank", type: "text", autocapitalize: "off", autocomplete: "off", spellcheck: "false", lang: "nl", size: Math.max(5, (ex.answers[0] || "").length + 2), "aria-label": "Ontbrekend woord" });
  input.addEventListener("input", () => v.onReady?.(input.value.trim().length > 0));
  v.el = h("div", { class: "ex" }, title("Vul het ontbrekende woord in"),
    h("div", { class: "fill-sentence" }, a, input, b),
    ex.hint ? h("div", { class: "hint" }, "💡 ", ex.hint) : null,
    ex.translation ? h("div", { class: "muted" }, ex.translation) : null);
  v.focus = () => input.focus();
  v.check = async () => { input.disabled = true; return { result: checkAnswer(input.value, ex.answers), answer: ex.sentence.replace("___", ex.answers[0]) }; };
  return v;
}
function exOrder(ex) {
  const v = {}; const tokens = ex.tokens; const picked = [];
  let order = shuffle(tokens.map((_, i) => i));
  for (let k = 0; k < 5 && order.every((x, i) => x === i); k++) order = shuffle(order);
  const ans = h("div", { class: "tile-answer" }); const bank = h("div", { class: "tile-bank" }); const btns = {};
  order.forEach(i => {
    const b = h("button", { class: "tile", type: "button", onclick: () => { if (b.classList.contains("used")) return; b.classList.add("used"); picked.push(i); draw(); } }, tokens[i]);
    btns[i] = b; bank.append(b);
  });
  function draw() {
    ans.replaceChildren(...picked.map((i, pos) => h("button", { class: "tile", type: "button", onclick: () => { picked.splice(pos, 1); btns[i].classList.remove("used"); draw(); } }, tokens[i])));
    v.onReady?.(picked.length === tokens.length);
  }
  v.el = h("div", { class: "ex" }, title("Zet de woorden in de goede volgorde"), ex.translation ? h("div", { class: "ex-question bubble" }, h("span", {}, ex.translation)) : null, ans, bank);
  v.check = async () => {
    bank.querySelectorAll("button").forEach(b => b.disabled = true); ans.querySelectorAll("button").forEach(b => b.disabled = true);
    const built = picked.map(i => tokens[i]).join(" "), target = tokens.join(" ");
    const ok = [target, ...(ex.alternatives || [])].some(x => norm(x) === norm(built));
    return { result: ok ? "correct" : "wrong", answer: target };
  };
  return v;
}
function exListen(ex) {
  const v = {};
  const input = answerBox("Typ wat je hoort…", "nl", v);
  v.el = h("div", { class: "ex" }, title("Luister en typ wat je hoort"),
    h("div", { class: "listen-row" },
      h("button", { class: "listen-big", type: "button", "aria-label": "Afspelen", onclick: () => Speech.speak(ex.text) }, "🔊"),
      h("button", { class: "listen-slow", type: "button", "aria-label": "Langzaam afspelen", onclick: () => Speech.speak(ex.text, { rate: 0.55 }) }, "🐢")),
    !Speech.canSpeak() ? h("p", { class: "warn" }, "Je browser kan geen spraak afspelen.") : null,
    input);
  v.autoplay = () => Speech.speak(ex.text);
  v.focus = () => input.focus();
  v.extraFooter = !Speech.canSpeak() ? [h("button", { class: "btn ghost", onclick: () => { v.skip = true; v.forceCheck(); } }, "Overslaan")] : null;
  v.check = async () => {
    if (v.skip) return { result: "skip", answer: ex.text };
    input.disabled = true;
    return { result: checkAnswer(input.value, [ex.text, ...(ex.answers || [])]), answer: ex.text, note: ex.translation };
  };
  return v;
}
function exSpeak(ex) {
  const v = {}; let score = 0, skipped = false;
  const can = Speech.canListen();
  const heard = h("div", { class: "heard" });
  const mic = h("button", { class: "mic-big", type: "button", disabled: !can, "aria-label": "Spreek in" }, "🎤");
  mic.onclick = async () => {
    if (mic.classList.contains("listening")) { Speech.stop(); return; }
    mic.classList.add("listening"); heard.textContent = "Ik luister… spreek nu.";
    try {
      const alts = await Speech.listen(); mic.classList.remove("listening");
      if (!alts.length) { heard.textContent = "Niets gehoord. Probeer het nog eens."; return; }
      let best = alts[0]; score = 0;
      for (const a of alts) { const s = wordSimilarity(a, ex.text); if (s > score) { score = s; best = a; } }
      heard.replaceChildren(h("span", { class: "muted" }, "Ik hoorde: "), "“" + best + "” ", h("span", { class: "score " + (score >= .8 ? "good" : score >= .6 ? "mid" : "low") }, Math.round(score * 100) + "%"));
      v.onReady?.(true);
    } catch (err) { mic.classList.remove("listening"); heard.textContent = micError(err); }
  };
  v.el = h("div", { class: "ex" }, title("Zeg deze zin hardop"),
    h("div", { class: "ex-question bubble" }, speakBtn(ex.text), h("span", { class: "nl-big" }, ex.text)),
    ex.translation ? h("div", { class: "muted" }, ex.translation) : null,
    h("div", { class: "mic-wrap" }, mic, h("div", { class: "muted small" }, can ? "Tik op de microfoon en lees de zin voor" : "Spraakherkenning werkt niet in deze browser (gebruik Chrome, Edge of Safari)")),
    heard);
  v.extraFooter = [h("button", { class: "btn ghost", onclick: () => { skipped = true; v.forceCheck(); } }, can ? "Kan nu niet praten" : "Overslaan")];
  v.check = async () => {
    if (skipped) return { result: "skip", answer: ex.text };
    const result = score >= 0.8 ? "correct" : score >= 0.6 ? "almost" : "wrong";
    return { result, answer: ex.text, note: result === "almost" ? "Bijna! Luister nog eens en let op de uitspraak." : result === "wrong" ? "Luister naar de zin en probeer het straks opnieuw." : "", noPenalty: true };
  };
  return v;
}

/* ---------------- CONVERSATION (voice role-play with Claude) ---------------- */
function needsServer(what) {
  if (API.configured && !API.authed) return h("div", { class: "card notice" }, h("h3", {}, "🔑 Inloggen nodig"),
    h("p", {}, `${what} gebruikt Claude. Log één keer in met je code.`),
    h("button", { class: "btn primary", onclick: renderLogin }, "Inloggen"));
  return h("div", { class: "card notice" }, h("h3", {}, "🔌 Claude niet bereikbaar"),
    h("p", {}, `${what} heeft Claude nodig. Controleer je internetverbinding en of de app via loodico.com geopend is.`),
    h("button", { class: "btn", onclick: async () => { await API.health(); go(current); } }, "Opnieuw proberen"));
}
function convoSystem(sc, level) {
  return `You are a conversation partner in a Dutch speaking-practice app. ${LEARNER}
Role-play scenario: ${sc.setting}
You play: ${sc.role}. Stay in character.
Language level for YOUR replies: ${level === "B1" ? "B1 — natural everyday Dutch, some subordinate clauses, common idioms, moderate pace" : "A2 — short simple sentences, very common words, present and perfect tense mostly"}.
Rules:
- Reply ONLY in Dutch, 1–3 sentences, then ask ONE follow-up question to keep the learner talking.
- The learner's messages may come from speech recognition: ignore missing punctuation/capitals and obvious recognition slips; only correct real Dutch mistakes (word order, verb forms, de/het, word choice).
- If the user message is "[START]", open the conversation in character (greeting + first question); correction must be null.
- If the learner writes in English or asks what a word means, briefly help in Dutch (you may add the English word in brackets) and continue.
Return ONLY JSON: {"reply":"Dutch reply","translation":"English translation of your reply","correction":null or {"corrected":"the learner's message in correct, natural Dutch","explanation":"one short English sentence"},"tip":null or "a short useful Dutch phrase for the next answer, with English"}`;
}
function renderConvo(unitId) {
  const root = h("div", { class: "screen convo" }, header());
  show(root);
  if (!API.online) { root.append(needsServer("Gesprekken oefenen")); return; }
  const scenarios = [{ id: "free", title: "Vrij gesprek", role: "een vriendelijke Nederlandse gesprekspartner (Eva, 35, uit Amsterdam)", setting: "Een informeel gesprek over het dagelijks leven, werk, hobby's en plannen." },
    ...UNITS.map(u => ({ id: u.id, ...u.scenario }))];
  let sc = scenarios.find(s => s.id === unitId) || scenarios[0];
  let history = [], busy = false, active = true;
  cleanup = () => { active = false; Speech.stop(); };

  const sel = h("select", { class: "select", "aria-label": "Scenario" }, scenarios.map(s => h("option", { value: s.id, selected: s.id === sc.id }, s.title)));
  const lvl = h("div", { class: "seg" }, ["A2", "B1"].map(l => h("button", { class: S.settings.convoLevel === l ? "on" : "", onclick: e => { S.settings.convoLevel = l; save(); lvl.querySelectorAll("button").forEach(b => b.classList.toggle("on", b === e.currentTarget)); } }, l)));
  const tog = (key, label) => h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: S.settings[key], onchange: e => { S.settings[key] = e.target.checked; save(); } }), label);
  const chat = h("div", { class: "chat" });
  const input = h("input", { class: "chat-input", type: "text", placeholder: "Typ of spreek in het Nederlands…", lang: "nl", autocomplete: "off" });
  const sendBtn = h("button", { class: "btn primary", type: "button" }, "Stuur");
  const mic = Speech.canListen() ? micButton(t => { input.value = t; send(); }, "mic-btn big") : null;
  const scInfo = h("div", { class: "sc-info muted small" });
  const drawInfo = () => scInfo.replaceChildren("🎭 ", sc.setting, h("br"), "Claude speelt: ", sc.role);

  root.append(
    h("div", { class: "card convo-setup" },
      h("div", { class: "row wrap" }, sel, lvl),
      scInfo,
      h("div", { class: "row wrap small" }, tog("convoSpeak", "🔊 Antwoorden voorlezen"), Speech.canListen() ? tog("handsfree", "🎙️ Handsfree (automatisch luisteren)") : null),
      h("button", { class: "btn ghost small", onclick: () => restart() }, "↺ Nieuw gesprek")),
    chat,
    h("div", { class: "chat-bar" }, mic, input, sendBtn),
    !Speech.canListen() ? h("p", { class: "muted small center" }, "Tip: spraakherkenning werkt in Chrome, Edge en Safari.") : null);
  drawInfo();
  sel.onchange = () => { sc = scenarios.find(s => s.id === sel.value); drawInfo(); restart(); };
  sendBtn.onclick = () => send();
  input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); send(); } });

  function bubble(who, text, extra) {
    const b = h("div", { class: "msg " + who }, h("div", { class: "msg-text" }, text), extra);
    chat.append(b); b.scrollIntoView({ behavior: "smooth", block: "end" }); return b;
  }
  async function ask(userText, userBubble) {
    busy = true; sendBtn.disabled = true;
    const typing = bubble("bot typing", "…");
    history.push({ role: "user", content: userText });
    let msgs = history.slice(-21); if (msgs[0].role !== "user") msgs = msgs.slice(1);
    try {
      const d = await API.json({ system: convoSystem(sc, S.settings.convoLevel), messages: msgs, max_tokens: 700 });
      if (!active) return;
      typing.remove();
      history.push({ role: "assistant", content: JSON.stringify(d) });
      if (d.correction && userBubble && d.correction.corrected && norm(d.correction.corrected) !== norm(userText)) {
        userBubble.append(h("div", { class: "correction" }, h("div", {}, "✏️ ", h("b", {}, d.correction.corrected), " ", speakBtn(d.correction.corrected)), d.correction.explanation ? h("div", { class: "small" }, d.correction.explanation) : null));
      }
      const tr = h("div", { class: "translation", hidden: true }, d.translation || "");
      bubble("bot", d.reply || "…", h("div", { class: "msg-tools" }, speakBtn(d.reply), speakBtn(d.reply, true),
        h("button", { class: "link", onclick: () => { tr.hidden = !tr.hidden; } }, "vertaling"), tr,
        d.tip ? h("div", { class: "tip" }, "💡 ", d.tip) : null));
      if (userBubble) { S.convoTurns++; addXp(2); }
      if (S.settings.convoSpeak) await Speech.speak(d.reply);
      if (active && S.settings.handsfree && mic && userBubble !== undefined) setTimeout(() => { if (active && !busy) mic.click(); }, 300);
    } catch (err) {
      typing.remove(); history.pop();
      bubble("bot error", "⚠️ " + (err.message || "Fout"));
    } finally { busy = false; sendBtn.disabled = false; }
  }
  function send() {
    const t = input.value.trim(); if (!t || busy) return;
    input.value = "";
    const ub = bubble("user", t);
    ask(t, ub);
  }
  function restart() { Speech.stop(); history = []; chat.replaceChildren(); ask("[START]", null); }
  restart();
}

/* ---------------- WRITING (Claude feedback) ---------------- */
function renderWrite(unitId) {
  const root = h("div", { class: "screen" }, header());
  show(root);
  if (!API.online) { root.append(needsServer("Schrijven met feedback")); return; }
  let unit = UNITS.find(u => u.id === unitId) || UNITS.find(u => unitLessons(u.id) === 0) || UNITS[0];
  const sel = h("select", { class: "select", "aria-label": "Opdracht" }, UNITS.map(u => h("option", { value: u.id, selected: u.id === unit.id }, `${u.icon} ${u.title}`)));
  const task = h("div", { class: "task bubble" });
  const ta = h("textarea", { class: "answer-input tall", rows: 9, lang: "nl", spellcheck: "false", placeholder: "Schrijf hier je tekst in het Nederlands…" });
  const count = h("span", { class: "muted small" }, "0 woorden");
  const btn = h("button", { class: "btn primary big" }, "Feedback van Claude");
  const out = h("div", {});
  const draw = () => task.replaceChildren(h("b", {}, "✍️ Opdracht: "), unit.writing);
  draw();
  sel.onchange = () => { unit = UNITS.find(u => u.id === sel.value); draw(); out.replaceChildren(); };
  ta.addEventListener("input", () => { const n = ta.value.trim().split(/\s+/).filter(Boolean).length; count.textContent = n + " woorden"; });
  const dictate = Speech.canListen() ? micButton(t => { ta.value = (ta.value ? ta.value.trimEnd() + " " : "") + t; ta.dispatchEvent(new Event("input")); }) : null;
  root.append(h("div", { class: "card" }, h("h2", {}, "Schrijven"), sel, task, ta, h("div", { class: "row between" }, h("span", { class: "row" }, dictate, count), btn)), out);

  btn.onclick = async () => {
    const text = ta.value.trim();
    if (text.split(/\s+/).length < 8) return toast("Schrijf eerst wat meer (minimaal een paar zinnen).");
    btn.disabled = true; btn.textContent = "Claude leest je tekst…";
    out.replaceChildren(h("div", { class: "card center" }, h("div", { class: "spinner" })));
    const system = `You are a supportive but precise NT2 writing teacher. ${LEARNER}
Assess the text against the task at B1 criteria. Feedback language: English (Dutch examples).
Return ONLY JSON: {"level_estimate":"A1|A2|A2+|B1|B1+|B2","scores":{"grammar":1-5,"vocabulary":1-5,"task":1-5,"coherence":1-5},"praise":"one sentence about what is good","mistakes":[{"original":"exact fragment from the text","corrected":"corrected fragment","explanation":"short English"}],"corrected_text":"the full text corrected, keeping the learner's ideas and style","b1_version":"a model B1-level rewrite (short)","tip":"one concrete tip to reach B1"}
List at most 8 of the most important mistakes.`;
    try {
      const d = await API.json({ system, messages: [{ role: "user", content: `Task: ${unit.writing}\n\nLearner's text:\n${text}` }], max_tokens: 2500 });
      S.writings++; addXp(15);
      const sc = d.scores || {};
      out.replaceChildren(h("div", { class: "card feedback" },
        h("div", { class: "row between" }, h("h3", {}, "Feedback"), h("span", { class: "level-badge" }, "Niveau ≈ " + (d.level_estimate || "?"))),
        h("div", { class: "scores" }, [["grammar", "Grammatica"], ["vocabulary", "Woordenschat"], ["task", "Opdracht"], ["coherence", "Samenhang"]].map(([k, l]) =>
          h("div", { class: "score-row" }, h("span", {}, l), h("span", { class: "dots" }, "●".repeat(sc[k] || 0) + "○".repeat(5 - (sc[k] || 0)))))),
        d.praise ? h("p", {}, "👍 ", d.praise) : null,
        d.mistakes?.length ? h("div", {}, h("h4", {}, "Verbeterpunten"), h("ul", { class: "mistakes" }, d.mistakes.map(m =>
          h("li", {}, h("s", {}, m.original), " → ", h("b", {}, m.corrected), " ", speakBtn(m.corrected), h("div", { class: "muted small" }, m.explanation))))) : null,
        d.corrected_text ? h("details", { open: true }, h("summary", {}, "Gecorrigeerde tekst"), h("p", { class: "pre" }, d.corrected_text), speakBtn(d.corrected_text)) : null,
        d.b1_version ? h("details", {}, h("summary", {}, "Voorbeeld op B1-niveau"), h("p", { class: "pre" }, d.b1_version), speakBtn(d.b1_version)) : null,
        d.tip ? h("p", { class: "tip" }, "🎯 ", d.tip) : null,
        h("p", { class: "muted small" }, "+15 XP")));
    } catch (err) { out.replaceChildren(h("div", { class: "card notice" }, "⚠️ ", err.message)); }
    finally { btn.disabled = false; btn.textContent = "Feedback van Claude"; }
  };
}

/* ---------------- REVIEW ---------------- */
function renderReview() {
  const due = dueReview(), all = S.review.length;
  const root = h("div", { class: "screen" }, header(),
    h("div", { class: "card center" },
      h("div", { class: "big-emoji" }, due.length ? "🔁" : "✨"),
      h("h2", {}, due.length ? `${due.length} oefening${due.length === 1 ? "" : "en"} om te herhalen` : "Alles herhaald!"),
      h("p", { class: "muted" }, due.length ? "Je fouten komen terug met toenemende tussenpozen (1, 3, 7, 14 dagen) tot je ze echt kent." : all ? `${all} item(s) staan gepland voor later.` : "Fouten uit je lessen verschijnen hier automatisch."),
      due.length ? h("button", { class: "btn primary big", onclick: () => startLesson(null, { review: true }) }, "Start herhaling") : null),
    all ? h("div", { class: "card" }, h("h3", {}, "Je lastige zinnen"), h("ul", { class: "review-list" },
      S.review.slice(-30).reverse().map(r => { const t = dutchOf(r.ex, {}) || summarize(r.ex); return h("li", {}, t ? speakBtn(t) : null, h("span", {}, t), h("span", { class: "muted small" }, r.due <= Date.now() ? " · nu" : " · " + new Date(r.due).toLocaleDateString("nl-NL"))); }))) : null);
  show(root);
}

/* ---------------- PROFILE / SETTINGS ---------------- */
function renderProfile() {
  const unitsDone = UNITS.filter(u => unitLessons(u.id) >= 3).length;
  const lessons = UNITS.reduce((a, u) => a + unitLessons(u.id), 0);
  const pct = Math.round(UNITS.reduce((a, u) => a + Math.min(3, unitLessons(u.id)), 0) / (UNITS.length * 3) * 100);
  const voiceSel = h("select", { class: "select" }, h("option", { value: "" }, "Automatisch"), Speech.voices.map(v => h("option", { value: v.voiceURI, selected: v.voiceURI === S.settings.voiceURI }, `${v.name} (${v.lang})`)));
  voiceSel.onchange = () => { S.settings.voiceURI = voiceSel.value; save(); Speech.speak("Hallo! Zo klink ik."); };
  const rate = h("input", { type: "range", min: 0.6, max: 1.2, step: 0.05, value: S.settings.rate });
  rate.onchange = () => { S.settings.rate = +rate.value; save(); Speech.speak("Dit is de spreeksnelheid."); };
  const goal = h("select", { class: "select" }, [10, 20, 30, 50, 80].map(g => h("option", { value: g, selected: g === S.settings.dailyGoal }, g + " XP per dag")));
  goal.onchange = () => { S.settings.dailyGoal = +goal.value; save(); };
  const chk = (key, label) => h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: S.settings[key], onchange: e => { S.settings[key] = e.target.checked; save(); } }), label);
  const apiState = h("span", {}, API.online ? `✅ verbonden${API.model ? " (" + API.model + ")" : ""}` : "❌ niet verbonden");

  show(h("div", { class: "screen" }, header(),
    h("div", { class: "card" }, h("h2", {}, "Jouw voortgang"),
      h("div", { class: "progress big" }, h("div", { class: "progress-fill", style: `width:${pct}%` })),
      h("p", { class: "muted small" }, `${pct}% van het pad A2 → B1`),
      h("div", { class: "result-stats" },
        h("div", { class: "rs" }, h("b", {}, "⭐ " + S.xp), h("span", {}, "XP")),
        h("div", { class: "rs" }, h("b", {}, "🔥 " + currentStreak()), h("span", {}, "reeks")),
        h("div", { class: "rs" }, h("b", {}, lessons), h("span", {}, "lessen")),
        h("div", { class: "rs" }, h("b", {}, unitsDone + "/" + UNITS.length), h("span", {}, "units")),
        h("div", { class: "rs" }, h("b", {}, S.convoTurns), h("span", {}, "beurten")),
        h("div", { class: "rs" }, h("b", {}, S.writings), h("span", {}, "teksten")))),
    h("div", { class: "card settings" }, h("h2", {}, "Instellingen"),
      h("label", { class: "field" }, "Dagdoel", goal),
      h("label", { class: "field" }, "Nederlandse stem", voiceSel),
      Speech.voices.length ? null : h("p", { class: "warn small" }, "Geen Nederlandse stem gevonden op dit apparaat. Installeer er een (Windows: Instellingen → Tijd en taal → Spraak; macOS: Systeeminstellingen → Toegankelijkheid → Gesproken content) of gebruik Chrome/Edge."),
      h("label", { class: "field" }, "Spreeksnelheid", rate),
      chk("autoplay", "Zinnen automatisch voorlezen in lessen"),
      chk("unlockAll", "Alles ontgrendelen (vrij door het pad bewegen)"),
      h("div", { class: "field" }, "Claude: ", apiState, " ", h("button", { class: "btn ghost small", onclick: async () => { await API.health(); renderProfile(); } }, "Test"),
        API.authed && API.token() ? h("button", { class: "btn ghost small", onclick: async () => { await fetch(CFG.apiUrl.replace(/\/api\/dutch\/?$/, "/api/logout"), { method: "POST", headers: API.headers() }).catch(() => {}); API.logout(); renderProfile(); } }, "Uitloggen")
          : API.configured ? h("button", { class: "btn ghost small", onclick: renderLogin }, "Inloggen") : null),
      h("button", { class: "btn danger", onclick: () => { if (confirm("Alle voortgang wissen?")) { localStorage.removeItem(STORE_KEY); S = load(); renderProfile(); } } }, "Voortgang wissen")),
    h("p", { class: "muted small center" }, "Voortgang wordt op dit apparaat opgeslagen (localStorage).")));
}

/* ---------------- boot ---------------- */
Speech.init();
go("path");
API.health().then(() => { if (API.configured && !API.authed) renderLogin(); else if (current === "path" || current === "profile") go(current); });
})();
