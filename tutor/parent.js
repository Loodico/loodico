// Kids AI Tutor: parent page.
const API = window.TUTOR_API;
const $ = (id) => document.getElementById(id);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const PRICES = { "claude-haiku-5-5": [0.1, 0.5], "claude-sonnet-5-5": [2, 10] }; // $ per million tokens (input, output)
const SUBJECTS = ["history", "geography", "general", "spanish"];

let token = sessionStorage.getItem("parentToken");
let kids = [];
let current = null; // selected kid
let editing = null; // kid being edited (null = new)
let topics = [];
let oldestMsgId = null;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.endsWith("/login")) { logout(); throw new Error("Please log in again"); }
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

// ---------- kids ----------
async function loadKids() {
  kids = await api("/api/parent/kids");
  $("noKids").classList.toggle("hidden", kids.length > 0);
  $("kidChips").innerHTML = "";
  for (const k of kids) {
    const b = document.createElement("button");
    b.className = "ghost" + (current?.id === k.id ? " active" : "");
    b.textContent = `${k.name} (${k.age})`;
    b.onclick = () => selectKid(k.id);
    $("kidChips").appendChild(b);
  }
  if (current) current = kids.find((k) => k.id === current.id) || null;
  if (!current && kids.length) return selectKid(kids[0].id);
  renderKidHeader();
}

function renderKidHeader() {
  $("kidPanel").classList.toggle("hidden", !current);
  if (!current) return;
  const k = current;
  $("kidTitle").textContent = k.name;
  $("kidStats").textContent =
    `${k.language === "nl" ? "Nederlands" : "English"} · lessons on ${k.lessonDays.map((d) => DAYS[d]).join(", ") || "no days"} · ` +
    `${k.lessonsDone} lessons done${k.lastLesson ? ` (last ${k.lastLesson})` : ""} · ${k.topicsDone}/${k.topicsTotal} topics · ${k.openMistakes} mistakes to review`;
  [...$("kidChips").children].forEach((b, i) => b.classList.toggle("active", kids[i]?.id === k.id));
}

async function selectKid(id) {
  current = kids.find((k) => k.id === id);
  renderKidHeader();
  showTab("convos");
}

function openKidForm(kid) {
  editing = kid;
  const f = $("kidForm");
  f.reset();
  $("kidFormTitle").textContent = kid ? `Edit ${kid.name}` : "Add kid";
  $("passLabel").textContent = kid ? "New passcode (leave empty to keep)" : "Passcode (at least 6 characters)";
  f.passcode.required = !kid;
  $("deleteKid").classList.toggle("hidden", !kid);
  $("kidFormError").textContent = "";
  if (kid) { f.name.value = kid.name; f.age.value = kid.age; f.language.value = kid.language; }
  const days = kid ? kid.lessonDays : [1, 2, 3, 4, 5];
  $("dayBoxes").innerHTML = DAYS.map((d, i) => `<label><input type="checkbox" value="${i}" ${days.includes(i) ? "checked" : ""}> ${d}</label>`).join("");
  f.classList.remove("hidden");
  f.scrollIntoView({ behavior: "smooth" });
}

$("kidForm").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  const body = {
    name: f.name.value, age: Number(f.age.value), language: f.language.value,
    lessonDays: [...$("dayBoxes").querySelectorAll("input:checked")].map((i) => Number(i.value)),
  };
  if (f.passcode.value) body.passcode = f.passcode.value;
  try {
    const saved = editing
      ? await api(`/api/parent/kids/${editing.id}`, { method: "PUT", body })
      : await api("/api/parent/kids", { method: "POST", body });
    f.classList.add("hidden");
    current = { id: saved.id };
    await loadKids();
    await selectKid(saved.id);
  } catch (err) { $("kidFormError").textContent = err.message; }
};
$("cancelKid").onclick = () => $("kidForm").classList.add("hidden");
$("deleteKid").onclick = async () => {
  const name = prompt(`This deletes ${editing.name}'s profile, chats and progress for good. Type their name to confirm:`);
  if (name !== editing.name) return;
  await api(`/api/parent/kids/${editing.id}`, { method: "DELETE" });
  $("kidForm").classList.add("hidden");
  current = null;
  await loadKids();
};
$("addKidBtn").onclick = () => openKidForm(null);
$("editKidBtn").onclick = () => openKidForm(current);

// ---------- tabs ----------
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
function showTab(name) {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("hidden", t.id !== `tab-${name}`));
  ({ convos: loadConvos, topics: loadTopics, lessons: loadLessons, mistakes: loadMistakes })[name]();
}

// Conversations
async function loadConvos(older = false) {
  const el = $("tab-convos");
  if (!older) { el.innerHTML = ""; oldestMsgId = null; }
  const msgs = await api(`/api/parent/kids/${current.id}/conversations${oldestMsgId ? `?before=${oldestMsgId}` : ""}`);
  if (!msgs.length && !older) { el.innerHTML = `<p class="muted">No conversations yet.</p>`; return; }
  if (!msgs.length) { $("olderBtn")?.remove(); return; }
  oldestMsgId = msgs[0].id;
  const frag = document.createElement("div");
  let lastKey = "";
  for (const m of msgs) {
    const key = `${m.day}|${m.lesson_id || "chat"}`;
    if (key !== lastKey) {
      const h = document.createElement("div");
      h.className = "convo-day";
      h.textContent = `${m.day} · ${m.lesson_id ? `Lesson: ${m.topic || "?"}` : "Free questions"}`;
      frag.appendChild(h);
      lastKey = key;
    }
    const d = document.createElement("div");
    d.className = `msg ${m.role}`;
    d.style.margin = ".3rem 0";
    const time = m.created_at.slice(11, 16);
    d.innerHTML = `${esc(m.content).replace(/\n/g, "<br>")}<div class="meta">${time} UTC${m.sources?.length ? " · " + m.sources.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>`).join(", ") : ""}</div>`;
    frag.appendChild(d);
  }
  $("olderBtn")?.remove();
  el.prepend(frag);
  if (msgs.length >= 200) {
    const b = document.createElement("button");
    b.id = "olderBtn"; b.className = "ghost small"; b.textContent = "Load older messages";
    b.onclick = () => loadConvos(true);
    el.prepend(b);
  }
}

// Curriculum
async function loadTopics() {
  topics = await api(`/api/parent/kids/${current.id}/topics`);
  renderTopics();
}
function renderTopics(dirty = false) {
  const el = $("tab-topics");
  el.innerHTML = `
    <p class="muted">Lessons follow this order. The first topic that isn't done is next. A topic is marked done when the tutor decides it's mastered; you can change that here.</p>
    <table><thead><tr><th>#</th><th>Subject</th><th>Topic</th><th>Status</th><th></th></tr></thead><tbody>
    ${topics.map((t, i) => `<tr>
      <td>${i + 1}</td>
      <td><select data-i="${i}" data-f="subject">${SUBJECTS.map((s) => `<option ${s === t.subject ? "selected" : ""}>${s}</option>`).join("")}</select></td>
      <td><input data-i="${i}" data-f="title" value="${esc(t.title)}"></td>
      <td><select data-i="${i}" data-f="status"><option ${t.status === "todo" ? "selected" : ""}>todo</option><option ${t.status === "done" ? "selected" : ""}>done</option></select></td>
      <td style="white-space:nowrap"><button class="ghost small" data-up="${i}">↑</button><button class="ghost small" data-down="${i}">↓</button><button class="ghost small" data-del="${i}">✕</button></td>
    </tr>`).join("")}
    </tbody></table>
    <div class="row" style="margin-top:.8rem">
      <button class="ghost small" id="addTopic">+ Add topic</button>
      <button id="saveTopics" class="small" ${dirty ? "" : "disabled"}>Save curriculum</button>
      <span id="topicMsg" class="muted"></span>
    </div>
    <div class="card" style="margin-top:1rem">
      <h3 style="margin-top:0">✨ Suggest topics with AI</h3>
      <p class="muted">Uses Claude Sonnet 5.5 (about 1 cent per request). Suggestions are added to the list only when you pick them.</p>
      <div class="grid2">
        <label>Subjects or interests <input id="planSubjects" placeholder="e.g. WW1, South America, more Spanish verbs"></label>
        <label>Notes <input id="planNotes" placeholder="e.g. loves maps, has a test on Romans in March"></label>
      </div>
      <div class="row" style="margin-top:.6rem"><button class="small" id="planBtn">Suggest 12 topics</button><span id="planMsg" class="muted"></span></div>
      <div id="planOut"></div>
    </div>`;
  const markDirty = () => { $("saveTopics").disabled = false; };
  el.querySelectorAll("[data-f]").forEach((inp) => (inp.onchange = inp.oninput = () => { topics[inp.dataset.i][inp.dataset.f] = inp.value; markDirty(); }));
  el.querySelectorAll("[data-up]").forEach((b) => (b.onclick = () => { const i = +b.dataset.up; if (i > 0) { [topics[i - 1], topics[i]] = [topics[i], topics[i - 1]]; renderTopics(true); } }));
  el.querySelectorAll("[data-down]").forEach((b) => (b.onclick = () => { const i = +b.dataset.down; if (i < topics.length - 1) { [topics[i + 1], topics[i]] = [topics[i], topics[i + 1]]; renderTopics(true); } }));
  el.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => { topics.splice(+b.dataset.del, 1); renderTopics(true); }));
  $("addTopic").onclick = () => { topics.push({ subject: "history", title: "", status: "todo" }); renderTopics(true); };
  $("saveTopics").onclick = async () => {
    try {
      topics = await api(`/api/parent/kids/${current.id}/topics`, { method: "PUT", body: { topics } });
      renderTopics(); $("topicMsg").textContent = "Saved ✓";
      loadKids();
    } catch (e) { $("topicMsg").textContent = e.message; }
  };
  $("planBtn").onclick = suggestTopics;
}

async function suggestTopics() {
  $("planBtn").disabled = true; $("planMsg").textContent = "Thinking… (up to a minute)";
  try {
    const { suggestions } = await api(`/api/parent/kids/${current.id}/plan`, {
      method: "POST", body: { subjects: $("planSubjects").value, notes: $("planNotes").value },
    });
    $("planMsg").textContent = "";
    $("planOut").innerHTML = `<div style="margin-top:.6rem">${suggestions.map((s, i) =>
      `<label style="display:flex;gap:.5rem;align-items:center;color:var(--ink)"><input type="checkbox" style="width:auto" checked data-s="${i}"> <span class="tag ${s.subject}">${s.subject}</span> ${esc(s.title)}</label>`).join("")}
      <button class="small" id="addPicked" style="margin-top:.6rem">Add picked topics to the end</button></div>`;
    $("addPicked").onclick = () => {
      $("planOut").querySelectorAll("input:checked").forEach((c) => topics.push({ ...suggestions[c.dataset.s], status: "todo" }));
      renderTopics(true);
      $("topicMsg").textContent = "Added. Click Save to keep them.";
    };
  } catch (e) { $("planMsg").textContent = e.message; }
  finally { $("planBtn").disabled = false; }
}

// Lessons
async function loadLessons() {
  const rows = await api(`/api/parent/kids/${current.id}/lessons`);
  $("tab-lessons").innerHTML = rows.length
    ? `<table><thead><tr><th>Started (UTC)</th><th>Topic</th><th>Result</th><th>Summary</th></tr></thead><tbody>${rows.map((l) => `<tr>
        <td>${esc(l.started_at)}</td><td>${esc(l.topic)}</td>
        <td>${l.completed_at ? (l.topic_mastered ? '<span class="tag done">mastered</span>' : '<span class="tag">finished</span>') : '<span class="tag">in progress</span>'}</td>
        <td>${esc(l.summary || "")}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted">No lessons yet.</p>`;
}

// Mistakes
async function loadMistakes() {
  const rows = await api(`/api/parent/kids/${current.id}/mistakes`);
  $("tab-mistakes").innerHTML = rows.length
    ? `<p class="muted">Wrong answers come back as warm-up questions in later lessons until they're answered right.</p>
      <table><thead><tr><th>Question</th><th>Their answer</th><th>Correct answer</th><th>Topic</th><th>Status</th></tr></thead><tbody>${rows.map((m) => `<tr>
        <td>${esc(m.question)}</td><td>${esc(m.kid_answer)}</td><td>${esc(m.correct_answer)}</td><td>${esc(m.topic)}</td>
        <td>${m.resolved ? '<span class="tag done">fixed</span>' : `<span class="tag">reviewed ${m.times_reviewed}×</span>`}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted">No mistakes recorded yet.</p>`;
}

// ---------- usage ----------
async function loadUsage() {
  const rows = await api("/api/parent/usage");
  if (!rows.length) { $("usage").innerHTML = `<p class="muted">No usage yet.</p>`; return; }
  const name = (id) => (id === 0 ? "Curriculum planning" : id === -1 ? "Stapje (Dutch)" : kids.find((k) => k.id === id)?.name || `Kid ${id}`);
  const months = {};
  $("usage").innerHTML = `<table><thead><tr><th>Month</th><th>Who</th><th>Model</th><th>Requests</th><th>Tokens in / out</th><th>Est. cost</th></tr></thead><tbody>${rows.map((r) => {
    const [pi, po] = PRICES[r.model] || [0, 0];
    const cost = (r.input_tokens * pi + r.output_tokens * po) / 1e6;
    months[r.month] = (months[r.month] || 0) + cost;
    return `<tr><td>${r.month}</td><td>${esc(name(r.kid_id))}</td><td>${esc(r.model)}</td><td>${r.requests}</td><td>${r.input_tokens.toLocaleString()} / ${r.output_tokens.toLocaleString()}</td><td>$${cost.toFixed(3)}</td></tr>`;
  }).join("")}</tbody></table><p><b>Totals:</b> ${Object.entries(months).map(([m, c]) => `${m}: $${c.toFixed(2)}`).join(" · ")}</p>`;
}

$("selftestBtn").onclick = async () => {
  $("selftestMsg").textContent = "Testing…";
  try {
    const r = await api("/api/parent/selftest");
    $("selftestMsg").textContent = r.ok ? `✅ Claude works (${r.model} replied "${r.reply.trim()}")` : `❌ ${r.error}`;
  } catch (e) { $("selftestMsg").textContent = `❌ ${e.message}`; }
};

// ---------- login ----------
$("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  $("loginError").textContent = "";
  try {
    const r = await api("/api/parent/login", { method: "POST", body: { passcode: $("passcode").value } });
    token = r.token; sessionStorage.setItem("parentToken", token);
    $("passcode").value = "";
    await enter();
  } catch (err) { $("loginError").textContent = err.message; }
};
function logout() {
  if (token) fetch(API + "/api/logout", { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  token = null; sessionStorage.removeItem("parentToken");
  $("appView").classList.add("hidden"); $("loginView").classList.remove("hidden");
}
$("logoutBtn").onclick = logout;

async function enter() {
  $("loginView").classList.add("hidden"); $("appView").classList.remove("hidden");
  await loadKids();
  await loadUsage();
}
if (token) enter().catch(() => logout());
