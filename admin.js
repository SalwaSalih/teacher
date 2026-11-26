"use strict";
/*
  Admin-side: administratorer legger til og fjerner godkjente e-poster.
  Sikkerheten ligger i databasen (bare is_admin() kan lese/endre approved_emails).
  Denne siden viser bare skjemaet; prøver en vanlig lærer, nekter databasen.
*/
const cfg = window.APP_CONFIG || {};
const DEMO =
  !cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes("DIN-") ||
  !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY.includes("DIN-");
const $ = (sel) => document.querySelector(sel);
const SITE_URL = new URL("./", location.href).href;

const state = { lang: "en", user: null, isAdmin: false, rows: [] };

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
  return LANGS.includes(saved) ? saved : "en";
}
function setLang(lang) {
  state.lang = LANGS.includes(lang) ? lang : "en";
  try { localStorage.setItem("aktivitetsplan-lang", state.lang); } catch { /* ignorer */ }
  const d = window.I18N[state.lang];
  document.documentElement.lang = d._lang;
  document.documentElement.dir = d._dir;
  document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
  $("#schoolName").textContent = cfg.SCHOOL_NAME || t("appName");
  document.title = `${t("adminTitle")} · ${cfg.SCHOOL_NAME || t("appName")}`;
  $("#langSwitch").innerHTML = LANGS.map((l) =>
    `<button type="button" data-lang="${l}" aria-selected="${l === state.lang}" lang="${window.I18N[l]._lang}">${esc(window.I18N[l]._name)}</button>`).join("");
  render();
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const dict = window.I18N[state.lang];
  if (dict._months) return `${d.getDate()} ${dict._months[d.getMonth()]} ${d.getFullYear()}`;
  return new Intl.DateTimeFormat(dict._locale, { day: "numeric", month: "short", year: "numeric" }).format(d);
}

/* ---------- Backend ---------- */
function supabaseApi() {
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  const check = ({ data, error }) => { if (error) throw error; return data; };
  return {
    async getUser() {
      const { data } = await sb.auth.getSession();
      const u = data.session?.user;
      return u ? { email: u.email, name: u.user_metadata?.full_name || u.user_metadata?.name || u.email } : null;
    },
    async signOut() { await sb.auth.signOut(); },
    async isAdmin() { const { data, error } = await sb.rpc("is_admin"); return !error && !!data; },
    async list() { return check(await sb.rpc("admin_teachers")); },
    async add(email, note) { check(await sb.from("approved_emails").insert({ email, note: note || null })); },
    async remove(email) { check(await sb.from("approved_emails").delete().eq("email", email)); },
    async setAdmin(email, value) { check(await sb.from("approved_emails").update({ is_admin: value }).eq("email", email)); },
  };
}

function demoApi() {
  const KEY = "aktivitetsplan-demo-admin";
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
  const save = (rows) => { try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch { /* ignorer */ } };
  const now = Date.now();
  let rows = load() || [
    { email: "demo@gmail.com", note: "Administrator", is_admin: true, created_at: new Date(now - 864e6).toISOString(), registered: true, full_name: "Google Demo", last_sign_in_at: new Date(now).toISOString() },
    { email: "sara.ahmed@example.com", note: "Sara", is_admin: false, created_at: new Date(now - 432e6).toISOString(), registered: true, full_name: "Sara Ahmed", last_sign_in_at: new Date(now - 864e5).toISOString() },
    { email: "new.teacher@example.com", note: "", is_admin: false, created_at: new Date(now - 864e5).toISOString(), registered: false, full_name: null, last_sign_in_at: null },
  ];
  return {
    async getUser() { return { email: "demo@gmail.com", name: "Google Demo" }; },
    async signOut() { location.href = "./"; },
    async isAdmin() { return true; },
    async list() { return structuredClone(rows); },
    async add(email, note) {
      if (rows.some((r) => r.email === email)) throw new Error("duplicate key");
      rows.push({ email, note, is_admin: false, created_at: new Date().toISOString(), registered: false, full_name: null, last_sign_in_at: null });
      save(rows);
    },
    async remove(email) { rows = rows.filter((r) => r.email !== email); save(rows); },
    async setAdmin(email, value) { rows.find((r) => r.email === email).is_admin = value; save(rows); },
  };
}

const api = DEMO ? demoApi() : supabaseApi();

function errText(ex) {
  const m = ex?.message || String(ex);
  if (/duplicate key|already exists/i.test(m)) return t("alreadyApproved");
  if (/NOT_ADMIN|row-level security|permission denied/i.test(m)) return t("notAdmin");
  return t("adminFailed") + m;
}

/* ---------- Visning ---------- */
function render() {
  const u = state.user;
  $("#userArea").innerHTML = u
    ? `<span class="who"><bdi>${esc(u.name)}</bdi></span><button class="btn small" id="logoutBtn" type="button">${icon("logout")}<span>${esc(t("logout"))}</span></button>`
    : "";
  if (u) $("#logoutBtn").onclick = async () => { await api.signOut(); location.href = "./"; };

  const gate = !u ? `${esc(t("needLoginAdmin"))}<br><a class="btn primary gate-btn" href="./">${icon("login")}<span>${esc(t("login"))}</span></a>`
    : !state.isAdmin ? esc(t("notAdmin")) : "";
  $("#gate").innerHTML = gate;
  $("#gate").hidden = !gate;
  $("#adminArea").hidden = !!gate;
  if (gate) return;

  $("#count").textContent = t("teacherCount", { n: state.rows.length });
  const me = u.email.toLowerCase();
  $("#list").innerHTML = state.rows.map((r) => {
    const self = r.email === me;
    const name = r.full_name || r.note || "";
    return `<li class="admin-row">
      <div class="who-col">
        <div class="admin-name">${name ? `<bdi>${esc(name)}</bdi>` : ""}${r.is_admin ? ` <span class="badge">${esc(t("adminBadge"))}</span>` : ""}${self ? ` <span class="muted">(${esc(t("you"))})</span>` : ""}</div>
        <div class="admin-email" dir="ltr">${esc(r.email)}</div>
        <div class="admin-meta"><span class="dot ${r.registered ? "ok" : ""}"></span>${esc(r.registered ? t("statusRegistered") : t("statusPending"))} · <bdi>${esc(fmtDate(r.created_at))}</bdi></div>
      </div>
      ${self ? "" : `<div class="admin-actions">
        <button type="button" class="btn small" data-admin="${esc(r.email)}" data-value="${!r.is_admin}">${icon("shield")}<span>${esc(r.is_admin ? t("removeAdmin") : t("makeAdmin"))}</span></button>
        <button type="button" class="btn small danger" data-remove="${esc(r.email)}">${icon("trash")}<span>${esc(t("remove"))}</span></button>
      </div>`}
    </li>`;
  }).join("");
}

async function reload() {
  try {
    state.rows = await api.list();
    $("#listError").textContent = "";
  } catch (ex) {
    $("#listError").textContent = errText(ex);
  }
  render();
}

/* ---------- Hendelser ---------- */
$("#langSwitch").addEventListener("click", (e) => { const b = e.target.closest("[data-lang]"); if (b) setLang(b.dataset.lang); });

$("#addForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const email = f.elements.email.value.trim().toLowerCase();
  const note = f.elements.note.value.trim();
  $("#addMsg").textContent = "";
  $("#addError").textContent = "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $("#addError").textContent = t("invalidEmail"); return; }
  if (state.rows.some((r) => r.email === email)) { $("#addError").textContent = t("alreadyApproved"); return; }
  try {
    await api.add(email, note);
    f.reset();
    $("#addMsg").textContent = t("added", { email });
    await reload();
  } catch (ex) {
    $("#addError").textContent = errText(ex);
  }
});

$("#copyLink").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(SITE_URL); $("#addMsg").textContent = `${t("copied")} ${SITE_URL}`; }
  catch { $("#addMsg").textContent = SITE_URL; }
});

$("#list").addEventListener("click", async (e) => {
  const rm = e.target.closest("[data-remove]");
  const ad = e.target.closest("[data-admin]");
  try {
    if (rm && confirm(t("confirmRemove", { email: rm.dataset.remove }))) {
      await api.remove(rm.dataset.remove);
      await reload();
    }
    if (ad) {
      const value = ad.dataset.value === "true";
      if (value && !confirm(t("confirmMakeAdmin", { email: ad.dataset.admin }))) return;
      await api.setAdmin(ad.dataset.admin, value);
      await reload();
    }
  } catch (ex) {
    $("#listError").textContent = errText(ex);
  }
});

/* ---------- Start ---------- */
(async function init() {
  $("#demoBanner").hidden = !DEMO;
  state.user = await api.getUser();
  state.isAdmin = state.user ? await api.isAdmin() : false;
  setLang(pickLang());
  if (state.isAdmin) await reload();
})();
