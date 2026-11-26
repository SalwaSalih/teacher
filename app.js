"use strict";

/* ---------- Oppsett ---------- */
const cfg = window.APP_CONFIG || {};
const DEMO =
  !cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes("DIN-") ||
  !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY.includes("DIN-");

const $ = (sel) => document.querySelector(sel);

// Feil fra Google-innlogging kommer tilbake i adressen (f.eks. e-post ikke godkjent).
const URL_AUTH_ERROR = (() => {
  const params = new URLSearchParams(location.search.slice(1) + "&" + location.hash.slice(1));
  const msg = params.get("error_description") || params.get("error");
  if (msg) history.replaceState(null, "", location.pathname);
  return msg;
})();
const state = {
  user: null,
  activities: [],
  view: "list",
  weekStart: startOfWeek(new Date()),
  editingId: null,
  openMaps: new Set(),
  authMode: "login",
  lang: "en",
  profiles: [],
  messages: [],
  chatWith: "all",     // "all" = gruppechat, ellers id til en lærer
  chatPane: "list",    // mobil: "list" (samtaler) eller "pane" (meldinger)
};

/* ---------- Språk ---------- */
const LANGS = Object.keys(window.I18N);
function t(key, vars = {}) {
  const dict = window.I18N[state.lang] || window.I18N.en;
  let s = dict[key] ?? window.I18N.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v);
  return s;
}
function pickLang() {
  let saved = null;
  try { saved = localStorage.getItem("aktivitetsplan-lang"); } catch { /* ignorer */ }
  if (LANGS.includes(saved)) return saved;
  const nav = (navigator.language || "").toLowerCase();
  return nav.startsWith("ku") || nav.startsWith("ckb") || nav.startsWith("ar") ? "ku" : "en";
}
function setLang(lang) {
  state.lang = LANGS.includes(lang) ? lang : "en";
  try { localStorage.setItem("aktivitetsplan-lang", state.lang); } catch { /* ignorer */ }
  const d = window.I18N[state.lang];
  document.documentElement.lang = d._lang;
  document.documentElement.dir = d._dir;
  document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => el.setAttribute("aria-label", t(el.dataset.i18nAria)));
  document.querySelectorAll("[data-i18n-title]").forEach((el) => (el.title = t(el.dataset.i18nTitle)));
  $("#gradeList").innerHTML = t("grades").map((g) => `<option value="${esc(g)}"></option>`).join("");
  const name = cfg.SCHOOL_NAME || t("appName");
  $("#schoolName").textContent = name;
  document.title = name;
  $("#langSwitch").innerHTML = LANGS.map((l) =>
    `<button type="button" data-lang="${l}" aria-selected="${l === state.lang}" lang="${window.I18N[l]._lang}">${esc(window.I18N[l]._name)}</button>`).join("");
  if ($("#authDialog").open) openAuth(state.authMode);
  render();
}

/* ---------- Datoverktøy ---------- */
function pad(n) { return String(n).padStart(2, "0"); }
function toISO(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fromISO(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
function startOfWeek(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
}
function fmt(d, kind) {
  const dict = window.I18N[state.lang];
  if (dict._weekdays) {
    const dm = `${d.getDate()} ${dict._months[d.getMonth()]}`;
    return kind === "dm" ? dm : `${dict._weekdays[d.getDay()]} ${dm}`;
  }
  const opts = kind === "long" ? { weekday: "long", day: "numeric", month: "long" }
    : kind === "short" ? { weekday: "short", day: "numeric", month: "short" }
    : { day: "numeric", month: "short" };
  return new Intl.DateTimeFormat(dict._locale, opts).format(d);
}
const hhmm = (t) => (t ? String(t).slice(0, 5) : "");
function timeRange(a) {
  if (!a.start_time && !a.end_time) return t("allDay");
  if (a.start_time && a.end_time) return `${hhmm(a.start_time)}–${hhmm(a.end_time)}`;
  return hhmm(a.start_time || a.end_time);
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function sortActivities(list) {
  return list.sort((a, b) =>
    a.date.localeCompare(b.date) || (hhmm(a.start_time) || "00:00").localeCompare(hhmm(b.start_time) || "00:00") || a.title.localeCompare(b.title)
  );
}

/* ---------- Backend: Supabase ---------- */
function supabaseApi() {
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  const mapUser = (u) => (u ? { id: u.id, email: u.email, name: u.user_metadata?.full_name || u.user_metadata?.name || u.email } : null);
  const check = ({ data, error }) => { if (error) throw error; return data; };
  return {
    async getUser() { const { data } = await sb.auth.getSession(); return mapUser(data.session?.user); },
    onAuthChange(cb) { sb.auth.onAuthStateChange((_e, session) => cb(mapUser(session?.user))); },
    async signUp(name, email, password) {
      const data = check(await sb.auth.signUp({
        email, password,
        options: { data: { full_name: name }, emailRedirectTo: location.href.split("#")[0] },
      }));
      return { needsConfirm: !data.session };
    },
    async signIn(email, password) { check(await sb.auth.signInWithPassword({ email, password })); },
    async signOut() { await sb.auth.signOut(); },
    async signInWithGoogle() {
      check(await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } }));
    },
    async isApproved() {
      const { data, error } = await sb.rpc("is_approved");
      return error ? true : !!data; // ved teknisk feil: ikke kast ut brukeren, databasen beskytter uansett
    },
    async isAdmin() { const { data, error } = await sb.rpc("is_admin"); return !error && !!data; },
    async list() { return check(await sb.from("activities").select("*").order("date")); },
    async add(a) { return check(await sb.from("activities").insert(a).select().single()); },
    async update(id, a) { return check(await sb.from("activities").update(a).eq("id", id).select().single()); },
    async remove(id) { check(await sb.from("activities").delete().eq("id", id)); },
    subscribe(cb) {
      sb.channel("activities-changes")
        .on("postgres_changes", { event: "*", schema: "public", table: "activities" }, cb)
        .subscribe();
    },
    async listProfiles() { return check(await sb.from("profiles").select("id, full_name").order("full_name")); },
    async listMessages() {
      const rows = check(await sb.from("messages").select("*").order("created_at", { ascending: false }).limit(1000));
      return rows.reverse();
    },
    async sendMessage(m) { return check(await sb.from("messages").insert(m).select().single()); },
    async deleteMessage(id) { check(await sb.from("messages").delete().eq("id", id)); },
    subscribeMessages(cb) {
      sb.channel("messages-changes")
        .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, cb)
        .subscribe();
    },
  };
}

/* ---------- Backend: demo (lagres i nettleseren) ---------- */
function demoApi() {
  const KEY = "aktivitetsplan-demo-v2";
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
  const save = (db) => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* ignorer */ } };
  let db = load();
  if (!db) {
    const t = new Date();
    db = {
      user: null,
      activities: [
        { id: "d1", user_id: "demo-kari", teacher_name: "Sara Ahmed", title: "Museum trip", date: toISO(addDays(t, 1)), start_time: "08:30", end_time: "10:00", grade: "Grade 5", location: "Norsk Teknisk Museum, Oslo", description: "Bring a packed lunch." },
        { id: "d2", user_id: "demo-ola", teacher_name: "John Smith", title: "Parents' meeting", date: toISO(addDays(t, 1)), start_time: "18:00", end_time: "19:30", grade: "Grade 8", location: "", description: "" },
        { id: "d3", user_id: "demo-per", teacher_name: "ئاراس محەمەد", title: "رۆژا وەرزشێ", date: toISO(addDays(t, 3)), start_time: "", end_time: "", grade: "هەمی قوتابخانە", location: "Frognerparken, Oslo", description: "جلکێن وەرزشێ د گەل خۆ ببە." },
      ],
    };
    save(db);
  }
  if (!db.profiles) {
    const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
    db.profiles = [
      { id: "demo-kari", full_name: "Sara Ahmed" },
      { id: "demo-ola", full_name: "John Smith" },
      { id: "demo-per", full_name: "ئاراس محەمەد" },
    ];
    db.messages = [
      { id: "m1", sender_id: "demo-kari", recipient_id: null, body: "Hi everyone! Remember the staff meeting on Thursday.", created_at: ago(90) },
      { id: "m2", sender_id: "demo-per", recipient_id: null, body: "سلاڤ! ئەز دێ هێم.", created_at: ago(60) },
      { id: "m3", sender_id: "demo-ola", recipient_id: null, body: "Thanks Sara, see you there.", created_at: ago(30) },
    ];
    save(db);
  }
  const ensureProfile = (u) => {
    if (u && !db.profiles.some((p) => p.id === u.id)) db.profiles.push({ id: u.id, full_name: u.name });
  };
  let authCb = () => {};
  return {
    async getUser() { return db.user; },
    onAuthChange(cb) { authCb = cb; },
    async signUp(name, email) { db.user = { id: "demo-" + email.toLowerCase(), email, name: name || email }; ensureProfile(db.user); save(db); authCb(db.user); return { needsConfirm: false }; },
    async signIn(email) {
      const id = "demo-" + email.toLowerCase();
      const known = db.profiles.find((p) => p.id === id);
      db.user = { id, email, name: known ? known.full_name : email.split("@")[0] };
      ensureProfile(db.user); save(db); authCb(db.user);
    },
    async signOut() { db.user = null; save(db); authCb(null); },
    async signInWithGoogle() { db.user = { id: "demo-google", email: "demo@gmail.com", name: "Google Demo" }; ensureProfile(db.user); save(db); authCb(db.user); },
    async isApproved() { return true; },
    async isAdmin() { return true; },
    async list() { return structuredClone(db.activities); },
    async add(a) { const row = { ...a, id: crypto.randomUUID(), user_id: db.user.id, created_at: new Date().toISOString() }; db.activities.push(row); save(db); return row; },
    async update(id, a) { const i = db.activities.findIndex((x) => x.id === id); db.activities[i] = { ...db.activities[i], ...a }; save(db); return db.activities[i]; },
    async remove(id) { db.activities = db.activities.filter((x) => x.id !== id); save(db); },
    subscribe() {},
    async listProfiles() { return structuredClone(db.profiles); },
    async listMessages() { return structuredClone(db.messages); },
    async sendMessage(m) { const row = { ...m, id: crypto.randomUUID(), sender_id: db.user.id, created_at: new Date().toISOString() }; db.messages.push(row); save(db); return row; },
    async deleteMessage(id) { db.messages = db.messages.filter((x) => x.id !== id); save(db); },
    subscribeMessages() {},
  };
}

const api = DEMO ? demoApi() : supabaseApi();

/* ---------- Data ---------- */
async function refresh() {
  try {
    state.activities = sortActivities(await api.list());
    setStatus("");
  } catch (e) {
    setStatus(t("loadFailed") + (e.message || e));
  }
  render();
}

function setStatus(msg) { $("#status").textContent = msg; }

/* ---------- Visning ---------- */
function filtered({ ignorePeriod = false } = {}) {
  const q = $("#search").value.trim().toLowerCase();
  const teacher = $("#teacherFilter").value;
  const grade = $("#gradeFilter").value;
  const period = $("#periodFilter").value;
  const today = toISO(new Date());
  let list = state.activities.filter((a) => {
    if (teacher && a.teacher_name !== teacher) return false;
    if (grade && a.grade !== grade) return false;
    if (!ignorePeriod) {
      if (period === "upcoming" && a.date < today) return false;
      if (period === "past" && a.date >= today) return false;
    }
    if (q) {
      const hay = [a.title, a.description, a.location, a.grade, a.teacher_name].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  if (!ignorePeriod && period === "past") list = list.slice().reverse();
  return list;
}

function fillSelect(sel, values, label) {
  const current = sel.value;
  sel.innerHTML = `<option value="">${label}</option>` + values.map((v) => `<option>${esc(v)}</option>`).join("");
  sel.value = values.includes(current) ? current : "";
}

function render() {
  const uniq = (key) => [...new Set(state.activities.map((a) => a[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  fillSelect($("#teacherFilter"), uniq("teacher_name"), t("allTeachers"));
  fillSelect($("#gradeFilter"), uniq("grade"), t("allGrades"));

  document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.view === state.view)));
  const chat = state.view === "chat";
  $("#periodFilter").hidden = state.view !== "list";
  $("#weekNav").hidden = state.view !== "week";
  ["#newBtn", "#search", "#teacherFilter", "#gradeFilter"].forEach((sel) => ($(sel).hidden = chat));
  const unread = totalUnread();
  $("#chatBadge").textContent = unread > 99 ? "99+" : String(unread);
  $("#chatBadge").hidden = !unread;
  $("#newBtn").innerHTML = icon(state.user ? "plus" : "login") + `<span>${esc(state.user ? t("newActivity") : t("loginToAdd"))}</span>`;

  renderUser();
  if (state.view === "list") renderList(); else if (state.view === "week") renderWeek(); else renderChat();

  // Rolig inngangsanimasjon bare når visningen faktisk byttes (ikke ved hver oppdatering).
  const animKey = [state.view, state.view === "week" ? toISO(state.weekStart) : "", state.view === "chat" ? state.chatWith : "",
    state.view === "chat" ? (state.messages || []).length > 0 : state.activities.length > 0].join("|");
  $("#content").classList.toggle("enter", animKey !== state.animKey);
  state.animKey = animKey;
}

function renderUser() {
  const el = $("#userArea");
  if (state.user) {
    const admin = state.isAdmin ? `<a class="btn small admin-link" href="admin.html">${icon("shield")}<span>${esc(t("adminLink"))}</span></a>` : "";
    el.innerHTML = `<span class="who">${esc(state.user.name)}</span>${admin}<button class="btn small" id="logoutBtn" type="button">${icon("logout")}<span>${esc(t("logout"))}</span></button>`;
    $("#logoutBtn").onclick = () => api.signOut();
  } else {
    el.innerHTML = `<button class="btn small" id="loginBtn" type="button">${icon("login")}<span>${esc(t("login"))}</span></button>`;
    $("#loginBtn").onclick = () => openAuth("login");
  }
}

/* Google Maps: vanlig lenke + innebygd kart. Krever ingen API-nøkkel. */
function mapsLink(place) { return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(place); }
function mapsEmbed(place) { return "https://maps.google.com/maps?q=" + encodeURIComponent(place) + "&z=15&output=embed"; }

function cardHTML(a) {
  // Admin kan endre/slette alle aktiviteter; databasen sjekker det samme.
  const mine = state.user && (state.user.id === a.user_id || state.isAdmin);
  const mapOpen = state.openMaps.has(a.id);
  const place = a.location
    ? `${icon("pin")}<a href="${esc(mapsLink(a.location))}" target="_blank" rel="noopener" title="${esc(t("openInMaps"))}">${esc(a.location)}</a>
       <button class="link-btn" type="button" data-map="${esc(a.id)}" aria-expanded="${mapOpen}">${icon("map")}${esc(mapOpen ? t("hideMap") : t("showMap"))}</button>`
    : "";
  const meta = [place, `<span class="nw">${icon("user")}${esc(a.teacher_name)}</span>`].filter(Boolean).map((x) => `<span class="meta-item">${x}</span>`).join("");
  const map = a.location && mapOpen
    ? `<iframe class="map" src="${esc(mapsEmbed(a.location))}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" title="${esc(t("mapTitle"))}: ${esc(a.location)}"></iframe>`
    : "";
  return `
    <article class="card">
      <div class="time">${icon("clock")}<span>${esc(timeRange(a))}</span></div>
      <div class="body">
        <div class="title-row">
          <span class="title" dir="auto">${esc(a.title)}</span>
          ${a.grade ? `<span class="badge" dir="auto">${esc(a.grade)}</span>` : ""}
        </div>
        <div class="meta">${meta}</div>
        ${a.description ? `<div class="desc" dir="auto">${esc(a.description)}</div>` : ""}
        ${map}
      </div>
      ${mine ? `<div class="tools">
        <button class="btn small" type="button" data-edit="${esc(a.id)}">${icon("edit")}<span>${esc(t("edit"))}</span></button>
        <button class="btn small danger" type="button" data-delete="${esc(a.id)}">${icon("trash")}<span>${esc(t("delete"))}</span></button>
      </div>` : ""}
    </article>`;
}

function renderList() {
  const list = filtered();
  const content = $("#content");
  if (!list.length) {
    content.innerHTML = `<div class="empty">${esc(t("empty"))}${state.user ? " " + esc(t("emptyHint")) : ""}</div>`;
    return;
  }
  const today = toISO(new Date());
  let html = "", last = null;
  for (const a of list) {
    if (a.date !== last) {
      last = a.date;
      const isToday = a.date === today;
      html += `<h2 class="day-heading${isToday ? " is-today" : ""}">${isToday ? esc(t("todayPrefix")) : ""}${esc(fmt(fromISO(a.date), "long"))}</h2>`;
    }
    html += cardHTML(a);
  }
  content.innerHTML = html;
}

function renderWeek() {
  const start = state.weekStart;
  const end = addDays(start, 6);
  const dict = window.I18N[state.lang];
  const month = (d) => dict._months ? dict._months[d.getMonth()] : new Intl.DateTimeFormat(dict._locale, { month: "short" }).format(d);
  const range = start.getMonth() === end.getMonth()
    ? `<bdi dir="ltr">${start.getDate()}–${end.getDate()}</bdi> ${esc(month(end))}`
    : `<span class="nw"><bdi dir="ltr">${start.getDate()}</bdi> ${esc(month(start))}</span> – <span class="nw"><bdi dir="ltr">${end.getDate()}</bdi> ${esc(month(end))}</span>`;
  $("#weekLabel").innerHTML = `<span class="wk">${esc(t("weekLabel", { n: isoWeek(start) }))}</span><span class="range">${range}</span>`;
  const list = filtered({ ignorePeriod: true });
  const today = toISO(new Date());
  let html = `<div class="week-grid">`;
  for (let i = 0; i < 7; i++) {
    const d = toISO(addDays(start, i));
    const items = list.filter((a) => a.date === d);
    html += `<section class="week-day${d === today ? " is-today" : ""}"><h3>${esc(fmt(fromISO(d), "short"))}</h3>`;
    html += items.map((a) => `
      <div class="week-item" data-show="${esc(a.id)}" title="${esc(a.description || "")}">
        <div class="t">${esc(timeRange(a))}</div>
        <div class="n" dir="auto">${esc(a.title)}</div>
        <div class="t">${esc([a.grade, a.teacher_name].filter(Boolean).join(" · "))}</div>
        ${a.location ? `<div class="t">${icon("pin")}<a href="${esc(mapsLink(a.location))}" target="_blank" rel="noopener">${esc(a.location)}</a></div>` : ""}
      </div>`).join("");
    html += `</section>`;
  }
  $("#content").innerHTML = html + `</div>`;
}

/* ---------- Chat ---------- */
async function refreshChat() {
  if (!state.user) { state.profiles = []; state.messages = []; render(); return; }
  try {
    const [profiles, messages] = await Promise.all([api.listProfiles(), api.listMessages()]);
    state.profiles = profiles;
    state.messages = messages;
  } catch (e) {
    setStatus(t("loadFailed") + (e.message || e));
  }
  render();
}

function convKey(m) {
  if (!m.recipient_id) return "all";
  return m.sender_id === state.user.id ? m.recipient_id : m.sender_id;
}
function convMessages(key) {
  return state.messages.filter((m) => convKey(m) === key);
}
function readKey() { return "aktivitetsplan-read-" + (state.user?.id || ""); }
function getRead() { try { return JSON.parse(localStorage.getItem(readKey())) || {}; } catch { return {}; } }
function markRead(key) {
  const msgs = convMessages(key);
  if (!msgs.length) return;
  const read = getRead();
  read[key] = msgs[msgs.length - 1].created_at;
  try { localStorage.setItem(readKey(), JSON.stringify(read)); } catch { /* ignorer */ }
}
function unreadCount(key, read = getRead()) {
  const since = read[key] || "";
  return convMessages(key).filter((m) => m.sender_id !== state.user.id && m.created_at > since).length;
}
function totalUnread() {
  if (!state.user) return 0;
  const read = getRead();
  const keys = new Set(state.messages.map(convKey));
  if (state.view === "chat" && (state.chatPane === "pane" || window.innerWidth > 760)) keys.delete(state.chatWith);
  let n = 0;
  keys.forEach((k) => (n += unreadCount(k, read)));
  return n;
}
function profileName(id) {
  if (id === state.user?.id) return state.user.name;
  return state.profiles.find((p) => p.id === id)?.full_name || "?";
}
function initials(name) {
  return String(name).trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}
function msgTime(iso) {
  const d = new Date(iso);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return toISO(d) === toISO(new Date()) ? time : `${fmt(d, "dm")} ${time}`;
}

function renderChat() {
  const content = $("#content");
  if (!state.user) {
    content.innerHTML = `<div class="empty">${esc(t("chatLoginNeeded"))}<br><br>
      <button class="btn primary" type="button" data-chat-login>${icon("login")}<span>${esc(t("login"))}</span></button></div>`;
    return;
  }

  // Ta vare på det som skrives mens siden tegnes på nytt
  const oldInput = $("#chatInput");
  const hadFocus = oldInput && document.activeElement === oldInput;
  if (oldInput) state.drafts = { ...(state.drafts || {}), [oldInput.dataset.conv]: oldInput.value };

  const others = state.profiles.filter((p) => p.id !== state.user.id);
  if (state.chatWith !== "all" && !others.some((p) => p.id === state.chatWith)) state.chatWith = "all";
  const read = getRead();
  const last = (key) => { const m = convMessages(key); return m[m.length - 1]; };
  const sorted = others.slice().sort((a, b) => {
    const la = last(a.id)?.created_at || "", lb = last(b.id)?.created_at || "";
    return lb.localeCompare(la) || a.full_name.localeCompare(b.full_name);
  });

  const item = (key, name, isGroup) => {
    const lm = last(key);
    const un = key === state.chatWith ? 0 : unreadCount(key, read);
    const preview = lm ? (lm.sender_id === state.user.id ? t("you") + ": " : "") + lm.body : "";
    return `<button type="button" class="conv${key === state.chatWith ? " active" : ""}" data-conv="${esc(key)}">
      <span class="avatar${isGroup ? " group" : ""}" aria-hidden="true">${isGroup ? icon("users") : esc(initials(name))}</span>
      <span class="conv-text"><span class="conv-name"><bdi>${esc(name)}</bdi></span>
        ${preview ? `<span class="conv-preview"><bdi>${esc(preview)}</bdi></span>` : ""}</span>
      ${un ? `<span class="count">${un}</span>` : ""}
    </button>`;
  };

  const isGroup = state.chatWith === "all";
  const title = isGroup ? t("allTeachersChat") : profileName(state.chatWith);
  const hint = isGroup ? t("groupChatHint") : t("privateHint", { name: title });
  const msgs = convMessages(state.chatWith);
  let lastDay = null;
  const newestId = msgs.length ? msgs[msgs.length - 1].id : null;
  const animateId = state.lastMsgId !== undefined && newestId !== state.lastMsgId ? newestId : null;
  state.lastMsgId = newestId;
  const bubbles = msgs.map((m) => {
    const mine = m.sender_id === state.user.id;
    const day = toISO(new Date(m.created_at));
    let sep = "";
    if (day !== lastDay) { lastDay = day; sep = `<div class="msg-day">${esc(day === toISO(new Date()) ? t("today") : fmt(new Date(m.created_at), "long"))}</div>`; }
    return `${sep}<div class="msg${mine ? " mine" : ""}${m.id === animateId ? " new" : ""}">
      ${!mine && isGroup ? `<div class="msg-from" dir="auto">${esc(profileName(m.sender_id))}</div>` : ""}
      <div class="bubble" dir="auto">${esc(m.body)}</div>
      <div class="msg-meta"><bdi dir="ltr">${esc(msgTime(m.created_at))}</bdi>
        ${mine || (isGroup && state.isAdmin) ? `<button type="button" class="link-btn" data-del-msg="${esc(m.id)}" aria-label="${esc(t("deleteMessage"))}">${esc(t("delete"))}</button>` : ""}</div>
    </div>`;
  }).join("");

  content.innerHTML = `
    <div class="chat" data-pane="${state.chatPane}">
      <aside class="chat-list" aria-label="${esc(t("chat"))}">
        ${item("all", t("allTeachersChat"), true)}
        <div class="chat-list-head">${esc(t("privateMessages"))}</div>
        ${sorted.length ? sorted.map((p) => item(p.id, p.full_name, false)).join("") : `<p class="chat-none">${esc(t("noTeachers"))}</p>`}
      </aside>
      <section class="chat-pane">
        <header class="chat-head">
          <button type="button" class="btn small chat-back" data-chat-back aria-label="${esc(t("back"))}">${icon("left", "flip")}</button>
          <div><div class="chat-title" dir="auto">${esc(title)}</div><div class="chat-hint">${icon("lock")}${esc(hint)}</div></div>
        </header>
        <div class="chat-msgs" id="chatMsgs">${bubbles || `<div class="chat-none">${esc(t("noMessages"))}</div>`}</div>
        <form class="chat-form" id="chatForm">
          <textarea id="chatInput" data-conv="${esc(state.chatWith)}" rows="1" maxlength="2000" dir="auto"
            placeholder="${esc(t("messagePh"))}" aria-label="${esc(t("messagePh"))}"></textarea>
          <button class="btn primary" type="submit">${icon("send")}<span>${esc(t("send"))}</span></button>
        </form>
      </section>
    </div>`;

  const input = $("#chatInput");
  input.value = state.drafts?.[state.chatWith] || "";
  autoGrow(input);
  if (hadFocus) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  const box = $("#chatMsgs");
  box.scrollTop = box.scrollHeight;
  if (state.chatPane === "pane" || window.innerWidth > 760) markRead(state.chatWith);
}

function autoGrow(el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 140) + "px"; }
function focusChatInput() { if (window.innerWidth > 760 || state.chatPane === "pane") $("#chatInput")?.focus(); }

async function sendChat() {
  const input = $("#chatInput");
  const body = input.value.trim();
  if (!body) return;
  const conv = state.chatWith;
  input.value = "";
  state.drafts = { ...(state.drafts || {}), [conv]: "" };
  try {
    await api.sendMessage({ body, recipient_id: conv === "all" ? null : conv });
    await refreshChat();
    $("#chatInput")?.focus();
  } catch (ex) {
    input.value = body;
    setStatus(t("sendFailed") + translateError(ex));
  }
}

$("#content").addEventListener("submit", (e) => {
  if (e.target.id !== "chatForm") return;
  e.preventDefault();
  sendChat();
});
$("#content").addEventListener("keydown", (e) => {
  if (e.target.id === "chatInput" && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendChat();
  }
});
$("#content").addEventListener("input", (e) => {
  if (e.target.id === "chatInput") {
    autoGrow(e.target);
    state.drafts = { ...(state.drafts || {}), [e.target.dataset.conv]: e.target.value };
  }
});

/* ---------- Innlogging ---------- */
async function enforceApproval(u) {
  state.isAdmin = false;
  if (!u) return null;
  if (await api.isApproved()) {
    state.isAdmin = await api.isAdmin(); // viser bare lenken; databasen sjekker uansett
    return u;
  }
  await api.signOut();
  setStatus(t("errNotApproved"));
  return null;
}

$("#googleBtn").addEventListener("click", async () => {
  $("#authError").textContent = "";
  try {
    await api.signInWithGoogle();
    if (DEMO) $("#authDialog").close();
  } catch (ex) {
    $("#authError").textContent = translateError(ex);
  }
});

function openAuth(mode) {
  state.authMode = mode;
  const signup = mode === "signup";
  document.querySelectorAll("[data-auth]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.auth === mode)));
  $("#nameRow").hidden = !signup;
  $("#authForm").elements.name.required = signup;
  $("#authForm").elements.password.autocomplete = signup ? "new-password" : "current-password";
  $("#authTitle").textContent = signup ? t("signupTitle") : t("login");
  $("#authSubmit").textContent = signup ? t("signup") : t("login");
  $("#authError").textContent = "";
  if (!$("#authDialog").open) $("#authDialog").showModal();
}

$("#authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const err = $("#authError");
  err.textContent = "";
  try {
    if (state.authMode === "signup") {
      const name = f.elements.name.value.trim();
      if (!name) { err.textContent = t("needName"); return; }
      const { needsConfirm } = await api.signUp(name, f.elements.email.value.trim(), f.elements.password.value);
      if (needsConfirm) {
        err.textContent = t("checkEmail");
        return;
      }
    } else {
      await api.signIn(f.elements.email.value.trim(), f.elements.password.value);
    }
    f.reset();
    $("#authDialog").close();
  } catch (ex) {
    err.textContent = translateError(ex);
  }
});

function translateError(ex) {
  const m = ex?.message || String(ex);
  if (/EMAIL_NOT_APPROVED|database error saving new user|row-level security/i.test(m)) return t("errNotApproved");
  if (/invalid login/i.test(m)) return t("errInvalidLogin");
  if (/email not confirmed/i.test(m)) return t("errNotConfirmed");
  if (/already registered/i.test(m)) return t("errAlreadyRegistered");
  if (/password/i.test(m) && /6/.test(m)) return t("errPasswordShort");
  if (/rate limit/i.test(m)) return t("errRateLimit");
  return m;
}

/* ---------- Ny / endre aktivitet ---------- */
function openActivity(a = null) {
  state.editingId = a?.id || null;
  const f = $("#activityForm");
  f.reset();
  $("#activityTitle").textContent = a ? t("editActivity") : t("newActivityTitle");
  $("#activityError").textContent = "";
  f.elements.title.value = a?.title || "";
  f.elements.date.value = a?.date || toISO(state.view === "week" ? state.weekStart : new Date());
  f.elements.start_time.value = hhmm(a?.start_time);
  f.elements.end_time.value = hhmm(a?.end_time);
  f.elements.grade.value = a?.grade || "";
  f.elements.location.value = a?.location || "";
  f.elements.description.value = a?.description || "";
  $("#activityDialog").showModal();
}

$("#activityForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const err = $("#activityError");
  const row = {
    title: f.elements.title.value.trim(),
    date: f.elements.date.value,
    start_time: f.elements.start_time.value || null,
    end_time: f.elements.end_time.value || null,
    grade: f.elements.grade.value.trim() || null,
    location: f.elements.location.value.trim() || null,
    description: f.elements.description.value.trim() || null,
  };
  if (!row.title) { err.textContent = t("needTitle"); return; }
  if (!row.date) { err.textContent = t("needDate"); return; }
  if (row.start_time && row.end_time && row.end_time < row.start_time) { err.textContent = t("endBeforeStart"); return; }
  try {
    if (state.editingId) await api.update(state.editingId, row);
    else await api.add({ ...row, teacher_name: state.user.name });
    $("#activityDialog").close();
    await refresh();
  } catch (ex) {
    err.textContent = t("saveFailed") + translateError(ex);
  }
});

/* ---------- Hendelser ---------- */
$("#newBtn").onclick = () => (state.user ? openActivity() : openAuth("login"));
document.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => { state.view = b.dataset.view; render(); }));
document.querySelectorAll("[data-auth]").forEach((b) => (b.onclick = () => openAuth(b.dataset.auth)));
document.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
["#search", "#teacherFilter", "#gradeFilter", "#periodFilter"].forEach((s) => $(s).addEventListener("input", render));
$("#prevWeek").onclick = () => { state.weekStart = addDays(state.weekStart, -7); render(); };
$("#nextWeek").onclick = () => { state.weekStart = addDays(state.weekStart, 7); render(); };
$("#langSwitch").addEventListener("click", (e) => { const b = e.target.closest("[data-lang]"); if (b) setLang(b.dataset.lang); });
$("#todayBtn").onclick = () => { state.weekStart = startOfWeek(new Date()); render(); };

$("#content").addEventListener("click", async (e) => {
  const edit = e.target.closest("[data-edit]");
  const del = e.target.closest("[data-delete]");
  const show = e.target.closest("[data-show]");
  const conv = e.target.closest("[data-conv]");
  if (conv) { state.chatWith = conv.dataset.conv; state.chatPane = "pane"; render(); focusChatInput(); return; }
  if (e.target.closest("[data-chat-back]")) { state.chatPane = "list"; render(); return; }
  if (e.target.closest("[data-chat-login]")) { openAuth("login"); return; }
  const delMsg = e.target.closest("[data-del-msg]");
  if (delMsg) {
    if (confirm(t("confirmDeleteMsg"))) {
      try { await api.deleteMessage(delMsg.dataset.delMsg); await refreshChat(); } catch (ex) { setStatus(t("deleteFailed") + translateError(ex)); }
    }
    return;
  }
  const mapBtn = e.target.closest("[data-map]");
  if (mapBtn) {
    const id = mapBtn.dataset.map;
    state.openMaps.has(id) ? state.openMaps.delete(id) : state.openMaps.add(id);
    render();
    return;
  }
  if (e.target.closest("a")) return;
  if (edit) openActivity(state.activities.find((a) => a.id === edit.dataset.edit));
  if (del) {
    const a = state.activities.find((x) => x.id === del.dataset.delete);
    if (a && confirm(t("confirmDelete", { title: a.title }))) {
      try { await api.remove(a.id); await refresh(); } catch (ex) { setStatus(t("deleteFailed") + translateError(ex)); }
    }
  }
  if (show) {
    const a = state.activities.find((x) => x.id === show.dataset.show);
    if (a && state.user?.id === a.user_id) openActivity(a);
  }
});

/* ---------- Start ---------- */
(async function init() {
  $("#demoBanner").hidden = !DEMO;
  $("#googleRow").hidden = !(DEMO || cfg.GOOGLE_LOGIN);
  state.user = await enforceApproval(await api.getUser());
  setLang(pickLang());
  if (URL_AUTH_ERROR) {
    openAuth("login");
    $("#authError").textContent = translateError({ message: URL_AUTH_ERROR });
  }
  api.onAuthChange((u) => {
    // setTimeout: Supabase anbefaler å ikke gjøre nye kall direkte inne i denne hendelsen
    setTimeout(async () => {
      const newId = u?.id || null;
      if (newId === (state.user?.id || null)) { state.user = u || state.user; render(); return; }
      u = await enforceApproval(u);
      state.user = u;
      state.chatWith = "all";
      state.chatPane = "list";
      if (u && $("#authDialog").open) $("#authDialog").close();
      refreshChat();
    }, 0);
  });
  api.subscribe(() => refresh());
  api.subscribeMessages(() => refreshChat());
  refreshChat();
  setStatus(t("loading"));
  await refresh();
})();
