// Kids AI Tutor: kid-facing chat app.
const API = window.TUTOR_API;
const $ = (id) => document.getElementById(id);

const T = {
  en: {
    hello: (n) => `Hi ${n}! 👋`, notice: "🤖 You're talking to an AI tutor, a computer program, not a person. Your parent can read these chats.",
    placeholder: "Type or tap the mic to ask…", progress: (d, t) => `${d}/${t} topics done`, logout: "Log out",
    start: (t) => `Start today's lesson`, cont: "Continue lesson", extra: "Do an extra lesson",
    todayLesson: (t) => `📅 Today's lesson: <b>${t}</b>`, resume: (t) => `📖 Lesson in progress: <b>${t}</b>. Pick up where you left off!`,
    done: "🎉 Today's lesson is done. Great work! You can still ask me anything.",
    noLesson: "😎 No lesson today. You can still ask me anything, or do an extra lesson.",
    allDone: "🏆 You finished every topic! Ask your parent to add new ones.",
    toChat: "Ask a free question", toLesson: "Back to the lesson", thinking: "Tutor is thinking…",
    read: "🔊 Read aloud", sources: "Sources:", wrong: "Wrong passcode", speakLang: "en-GB", lessonOver: "Lesson finished! 🎉",
    welcomeChat: "Ask me anything about history, geography, Spanish or the world!",
  },
  nl: {
    hello: (n) => `Hoi ${n}! 👋`, notice: "🤖 Je praat met een AI-tutor, een computerprogramma, geen mens. Je ouder kan deze chats lezen.",
    placeholder: "Typ of tik op de microfoon…", progress: (d, t) => `${d}/${t} onderwerpen klaar`, logout: "Uitloggen",
    start: (t) => `Begin de les van vandaag`, cont: "Ga verder met de les", extra: "Doe een extra les",
    todayLesson: (t) => `📅 Les van vandaag: <b>${t}</b>`, resume: (t) => `📖 Les bezig: <b>${t}</b>. Ga verder waar je was!`,
    done: "🎉 De les van vandaag is klaar. Goed gedaan! Je kunt me nog steeds alles vragen.",
    noLesson: "😎 Vandaag geen les. Je kunt me wel alles vragen, of een extra les doen.",
    allDone: "🏆 Je hebt alle onderwerpen af! Vraag je ouder om nieuwe toe te voegen.",
    toChat: "Stel een vrije vraag", toLesson: "Terug naar de les", thinking: "Tutor denkt na…",
    read: "🔊 Voorlezen", sources: "Bronnen:", wrong: "Verkeerd wachtwoord", speakLang: "nl-NL", lessonOver: "Les klaar! 🎉",
    welcomeChat: "Vraag me alles over geschiedenis, aardrijkskunde, Spaans of de wereld!",
  },
};

let token = localStorage.getItem("tutorToken");
let status = null;
let mode = "chat"; // "lesson" | "chat"
let busy = false;
const t = () => T[status?.kid?.language] || T.en;

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/api/login") { logout(); throw new Error("Please log in"); }
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

// ---------- rendering ----------
function esc(s) { return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function md(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<i>$2</i>")
    .split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("");
}
function plain(text) { return text.replace(/[*#_`>]/g, "").replace(/\n+/g, ". "); }

function addMessage(m, { speak = false } = {}) {
  const el = document.createElement("div");
  el.className = `msg ${m.role}`;
  el.innerHTML = md(m.content);
  if (m.role === "assistant") {
    const meta = document.createElement("div");
    meta.className = "meta";
    const b = document.createElement("button");
    b.type = "button"; b.textContent = t().read; b.onclick = () => say(m.content);
    meta.appendChild(b);
    if (m.sources?.length) {
      const s = document.createElement("span");
      s.textContent = t().sources + " ";
      m.sources.slice(0, 3).forEach((src, i) => {
        const a = document.createElement("a");
        a.href = src.url; a.target = "_blank"; a.rel = "noopener"; a.textContent = src.title;
        if (i) s.append(", ");
        s.appendChild(a);
      });
      meta.appendChild(s);
    }
    el.appendChild(meta);
    if (speak && $("autoSpeak").checked) say(m.content);
  }
  $("chat").appendChild(el);
  $("chat").scrollTop = $("chat").scrollHeight;
  return el;
}

function renderChat() {
  $("chat").innerHTML = "";
  const msgs = mode === "lesson" && status.activeLesson ? status.activeLesson.messages : status.freeChat;
  if (mode === "chat" && !msgs.length) addMessage({ role: "assistant", content: t().welcomeChat });
  msgs.forEach((m) => addMessage(m));
}

function renderStatus() {
  const s = status, L = t();
  document.documentElement.lang = s.kid.language;
  $("hello").textContent = L.hello(s.kid.name);
  $("aiNotice").textContent = L.notice;
  $("progress").textContent = L.progress(s.progress.done, s.progress.total);
  $("logoutBtn").textContent = L.logout;
  $("input").placeholder = L.placeholder;
  $("micLang").options[0].textContent = s.kid.language.toUpperCase();

  const topic = s.topic?.title || "";
  const lessonBtn = $("lessonBtn"), chatBtn = $("chatModeBtn");
  lessonBtn.classList.add("hidden"); chatBtn.classList.add("hidden");
  if (s.activeLesson) {
    $("todayText").innerHTML = L.resume(esc(topic));
    if (mode === "lesson") { chatBtn.textContent = L.toChat; chatBtn.classList.remove("hidden"); }
    else { lessonBtn.textContent = L.cont; lessonBtn.classList.remove("hidden"); }
  } else if (!s.topic) {
    $("todayText").textContent = L.allDone;
  } else if (s.isLessonDay && !s.lessonDoneToday) {
    $("todayText").innerHTML = L.todayLesson(esc(topic));
    lessonBtn.textContent = L.start(topic); lessonBtn.classList.remove("hidden");
  } else {
    $("todayText").textContent = s.lessonDoneToday ? L.done : L.noLesson;
    lessonBtn.textContent = L.extra; lessonBtn.classList.remove("hidden");
  }
  // Spanish topic: let the mic listen in Spanish too.
  const spanish = mode === "lesson" && s.topic?.subject === "spanish";
  $("micLang").classList.toggle("hidden", !spanish || !Recognition);
  if (!spanish) $("micLang").value = "main";
}

async function refresh() {
  status = await api("/api/me");
  if (!status.activeLesson && mode === "lesson") mode = "chat";
  renderStatus();
  renderChat();
}

// ---------- actions ----------
async function startLesson() {
  if (busy) return;
  if (status.activeLesson) { mode = "lesson"; renderStatus(); renderChat(); return; }
  setBusy(true);
  mode = "lesson";
  $("chat").innerHTML = "";
  const wait = addTyping();
  try {
    const r = await api("/api/lesson/start", { method: "POST" });
    wait.remove();
    status = await api("/api/me");
    renderStatus(); renderChat();
    const last = status.activeLesson?.messages.at(-1);
    if (last?.role === "assistant" && $("autoSpeak").checked) say(last.content);
  } catch (e) {
    wait.remove(); addMessage({ role: "assistant", content: e.message });
  } finally { setBusy(false); }
}

async function send(text) {
  text = text.trim();
  if (!text || busy) return;
  setBusy(true);
  $("input").value = ""; autoGrow();
  const lessonId = mode === "lesson" ? status.activeLesson?.id : null;
  const userMsg = { role: "user", content: text };
  addMessage(userMsg);
  const wait = addTyping();
  try {
    const r = await api("/api/chat", { method: "POST", body: { message: text, lessonId } });
    wait.remove();
    const m = { role: "assistant", content: r.reply, sources: r.sources };
    addMessage(m, { speak: true });
    const list = lessonId ? status.activeLesson.messages : status.freeChat;
    list.push(userMsg, m);
    if (r.lessonFinished) {
      addMessage({ role: "assistant", content: t().lessonOver });
      status = await api("/api/me");
      mode = "chat";
      renderStatus();
    }
  } catch (e) {
    wait.remove(); addMessage({ role: "assistant", content: e.message });
  } finally { setBusy(false); $("input").focus(); }
}

function addTyping() {
  const el = document.createElement("div");
  el.className = "msg assistant typing"; el.textContent = t().thinking;
  $("chat").appendChild(el); $("chat").scrollTop = $("chat").scrollHeight;
  return el;
}
function setBusy(b) { busy = b; $("sendBtn").disabled = b; $("lessonBtn").disabled = b; }

function logout() {
  if (token) fetch(API + "/api/logout", { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  token = null; localStorage.removeItem("tutorToken");
  $("appView").classList.add("hidden"); $("loginView").classList.remove("hidden");
}

// ---------- voice ----------
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function micLanguage() {
  if ($("micLang").value === "es") return "es-ES";
  return status?.kid?.language === "nl" ? "nl-NL" : "en-GB";
}
function toggleMic() {
  if (rec) { rec.stop(); return; }
  rec = new Recognition();
  rec.lang = micLanguage();
  rec.interimResults = true;
  rec.continuous = false;
  const before = $("input").value ? $("input").value + " " : "";
  rec.onresult = (e) => {
    const text = [...e.results].map((r) => r[0].transcript).join("");
    $("input").value = before + text; autoGrow();
    if (e.results[e.results.length - 1].isFinal) { const v = $("input").value; rec.stop(); send(v); }
  };
  rec.onend = () => { rec = null; $("micBtn").classList.remove("on"); };
  rec.onerror = () => { rec = null; $("micBtn").classList.remove("on"); };
  window.speechSynthesis?.cancel();
  rec.start();
  $("micBtn").classList.add("on");
}

function say(text) {
  if (!window.speechSynthesis) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(plain(text));
  u.lang = t().speakLang;
  const voice = speechSynthesis.getVoices().find((v) => v.lang.replace("_", "-").startsWith(u.lang.slice(0, 2)));
  if (voice) u.voice = voice;
  u.rate = 1;
  speechSynthesis.speak(u);
}

function autoGrow() { const i = $("input"); i.style.height = "auto"; i.style.height = Math.min(i.scrollHeight, 160) + "px"; }

// ---------- wiring ----------
$("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  $("loginError").textContent = "";
  try {
    const r = await api("/api/login", { method: "POST", body: { passcode: $("passcode").value } });
    token = r.token; localStorage.setItem("tutorToken", token);
    $("passcode").value = "";
    await enter();
  } catch (err) { $("loginError").textContent = err.message; }
};
$("logoutBtn").onclick = logout;
$("lessonBtn").onclick = startLesson;
$("chatModeBtn").onclick = () => { mode = "chat"; renderStatus(); renderChat(); };
$("composer").onsubmit = (e) => { e.preventDefault(); send($("input").value); };
$("input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send($("input").value); } });
$("input").addEventListener("input", autoGrow);
$("autoSpeak").checked = localStorage.getItem("tutorSpeak") === "1";
$("autoSpeak").onchange = () => { localStorage.setItem("tutorSpeak", $("autoSpeak").checked ? "1" : "0"); if (!$("autoSpeak").checked) speechSynthesis?.cancel(); };
if (Recognition) { $("micBtn").classList.remove("hidden"); $("micBtn").onclick = toggleMic; }

async function enter() {
  $("loginView").classList.add("hidden"); $("appView").classList.remove("hidden");
  status = await api("/api/me");
  mode = status.activeLesson ? "lesson" : "chat";
  renderStatus(); renderChat();
}

if (token) enter().catch(() => logout());
