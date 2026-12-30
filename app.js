"use strict";

/* ==========================================================================
   Constants
   ========================================================================== */
const STORAGE_KEY = "job_tracker_v1";
const SYNC_URL_KEY = "job_tracker_sync_url";
const SYNC_TOKEN_KEY = "job_tracker_sync_token";
const PENDING_KEY = "job_tracker_pending_push";
const THEME_KEY = "job_tracker_theme";

// Optional: paste your deployed Apps Script Web App URL (ending in /exec) so every device auto-connects.
const DEFAULT_SYNC_URL = "https://script.google.com/macros/s/AKfycbzshGygnk0kjK8GPw2bZ9suKO5Nar6Eimu9Ggrp5PkPzRzdbZgGMM8krKgCaWIPKmX2pQ/exec";

const DEFAULT_STAGES = [
  "Saved",
  "Applied",
  "OA / Assignment",
  "Round 1 Selected",
  "Round 1 Rejected",
  "Round 2 Selected",
  "Round 2 Rejected",
  "Round 3 / Final",
  "HR Round",
  "Offer",
  "Rejected",
  "Ghosted"
];

const DEFAULT_PROFILE = {
  currentRole: "",
  currentCompany: "",
  currentCtc: null,
  currentLocation: "",
  expectedRoles: "",
  expectedCompanies: "",
  expectedCtc: null,
  linkedinUrl: "",
  githubUrl: "",
  email: "",
  resumeUrl: ""
};

const WORK_MODES = ["Hybrid", "Remote", "Onsite"];
const PRIORITIES = ["High", "Medium", "Low"];
const SOURCES = ["LinkedIn", "Naukri", "Instahyre", "Referral", "Company Site", "Other"];
const REFERRAL_STATUSES = ["N/A", "Requested", "Referred"];
const CLOSED_KEYWORDS = ["offer", "rejected", "ghosted", "withdrawn", "declined", "closed", "not selected"];
const NOTES_CLAMP = 280;

/* ==========================================================================
   State
   ========================================================================== */
let state = { stages: [...DEFAULT_STAGES], profile: { ...DEFAULT_PROFILE }, applications: [] };
let currentView = "tracker";
let editingId = null;
let dueOnlyFilter = false;
let profileDirty = false;
const charts = {};
const expandedIds = new Set();
const expandedNotes = new Set();
const selects = new Map();
let openSelect = null;

let pushChain = Promise.resolve();
let localVersion = 0;

const $ = (id) => document.getElementById(id);

/* ==========================================================================
   Icons
   ========================================================================== */
const ICON_PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14L21 3"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/>',
  linkedin: '<path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/>',
  github: '<path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M22 6l-10 7L2 6"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  trash: '<path d="M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
  bellOff: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M9 11l2 2 4-4"/>'
};

function icon(name, size = 16, extraClass = "") {
  return `<svg class="i ${extraClass}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ""}</svg>`;
}

/* ==========================================================================
   Utilities
   ========================================================================== */
function showToast(msg, tone = "") {
  const toast = $("toast");
  toast.textContent = msg;
  toast.dataset.tone = tone;
  toast.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.add("hidden"), 2600);
}

function formatLabel(text) {
  return String(text ?? "")
    .replace(/_/g, " ")
    .split(" ")
    .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(" ");
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace('_', " ");
}

function cssEscape(str) {
  return window.CSS && CSS.escape ? CSS.escape(str) : String(str).replace(/["\\]/g, "\\$&");
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isValidDateStr(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(str || ""))) return false;
  return !Number.isNaN(new Date(`${str}T00:00:00`).getTime());
}

/** Days from today to dateStr (negative = past). */
function dayDiff(dateStr) {
  if (!isValidDateStr(dateStr)) return null;
  const target = new Date(`${dateStr}T00:00:00`);
  const now = new Date(`${todayStr()}T00:00:00`);
  return Math.round((target - now) / 86400000);
}

function daysSince(dateStr) {
  const diff = dayDiff(dateStr);
  return diff === null ? null : Math.max(0, -diff);
}

function fmtDate(dateStr) {
  if (!isValidDateStr(dateStr)) return dateStr || "-";
  const d = new Date(`${dateStr}T00:00:00`);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function parseNum(v) {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function fmtLpa(v) {
  return v == null ? "-" : `${Number(v).toFixed(1).replace(/\.0$/, "")} LPA`;
}

/** Returns a normalized http(s) URL or "" when unsafe / invalid. */
function safeUrl(raw) {
  let v = String(raw || "").trim();
  if (!v) return "";
  if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) v = `https://${v}`;
  try {
    const u = new URL(v);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    if (!u.hostname.includes(".")) return "";
    return u.href;
  } catch {
    return "";
  }
}

function isValidEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || "").trim());
}

function statusKey(s) {
  return String(s || "").trim().toLowerCase();
}

function isClosedStatus(status) {
  const s = statusKey(status);
  return CLOSED_KEYWORDS.some((k) => s.includes(k));
}

function isSavedStatus(status) {
  return statusKey(status) === "saved";
}

function statusTone(status) {
  const s = statusKey(status);
  if (!s) return "neutral";
  if (!state.stages.includes(status)) return "warn";
  if (s === "offer" || s.includes("offer")) return "ok";
  if (s.includes("rejected") || s.includes("declined") || s.includes("not selected")) return "err";
  if (s.includes("ghosted") || s.includes("withdrawn") || s === "saved") return "muted";
  if (s.includes("selected") || s.includes("hr") || s.includes("round 3") || s.includes("final")) return "accent";
  if (s.includes("oa") || s.includes("assignment")) return "warn";
  return "neutral";
}

function isRound1Plus(status) {
  const s = statusKey(status);
  return s.includes("round 1") || s.includes("round 2") || s.includes("round 3") || s.includes("hr round") || s.includes("final") || s === "offer";
}

function isRound1SelectedPlus(status) {
  const s = statusKey(status);
  return s.includes("round 1 selected") || s.includes("round 2") || s.includes("round 3") || s.includes("hr round") || s.includes("final") || s === "offer";
}

function isActiveStatus(status) {
  return !isSavedStatus(status) && !isClosedStatus(status);
}

/** Follow-up urgency: overdue | today | soon (<3 days) | later | "" */
function urgency(dateStr, status) {
  if (!isValidDateStr(dateStr) || isClosedStatus(status) || isSavedStatus(status)) return "";
  const diff = dayDiff(dateStr);
  if (diff < 0) return "overdue";
  if (diff === 0) return "today";
  if (diff < 3) return "soon";
  return "later";
}

function isFollowUpUrgent(app) {
  return ["overdue", "today", "soon"].includes(urgency(app.followUpDate, app.status)) ||
    ["overdue", "today", "soon"].includes(urgency(app.referralFollowUp, app.status));
}

function urgencyBadge(dateStr, status) {
  const u = urgency(dateStr, status);
  if (!isValidDateStr(dateStr)) return "";
  const diff = dayDiff(dateStr);
  if (u === "overdue") return `<span class="badge tone-err">Overdue ${-diff}d</span>`;
  if (u === "today") return `<span class="badge tone-warn">Today</span>`;
  if (u === "soon") return `<span class="badge tone-accent">In ${diff}d</span>`;
  if (u === "later") return `<span class="badge tone-neutral">In ${diff}d</span>`;
  return `<span class="badge tone-muted">Closed</span>`;
}

function nextListId(apps = state.applications) {
  let max = 0;
  for (const app of apps) {
    const match = /^APP-(\d+)$/i.exec(app.id || "");
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `APP-${String(max + 1).padStart(3, "0")}`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (!ok) throw new Error("copy failed");
    }
    showToast(`Copied ${text.length > 40 ? `${text.slice(0, 40)}…` : text}`, "ok");
  } catch {
    showToast("Could not copy to clipboard", "err");
  }
}

/* ==========================================================================
   Normalization
   ========================================================================== */
function normalizeTags(tags) {
  const list = Array.isArray(tags) ? tags : String(tags || "").split(",");
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const t = String(raw || "").trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
}

function normalizeApp(raw) {
  const a = raw && typeof raw === "object" ? raw : {};
  const str = (v) => (v == null ? "" : String(v).trim());
  return {
    id: str(a.id),
    portalId: str(a.portalId),
    company: str(a.company),
    role: str(a.role),
    tags: normalizeTags(a.tags),
    location: str(a.location),
    workMode: str(a.workMode) || "Hybrid",
    source: str(a.source) || "Other",
    referralStatus: str(a.referralStatus) || "N/A",
    referrerContact: str(a.referrerContact),
    referralFollowUp: str(a.referralFollowUp),
    dateApplied: str(a.dateApplied),
    status: str(a.status) || "Applied",
    priority: PRIORITIES.includes(str(a.priority)) ? str(a.priority) : "Medium",
    expectedCtc: parseNum(a.expectedCtc),
    offeredCtc: parseNum(a.offeredCtc),
    hrContact: str(a.hrContact),
    followUpDate: str(a.followUpDate),
    jobUrl: str(a.jobUrl),
    notes: a.notes == null ? "" : String(a.notes).trim()
  };
}

function normalizeState(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const stageSeen = new Set();
  const stages = (Array.isArray(src.stages) ? src.stages : [])
    .map((s) => String(s || "").trim())
    .filter((s) => s && !stageSeen.has(s.toLowerCase()) && stageSeen.add(s.toLowerCase()));

  const p = src.profile && typeof src.profile === "object" ? src.profile : {};
  const profile = { ...DEFAULT_PROFILE };
  for (const key of Object.keys(DEFAULT_PROFILE)) {
    if (key === "currentCtc" || key === "expectedCtc") profile[key] = parseNum(p[key]);
    else profile[key] = p[key] == null ? "" : String(p[key]).trim();
  }

  const apps = (Array.isArray(src.applications) ? src.applications : []).map(normalizeApp);
  // Repair missing / duplicate IDs
  const seen = new Set();
  const needsId = [];
  for (const app of apps) {
    const key = app.id.toUpperCase();
    if (!app.id || seen.has(key)) needsId.push(app);
    else seen.add(key);
  }
  for (const app of needsId) {
    app.id = nextListId(apps);
    while (seen.has(app.id.toUpperCase())) {
      const n = Number(app.id.slice(4)) + 1;
      app.id = `APP-${String(n).padStart(3, "0")}`;
    }
    seen.add(app.id.toUpperCase());
  }

  return { stages: stages.length ? stages : [...DEFAULT_STAGES], profile, applications: apps };
}

function hasMeaningfulData(s) {
  if (!s) return false;
  if (s.applications.length) return true;
  return Object.values(s.profile || {}).some((v) => v !== null && v !== "");
}

/* ==========================================================================
   Theme
   ========================================================================== */
function applyTheme(theme) {
  const t = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", t);
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {
    /* ignore */
  }
  $("themeToggleBtn")?.setAttribute("aria-label", t === "dark" ? "Switch to light theme" : "Switch to dark theme");
  $("themeToggleBtn")?.setAttribute("title", t === "dark" ? "Light theme" : "Dark theme");
  if (currentView === "stats") renderStats();
}

function toggleTheme() {
  applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
}

/* ==========================================================================
   Custom dropdown (menu is portaled to <body> so it is never clipped)
   ========================================================================== */
function selectKey(container) {
  return container.id || `stage:${container.dataset.stageId}`;
}

function initCustomSelect(container, options, value, onChange, opts = {}) {
  if (!container) return;
  const key = selectKey(container);
  const prev = selects.get(key);
  if (prev && openSelect === prev) closeSelect(false);

  const inst = {
    key,
    container,
    options,
    value: "",
    onChange,
    isFilter: Boolean(opts.isFilter),
    decorate: opts.decorate || null,
    menu: null,
    activeIndex: -1
  };
  selects.set(key, inst);

  container.innerHTML = `
    <button type="button" class="c-select-trigger" aria-haspopup="listbox" aria-expanded="false">
      <span class="c-select-label"></span>
      ${icon("chevron", 14, "c-select-chevron")}
    </button>`;
  if (opts.ariaLabel) container.querySelector(".c-select-trigger").setAttribute("aria-label", opts.ariaLabel);

  const trigger = container.querySelector(".c-select-trigger");
  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    if (openSelect === inst) closeSelect();
    else openSelectMenu(inst);
  });
  trigger.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (openSelect !== inst) openSelectMenu(inst);
      else moveActive(inst, e.key === "ArrowDown" ? 1 : -1);
    } else if ((e.key === "Enter" || e.key === " ") && openSelect === inst && inst.activeIndex >= 0) {
      e.preventDefault();
      chooseOption(inst, inst.options[inst.activeIndex].value);
    } else if (e.key === "Tab" && openSelect === inst) {
      closeSelect(false);
    }
  });

  applySelectValue(inst, value);
}

function applySelectValue(inst, value) {
  const match = inst.options.find((o) => o.value === value) || inst.options[0] || { label: "", value: "" };
  inst.value = match.value;
  inst.container.dataset.value = match.value;
  const labelEl = inst.container.querySelector(".c-select-label");
  if (labelEl) labelEl.textContent = match.label;
  if (inst.isFilter) inst.container.classList.toggle("is-active", match.value !== "");
  if (inst.decorate) inst.decorate(inst.container, match.value);
}

function setCustomSelectValue(container, value) {
  if (!container) return;
  const inst = selects.get(selectKey(container));
  if (inst) applySelectValue(inst, value);
}

function getCustomSelectValue(container) {
  if (!container) return "";
  const inst = selects.get(selectKey(container));
  return inst ? inst.value : container.dataset.value || "";
}

function openSelectMenu(inst) {
  closeSelect(false);
  closeNotifPanel();
  const menu = document.createElement("div");
  menu.className = "c-select-menu";
  menu.setAttribute("role", "listbox");
  menu.innerHTML = inst.options
    .map(
      (o, i) => `
      <button type="button" role="option" class="c-select-option ${o.value === inst.value ? "selected" : ""}" data-index="${i}" aria-selected="${o.value === inst.value}">
        <span class="c-select-option-label">${escapeHtml(o.label)}</span>
        ${o.value === inst.value ? icon("check", 14, "c-select-check") : ""}
      </button>`
    )
    .join("");
  menu.addEventListener("click", (e) => {
    e.stopPropagation();
    const btn = e.target.closest(".c-select-option");
    if (!btn) return;
    chooseOption(inst, inst.options[Number(btn.dataset.index)].value);
  });
  menu.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus on trigger
  document.body.appendChild(menu);

  inst.menu = menu;
  inst.activeIndex = Math.max(0, inst.options.findIndex((o) => o.value === inst.value));
  openSelect = inst;
  inst.container.classList.add("open");
  inst.container.querySelector(".c-select-trigger").setAttribute("aria-expanded", "true");
  positionMenu(inst);
  highlightActive(inst);
}

function positionMenu(inst) {
  const { menu, container } = inst;
  if (!menu) return;
  const trigger = container.querySelector(".c-select-trigger");
  const rect = trigger.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > window.innerHeight || (rect.width === 0 && rect.height === 0)) {
    closeSelect(false);
    return;
  }
  const gap = 6;
  const margin = 8;
  menu.style.minWidth = `${Math.max(rect.width, 160)}px`;
  menu.style.maxHeight = "";
  const natural = Math.min(menu.scrollHeight, 320);
  const below = window.innerHeight - rect.bottom - gap - margin;
  const above = rect.top - gap - margin;
  const flip = below < natural && above > below;
  const maxH = Math.max(120, Math.min(320, flip ? above : below));
  menu.style.maxHeight = `${maxH}px`;
  const h = Math.min(natural, maxH);
  menu.style.top = `${flip ? rect.top - gap - h : rect.bottom + gap}px`;
  const width = menu.offsetWidth;
  menu.style.left = `${Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin))}px`;
  menu.classList.toggle("flip", flip);
}

function moveActive(inst, step) {
  const n = inst.options.length;
  if (!n) return;
  inst.activeIndex = (inst.activeIndex + step + n) % n;
  highlightActive(inst);
}

function highlightActive(inst) {
  if (!inst.menu) return;
  inst.menu.querySelectorAll(".c-select-option").forEach((b, i) => {
    const active = i === inst.activeIndex;
    b.classList.toggle("active", active);
    if (active) b.scrollIntoView({ block: "nearest" });
  });
}

function chooseOption(inst, value) {
  const changed = value !== inst.value;
  applySelectValue(inst, value);
  closeSelect(true);
  if (changed && inst.onChange) inst.onChange(value);
}

function closeSelect(focusTrigger = false) {
  const inst = openSelect;
  if (!inst) return;
  openSelect = null;
  inst.menu?.remove();
  inst.menu = null;
  inst.container.classList.remove("open");
  const trigger = inst.container.querySelector(".c-select-trigger");
  if (trigger) {
    trigger.setAttribute("aria-expanded", "false");
    if (focusTrigger && document.body.contains(trigger)) trigger.focus({ preventScroll: true });
  }
}

function cleanupStageSelects() {
  for (const [key, inst] of selects) {
    if (key.startsWith("stage:")) {
      if (openSelect === inst) closeSelect(false);
      selects.delete(key);
    }
  }
}

function decorateStage(container, value) {
  container.className = container.className.replace(/\btone-\S+/g, "").trim();
  container.classList.add(`tone-${statusTone(value)}`);
}

/* ==========================================================================
   Persistence & Google Sheets sync
   ========================================================================== */
function getSyncUrl() {
  const stored = localStorage.getItem(SYNC_URL_KEY);
  return (stored !== null ? stored : DEFAULT_SYNC_URL).trim();
}

function getSyncToken() {
  return (localStorage.getItem(SYNC_TOKEN_KEY) || "").trim();
}

function isValidSyncUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "script.google.com" || u.hostname === "script.googleusercontent.com");
  } catch {
    return false;
  }
}

function setSyncStatus(text, tone = "") {
  $("syncStatusText").textContent = text;
  $("syncDot").dataset.tone = tone;
}

function updateSyncBadge() {
  if (!getSyncUrl()) setSyncStatus("Local storage only", "");
  else if (localStorage.getItem(PENDING_KEY)) setSyncStatus("Unsynced changes · saved locally", "err");
  else setSyncStatus("Synced with Google Sheets", "ok");
}

function saveLocal() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    showToast("Browser storage is full; data not saved locally", "err");
  }
}

function readLocal() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) return null;
  try {
    return normalizeState(JSON.parse(saved));
  } catch {
    return null;
  }
}

async function fetchDataJson() {
  try {
    const res = await fetch("./data.json", { cache: "no-store" });
    if (!res.ok) return null;
    return normalizeState(await res.json());
  } catch {
    return null;
  }
}

async function pullRemote() {
  const u = new URL(getSyncUrl());
  const token = getSyncToken();
  if (token) u.searchParams.set("token", token);
  u.searchParams.set("_", String(Date.now()));
  const res = await fetch(u.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error("Response was not JSON. Check the URL ends in /exec and access is 'Anyone'.");
  }
  if (body.status !== "success") throw new Error(body.message || "Sheet returned an error");
  return normalizeState(body);
}

function saveState(push = true) {
  saveLocal();
  if (!push || !getSyncUrl()) {
    updateSyncBadge();
    return Promise.resolve();
  }
  localStorage.setItem(PENDING_KEY, "1");
  return queuePush();
}

function queuePush() {
  const version = ++localVersion;
  pushChain = pushChain.then(() => pushNow(version)).catch(() => {});
  return pushChain;
}

async function pushNow(version) {
  if (version !== localVersion) return; // a newer push is queued and will send the latest state
  const url = getSyncUrl();
  if (!url) return;
  setSyncStatus("Syncing to Google Sheets…", "busy");
  try {
    const payload = { ...state };
    const token = getSyncToken();
    if (token) payload.token = token;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    if (body.status !== "success") throw new Error(body.message || "Sheet returned an error");
    if (version === localVersion) localStorage.removeItem(PENDING_KEY);
    setSyncStatus("Synced with Google Sheets", "ok");
  } catch (err) {
    setSyncStatus(navigator.onLine === false ? "Offline · saved locally" : "Sync failed · saved locally", "err");
    console.warn("Sync push failed:", err);
  }
}

async function loadInitialData() {
  const local = readLocal();
  if (local) {
    state = local;
  } else {
    state = (await fetchDataJson()) || normalizeState({});
    saveLocal();
  }
  renderAll();

  if (!getSyncUrl()) {
    updateSyncBadge();
    return;
  }
  if (!isValidSyncUrl(getSyncUrl())) {
    setSyncStatus("Invalid sync URL · open Sync", "err");
    return;
  }
  if (localStorage.getItem(PENDING_KEY)) {
    await queuePush(); // never overwrite unsynced local edits with older Sheet data
    return;
  }
  setSyncStatus("Loading from Google Sheets…", "busy");
  try {
    const remote = await pullRemote();
    if (hasMeaningfulData(remote)) {
      state = remote;
      saveLocal();
      renderAll();
      setSyncStatus("Synced with Google Sheets", "ok");
    } else if (hasMeaningfulData(state)) {
      await saveState(true);
    } else {
      setSyncStatus("Synced with Google Sheets", "ok");
    }
  } catch (err) {
    setSyncStatus("Sheet unreachable · using local data", "err");
    console.warn("Sync pull failed:", err);
  }
}

/* ==========================================================================
   Filters
   ========================================================================== */
function getAllTags() {
  const counts = new Map();
  for (const app of state.applications) {
    for (const t of app.tags) counts.set(t, (counts.get(t) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
}

function getFilteredApplications() {
  const q = $("searchInput").value.trim().toLowerCase();
  const status = getCustomSelectValue($("filterStatus"));
  const location = getCustomSelectValue($("filterLocation"));
  const workMode = getCustomSelectValue($("filterWorkMode"));
  const referral = getCustomSelectValue($("filterReferral"));
  const notifIds = dueOnlyFilter ? new Set(getNotifications().map((n) => n.app.id)) : null;

  return state.applications.filter((app) => {
    if (notifIds && !notifIds.has(app.id)) return false;
    if (status && app.status !== status) return false;
    if (location && app.location !== location) return false;
    if (workMode && app.workMode !== workMode) return false;
    if (referral && app.referralStatus !== referral) return false;
    if (q) {
      const haystack = [
        app.id, app.portalId, app.company, app.role, app.location, app.workMode, app.source,
        app.status, app.priority, app.referralStatus, app.hrContact, app.referrerContact, app.notes, ...app.tags
      ].join(" ").toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

function hasActiveFilters() {
  return Boolean(
    dueOnlyFilter ||
      $("searchInput").value.trim() ||
      getCustomSelectValue($("filterStatus")) ||
      getCustomSelectValue($("filterLocation")) ||
      getCustomSelectValue($("filterWorkMode")) ||
      getCustomSelectValue($("filterReferral"))
  );
}

function clearFilters() {
  dueOnlyFilter = false;
  $("searchInput").value = "";
  ["filterStatus", "filterLocation", "filterWorkMode", "filterReferral"].forEach((id) => setCustomSelectValue($(id), ""));
}

function populateDropdowns() {
  const prevStatus = getCustomSelectValue($("filterStatus"));
  const knownStatuses = [...state.stages];
  for (const a of state.applications) if (a.status && !knownStatuses.includes(a.status)) knownStatuses.push(a.status);
  initCustomSelect(
    $("filterStatus"),
    [{ label: "All stages", value: "" }, ...knownStatuses.map((s) => ({ label: state.stages.includes(s) ? s : `${s} (not in stages)`, value: s }))],
    knownStatuses.includes(prevStatus) ? prevStatus : "",
    () => renderTracker(),
    { isFilter: true, ariaLabel: "Filter by stage" }
  );

  const locations = [...new Set(state.applications.map((a) => a.location).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const prevLoc = getCustomSelectValue($("filterLocation"));
  initCustomSelect(
    $("filterLocation"),
    [{ label: "All locations", value: "" }, ...locations.map((l) => ({ label: l, value: l }))],
    locations.includes(prevLoc) ? prevLoc : "",
    () => renderTracker(),
    { isFilter: true, ariaLabel: "Filter by location" }
  );

  initCustomSelect(
    $("filterWorkMode"),
    [{ label: "All modes", value: "" }, ...WORK_MODES.map((m) => ({ label: m, value: m }))],
    getCustomSelectValue($("filterWorkMode")),
    () => renderTracker(),
    { isFilter: true, ariaLabel: "Filter by work mode" }
  );

  initCustomSelect(
    $("filterReferral"),
    [{ label: "All referrals", value: "" }, ...REFERRAL_STATUSES.map((r) => ({ label: r, value: r }))],
    getCustomSelectValue($("filterReferral")),
    () => renderTracker(),
    { isFilter: true, ariaLabel: "Filter by referral status" }
  );
}

/* ==========================================================================
   Notifications (today + overdue follow-ups)
   ========================================================================== */
function getNotifications() {
  const items = [];
  for (const app of state.applications) {
    if (isClosedStatus(app.status) || isSavedStatus(app.status)) continue;
    for (const [field, label] of [["followUpDate", "HR follow-up"], ["referralFollowUp", "Referral follow-up"]]) {
      const diff = dayDiff(app[field]);
      if (diff !== null && diff <= 0) items.push({ app, label, date: app[field], diff });
    }
  }
  return items.sort((a, b) => a.diff - b.diff);
}

function renderNotifications() {
  const items = getNotifications();
  $("notifDot").classList.toggle("hidden", items.length === 0);
  $("notifBtn").setAttribute("aria-label", items.length ? `Notifications (${items.length})` : "Notifications");
  $("notifCount").textContent = String(items.length);
  $("notifCount").classList.toggle("is-zero", items.length === 0);
  $("notifDate").textContent = `Today · ${new Date().toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short" })}`;
  $("notifFoot").classList.toggle("hidden", items.length === 0);

  if (!items.length) {
    $("notifBody").innerHTML = `
      <div class="notif-empty">
        ${icon("bellOff", 22)}
        <p>You're all caught up</p>
        <span>No follow-ups due today.</span>
      </div>`;
    return;
  }

  const group = (title, list) =>
    list.length
      ? `<div class="notif-group-title">${title}<span>${list.length}</span></div>` +
        list
          .map(
            (n) => `
        <button type="button" class="notif-item" data-notif-id="${escapeHtml(n.app.id)}">
          <span class="notif-icon ${n.diff < 0 ? "tone-err" : "tone-warn"}">${icon(n.diff < 0 ? "alert" : "clock", 16)}</span>
          <span class="notif-text">
            <span class="notif-line"><strong>${escapeHtml(n.label)}</strong> · ${escapeHtml(n.app.company || "Unknown")}</span>
            <span class="notif-sub">${escapeHtml(n.app.role || "-")} · <span class="mono">${escapeHtml(n.app.id)}</span></span>
          </span>
          <span class="badge ${n.diff < 0 ? "tone-err" : "tone-warn"}">${n.diff < 0 ? `${-n.diff}d late` : "Today"}</span>
        </button>`
          )
          .join("")
      : "";

  $("notifBody").innerHTML =
    group("Due today", items.filter((n) => n.diff === 0)) + group("Overdue", items.filter((n) => n.diff < 0));
}

function toggleNotifPanel() {
  const panel = $("notifPanel");
  if (panel.classList.contains("hidden")) {
    closeSelect(false);
    renderNotifications();
    panel.classList.remove("hidden");
    $("notifBtn").setAttribute("aria-expanded", "true");
  } else {
    closeNotifPanel();
  }
}

function closeNotifPanel() {
  $("notifPanel")?.classList.add("hidden");
  $("notifBtn")?.setAttribute("aria-expanded", "false");
}

function focusApplication(id) {
  closeNotifPanel();
  switchView("tracker");
  if (!getFilteredApplications().some((a) => a.id === id)) clearFilters();
  expandedIds.add(id);
  renderTracker();
  const row = document.querySelector(`tr[data-row-id="${cssEscape(id)}"]`);
  if (row) {
    row.scrollIntoView({ behavior: "smooth", block: "center" });
    row.classList.add("flash");
    setTimeout(() => row.classList.remove("flash"), 1600);
  }
}

/* ==========================================================================
   Tracker profile card
   ========================================================================== */
function profileLinks(p) {
  const links = [];
  const li = safeUrl(p.linkedinUrl);
  const gh = safeUrl(p.githubUrl);
  const cv = safeUrl(p.resumeUrl);
  if (li) links.push({ icon: "linkedin", label: "LinkedIn", href: li, copy: li });
  if (gh) links.push({ icon: "github", label: "GitHub", href: gh, copy: gh });
  if (isValidEmail(p.email)) links.push({ icon: "mail", label: p.email, href: `mailto:${p.email}`, copy: p.email });
  if (cv) links.push({ icon: "file", label: "Resume", href: cv, copy: cv });
  return links;
}

function renderTrackerProfileCard() {
  const p = state.profile;
  const box = $("trackerProfileCard");
  const hasCurrent = p.currentRole || p.currentCompany || p.currentCtc != null || p.currentLocation;
  const hasExpected = p.expectedRoles || p.expectedCompanies || p.expectedCtc != null;
  const links = profileLinks(p);

  if (!hasCurrent && !hasExpected && !links.length) {
    box.innerHTML = `
      <div class="profile-card-empty">
        <div>
          <div class="card-label">Profile &amp; targets</div>
          <div class="tracker-profile-sub">Add your current role, CTC, target companies, and links to keep them pinned here.</div>
        </div>
        <button type="button" class="btn btn-secondary btn-xs" data-goto-profile>Add profile</button>
      </div>`;
    return;
  }

  const curTitle = [p.currentRole, p.currentCompany ? `at ${p.currentCompany}` : ""].filter(Boolean).join(" ") || "-";
  const curSub = [p.currentLocation, p.currentCtc != null ? `Current CTC ${fmtLpa(p.currentCtc)}` : ""].filter(Boolean).join(" · ") || "-";
  const expSub = [p.expectedCompanies, p.expectedCtc != null ? `Target ${fmtLpa(p.expectedCtc)}` : ""].filter(Boolean).join(" · ") || "-";

  box.innerHTML = `
    <div class="tracker-profile-grid">
      <div class="tracker-profile-block">
        <span class="card-label">Current role</span>
        <span class="tracker-profile-title">${escapeHtml(curTitle)}</span>
        <span class="tracker-profile-sub">${escapeHtml(curSub)}</span>
      </div>
      <div class="tracker-profile-block">
        <span class="card-label">Targets</span>
        <span class="tracker-profile-title">${escapeHtml(p.expectedRoles || "-")}</span>
        <span class="tracker-profile-sub">${escapeHtml(expSub)}</span>
      </div>
    </div>
    <div class="tracker-profile-side">
      ${
        links.length
          ? `<div class="link-chips">${links
              .map(
                (l) => `
            <span class="link-chip">
              <a href="${escapeHtml(l.href)}" ${l.href.startsWith("mailto:") ? "" : 'target="_blank" rel="noopener noreferrer"'}>${icon(l.icon, 14)}<span>${escapeHtml(l.label)}</span></a>
              <button type="button" class="chip-copy" data-copy="${escapeHtml(l.copy)}" aria-label="Copy ${escapeHtml(l.label)}" title="Copy">${icon("copy", 12)}</button>
            </span>`
              )
              .join("")}</div>`
          : ""
      }
      <button type="button" class="btn btn-secondary btn-xs" data-goto-profile>${icon("edit", 13)} Edit profile</button>
    </div>`;
}

/* ==========================================================================
   Tracker table with expandable rows
   ========================================================================== */
function nextFollowUp(app) {
  const candidates = [
    { label: "HR", date: app.followUpDate },
    { label: "Referral", date: app.referralFollowUp }
  ].filter((c) => isValidDateStr(c.date));
  if (!candidates.length) return null;
  candidates.sort((a, b) => dayDiff(a.date) - dayDiff(b.date));
  return candidates[0];
}

function rowHtml(app) {
  const expanded = expandedIds.has(app.id);
  const days = daysSince(app.dateApplied);
  const next = nextFollowUp(app);
  const closed = isClosedStatus(app.status);
  const followCell = next
    ? `<div class="cell-title cell-date">${escapeHtml(fmtDate(next.date))}</div>
       <div class="cell-sub">${escapeHtml(next.label)} ${urgencyBadge(next.date, app.status)}</div>`
    : `<span class="cell-sub">-</span>`;

  return `
    <tr class="app-row prio-${escapeHtml(app.priority.toLowerCase())} ${expanded ? "is-expanded" : ""}" data-row-id="${escapeHtml(app.id)}">
      <td class="col-id" data-label="ID"><span class="id-badge mono">${escapeHtml(app.id)}</span></td>
      <td class="col-main">
        <div class="cell-title">${escapeHtml(app.role || "-")}</div>
        <div class="cell-sub"><span class="prio-dot" title="${escapeHtml(app.priority)} priority"></span>${escapeHtml(app.company || "-")}</div>
      </td>
      <td class="col-stage" data-label="Stage"><div class="c-select c-select-sm stage-select" data-stage-id="${escapeHtml(app.id)}"></div></td>
      <td class="col-loc" data-label="Location">
        <div class="cell-title">${escapeHtml(app.location || "-")}</div>
        <div class="cell-sub">${escapeHtml(app.workMode || "-")}</div>
      </td>
      <td class="col-applied" data-label="Applied">
        <div class="cell-title cell-date">${escapeHtml(isValidDateStr(app.dateApplied) ? fmtDate(app.dateApplied) : "-")}</div>
        <div class="cell-sub">${days !== null ? `${days}d ${closed ? "· closed" : "ago"}` : ""}</div>
      </td>
      <td class="col-follow" data-label="Next follow-up">${followCell}</td>
      <td class="col-expand">
        <button type="button" class="expand-btn" data-toggle-id="${escapeHtml(app.id)}" aria-expanded="${expanded}" aria-label="${expanded ? "Collapse" : "Expand"} details for ${escapeHtml(app.id)}">
          ${icon("plus", 16, "ic-plus")}${icon("minus", 16, "ic-minus")}
        </button>
      </td>
    </tr>`;
}

function kv(label, valueHtml, copyValue = "") {
  const displayLabel = formatLabel(label);
  return `
    <div class="kv">
      <span class="kv-key">${escapeHtml(displayLabel)}</span>
      <span class="kv-val">${valueHtml}</span>
      ${copyValue ? `<button type="button" class="copy-btn" data-copy="${escapeHtml(copyValue)}" aria-label="Copy ${escapeHtml(label)}" title="Copy">${icon("copy", 12)}</button>` : ""}
    </div>`;
}

function field(label, valueHtml) {
  return `<div class="dfield"><span class="dfield-label">${escapeHtml(label)}</span><span class="dfield-val">${valueHtml}</span></div>`;
}

function detailHtml(app) {
  const jobUrl = safeUrl(app.jobUrl);
  const days = daysSince(app.dateApplied);
  const cur = state.profile.currentCtc;
  const hikeBase = app.offeredCtc ?? app.expectedCtc;
  const hike = cur && hikeBase != null ? (((hikeBase - cur) / cur) * 100).toFixed(1) : null;
  const tags = app.tags.length ? app.tags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("") : `<span class="muted">No tags</span>`;
  const refTone = app.referralStatus === "Referred" ? "ok" : app.referralStatus === "Requested" ? "warn" : "neutral";
  const notes = app.notes || "";
  const longNotes = notes.length > NOTES_CLAMP;
  const notesOpen = expandedNotes.has(app.id);

  return `
    <tr class="detail-row" data-detail-for="${escapeHtml(app.id)}">
      <td colspan="7">
        <div class="detail prio-${escapeHtml(app.priority.toLowerCase())}">
          <div class="detail-left">
            <section class="dcard">
              <div class="card-label">Role</div>
              <div class="dcard-title">${escapeHtml(app.role || "-")}</div>
              <div class="dcard-sub">${escapeHtml(app.company || "-")} · ${escapeHtml(app.location || "-")} (${escapeHtml(app.workMode || "-")})</div>
              <div class="tags-row">${tags}</div>
            </section>

            <div class="detail-pair">
              <section class="dcard">
                <div class="card-label">People &amp; referral</div>
                ${field("HR contact", app.hrContact ? `${escapeHtml(app.hrContact)} <button type="button" class="copy-btn inline" data-copy="${escapeHtml(app.hrContact)}" aria-label="Copy HR contact" title="Copy">${icon("copy", 12)}</button>` : '<span class="muted">-</span>')}
                ${field("Referral", `<span class="badge tone-${refTone}">${escapeHtml(app.referralStatus || "N/A")}</span>`)}
                ${field("Referrer", app.referrerContact ? escapeHtml(app.referrerContact) : '<span class="muted">-</span>')}
              </section>
              <section class="dcard">
                <div class="card-label">Compensation</div>
                ${field("Expected", `<span class="mono">${fmtLpa(app.expectedCtc)}</span>`)}
                ${field("Offered", `<span class="mono">${fmtLpa(app.offeredCtc)}</span>`)}
                ${field(app.offeredCtc != null ? "Hike vs current" : "Expected hike", hike !== null ? `<span class="mono ${Number(hike) >= 0 ? "text-ok" : "text-err"}">${Number(hike) >= 0 ? "+" : ""}${hike}%</span>` : '<span class="muted">Add current CTC in Profile</span>')}
              </section>
            </div>
          </div>

          <div class="detail-right">
            <section class="dcard">
              <div class="card-label">Follow-ups</div>
              ${field("HR follow-up", isValidDateStr(app.followUpDate) ? `${escapeHtml(fmtDate(app.followUpDate))} ${urgencyBadge(app.followUpDate, app.status)}` : '<span class="muted">Not set</span>')}
              ${field("Referral follow-up", isValidDateStr(app.referralFollowUp) ? `${escapeHtml(fmtDate(app.referralFollowUp))} ${urgencyBadge(app.referralFollowUp, app.status)}` : '<span class="muted">Not set</span>')}
            </section>

            <section class="dcard meta-card">
              ${kv("list_id", `<span class="mono">${escapeHtml(app.id)}</span>`, app.id)}
              ${kv("portal_id", app.portalId ? `<span class="mono">${escapeHtml(app.portalId)}</span>` : '<span class="mono muted">none</span>', app.portalId)}
              ${kv("applied", `<span class="mono">${escapeHtml(app.dateApplied || "none")}</span>`)}
              ${kv("days", `<span class="mono">${days !== null ? days : "-"}</span>`)}
              ${kv("source", `<span class="mono">${escapeHtml(app.source || "-")}</span>`)}
              ${kv("priority", `<span class="mono">${escapeHtml(app.priority)}</span>`)}
              ${kv("work_mode", `<span class="mono">${escapeHtml(app.workMode || "-")}</span>`)}
            </section>

            <div class="detail-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-edit-id="${escapeHtml(app.id)}">${icon("edit", 14)} Edit</button>
              ${jobUrl ? `<a class="btn btn-outline-accent btn-sm" href="${escapeHtml(jobUrl)}" target="_blank" rel="noopener noreferrer">Open job posting ${icon("external", 13)}</a>` : ""}
            </div>
          </div>

          <section class="dcard detail-notes">
            <div class="card-label">Notes</div>
            ${
              notes
                ? `<div class="notes-text ${longNotes && !notesOpen ? "clamped" : ""}">${escapeHtml(notes)}</div>
                   ${longNotes ? `<button type="button" class="pill-btn" data-notes-toggle="${escapeHtml(app.id)}">${notesOpen ? "Show less" : `Show full text (${notes.length} chars)`}</button>` : ""}`
                : '<div class="muted">No notes yet.</div>'
            }
          </section>
        </div>
      </td>
    </tr>`;
}

function initStageSelect(el) {
  const appId = el.dataset.stageId;
  const app = state.applications.find((a) => a.id === appId);
  if (!app) return;
  const opts = state.stages.map((s) => ({ label: s, value: s }));
  if (!state.stages.includes(app.status)) opts.unshift({ label: `${app.status} (not in stages)`, value: app.status });
  initCustomSelect(
    el,
    opts,
    app.status,
    async (newStage) => {
      app.status = newStage;
      showToast(`${app.id} moved to ${newStage}`, "ok");
      renderAll();
      await saveState(true);
    },
    { decorate: decorateStage, ariaLabel: `Stage for ${app.id}` }
  );
}

function renderTracker() {
  cleanupStageSelects();
  const list = getFilteredApplications();
  const total = state.applications.length;

  $("resultsCount").textContent = `${list.length} of ${total} application${total === 1 ? "" : "s"}`;
  $("clearFiltersBtn").classList.toggle("hidden", !hasActiveFilters());
  $("dueFilterChip").classList.toggle("hidden", !dueOnlyFilter);
  $("searchInput").classList.toggle("is-active", Boolean($("searchInput").value.trim()));

  const allExpanded = list.length > 0 && list.every((a) => expandedIds.has(a.id));
  $("expandAllBtn").textContent = allExpanded ? "Collapse all" : "Expand all";
  $("expandAllBtn").classList.toggle("hidden", list.length === 0);

  const isEmpty = list.length === 0;
  $("emptyState").classList.toggle("hidden", !isEmpty);
  $("tableWrap").classList.toggle("hidden", isEmpty);
  if (isEmpty) {
    $("tableBody").innerHTML = "";
    return;
  }

  $("tableBody").innerHTML = list.map((app) => rowHtml(app) + (expandedIds.has(app.id) ? detailHtml(app) : "")).join("");
  document.querySelectorAll("#tableBody [data-stage-id]").forEach(initStageSelect);
}

function toggleRow(id) {
  const row = document.querySelector(`tr[data-row-id="${cssEscape(id)}"]`);
  const app = state.applications.find((a) => a.id === id);
  if (!row || !app) return;
  const btn = row.querySelector(".expand-btn");
  if (expandedIds.has(id)) {
    expandedIds.delete(id);
    row.nextElementSibling?.matches(".detail-row") && row.nextElementSibling.remove();
    row.classList.remove("is-expanded");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-label", `Expand details for ${id}`);
  } else {
    expandedIds.add(id);
    row.insertAdjacentHTML("afterend", detailHtml(app));
    row.classList.add("is-expanded");
    btn.setAttribute("aria-expanded", "true");
    btn.setAttribute("aria-label", `Collapse details for ${id}`);
  }
  const list = getFilteredApplications();
  $("expandAllBtn").textContent = list.length && list.every((a) => expandedIds.has(a.id)) ? "Collapse all" : "Expand all";
}

/* ==========================================================================
   Stats
   ========================================================================== */
function renderStats() {
  const apps = state.applications;
  const totalApplied = apps.filter((a) => !isSavedStatus(a.status)).length;
  const activeCount = apps.filter((a) => isActiveStatus(a.status)).length;
  const r1PlusCount = apps.filter((a) => isRound1Plus(a.status)).length;
  const offersCount = apps.filter((a) => statusKey(a.status) === "offer").length;
  const followUpsDue = apps.filter(isFollowUpUrgent).length;
  const expCtcList = apps.map((a) => a.expectedCtc).filter((v) => v != null);
  const offCtcList = apps.map((a) => a.offeredCtc).filter((v) => v != null);
  const avgExpCtc = expCtcList.length ? (expCtcList.reduce((a, b) => a + b, 0) / expCtcList.length).toFixed(1) : "-";
  const maxOfferCtc = offCtcList.length ? Math.max(...offCtcList).toFixed(1) : "-";
  const interviewRate = totalApplied ? ((r1PlusCount / totalApplied) * 100).toFixed(1) : "0.0";

  const kpis = [
    { label: "Total applied", val: totalApplied, ref: "Excludes Saved" },
    { label: "Active pipeline", val: activeCount, ref: "Not saved or closed" },
    { label: "Interview rate", val: `${interviewRate}%`, ref: "Round 1+ / applied" },
    { label: "Offers", val: offersCount, ref: "Stage: Offer" },
    { label: "Follow-ups due", val: followUpsDue, ref: "Overdue or within 3 days" },
    { label: "Avg expected CTC", val: avgExpCtc === "-" ? "-" : `${avgExpCtc} LPA`, ref: "Expected CTC" },
    { label: "Highest offer", val: maxOfferCtc === "-" ? "-" : `${maxOfferCtc} LPA`, ref: "Offered CTC" }
  ];
  $("kpiGrid").innerHTML = kpis
    .map((k) => `<div class="kpi-card"><div class="card-label">${escapeHtml(k.label)}</div><div class="kpi-value">${escapeHtml(k.val)}</div><div class="kpi-ref">${escapeHtml(k.ref)}</div></div>`)
    .join("");

  const totalApps = apps.length || 1;
  const stageRows = state.stages.map((stage) => {
    const count = apps.filter((a) => a.status === stage).length;
    return { stage, count, share: ((count / totalApps) * 100).toFixed(1) };
  });
  const unknown = apps.filter((a) => !state.stages.includes(a.status));
  const unknownStatuses = [...new Set(unknown.map((a) => a.status))];
  for (const s of unknownStatuses) {
    const count = unknown.filter((a) => a.status === s).length;
    stageRows.push({ stage: s, count, share: ((count / totalApps) * 100).toFixed(1), unknown: true });
  }
  $("stageStatsBody").innerHTML = stageRows
    .map(
      (r) => `<tr class="stat-row-clickable" data-drill-type="status" data-drill-val="${escapeHtml(r.stage)}" tabindex="0">
        <td>${escapeHtml(r.stage)}${r.unknown ? ' <span class="badge tone-warn">not in stages</span>' : ""}</td>
        <td class="num">${r.count}</td><td class="num">${r.share}%</td></tr>`
    )
    .join("");
  renderBarChart("stageChart", stageRows.map((r) => r.stage), stageRows.map((r) => r.count), (l) => openDrilldown("status", l), true);

  const locMap = new Map();
  for (const a of apps) {
    const loc = a.location || "Unspecified";
    if (!locMap.has(loc)) locMap.set(loc, { loc, applied: 0, r1: 0, offers: 0 });
    const e = locMap.get(loc);
    e.applied += 1;
    if (isRound1Plus(a.status)) e.r1 += 1;
    if (statusKey(a.status) === "offer") e.offers += 1;
  }
  const locRows = [...locMap.values()].sort((a, b) => b.applied - a.applied);
  $("locationStatsBody").innerHTML = locRows
    .map((r) => `<tr class="stat-row-clickable" data-drill-type="location" data-drill-val="${escapeHtml(r.loc)}" tabindex="0"><td>${escapeHtml(r.loc)}</td><td class="num">${r.applied}</td><td class="num">${r.r1}</td><td class="num">${r.offers}</td></tr>`)
    .join("");
  renderBarChart("locationChart", locRows.map((r) => r.loc), locRows.map((r) => r.applied), (l) => openDrilldown("location", l), false);

  const compMap = new Map();
  for (const a of apps) {
    const comp = a.company || "Unknown";
    if (!compMap.has(comp)) compMap.set(comp, { comp, roles: 0, r1Sel: 0, offers: 0, rejected: 0 });
    const e = compMap.get(comp);
    e.roles += 1;
    if (isRound1SelectedPlus(a.status)) e.r1Sel += 1;
    if (statusKey(a.status) === "offer") e.offers += 1;
    if (statusKey(a.status).includes("rejected")) e.rejected += 1;
  }
  $("companyStatsBody").innerHTML = [...compMap.values()]
    .sort((a, b) => b.roles - a.roles)
    .map((r) => `<tr class="stat-row-clickable" data-drill-type="company" data-drill-val="${escapeHtml(r.comp)}" tabindex="0"><td>${escapeHtml(r.comp)}</td><td class="num">${r.roles}</td><td class="num">${r.r1Sel}</td><td class="num">${r.offers}</td><td class="num">${r.rejected}</td></tr>`)
    .join("");

  const tagMap = new Map();
  for (const a of apps) {
    for (const tag of a.tags) {
      const k = tag.toLowerCase();
      if (!tagMap.has(k)) tagMap.set(k, { tag, apps: 0, r1: 0, offers: 0 });
      const e = tagMap.get(k);
      e.apps += 1;
      if (isRound1Plus(a.status)) e.r1 += 1;
      if (statusKey(a.status) === "offer") e.offers += 1;
    }
  }
  const tagRows = [...tagMap.values()].sort((a, b) => b.apps - a.apps).slice(0, 12);
  $("tagStatsBody").innerHTML = tagRows
    .map((r) => `<tr class="stat-row-clickable" data-drill-type="tag" data-drill-val="${escapeHtml(r.tag)}" tabindex="0"><td>${escapeHtml(r.tag)}</td><td class="num">${r.apps}</td><td class="num">${r.r1}</td><td class="num">${r.offers}</td></tr>`)
    .join("");
  renderBarChart("tagChart", tagRows.map((r) => r.tag), tagRows.map((r) => r.apps), (l) => openDrilldown("tag", l), false);
}

function renderBarChart(canvasId, labels, values, onClickLabel, horizontal) {
  if (typeof Chart === "undefined") return;
  const ctx = $(canvasId);
  if (!ctx) return;
  if (charts[canvasId]) charts[canvasId].destroy();
  const styles = getComputedStyle(document.documentElement);
  const barColor = styles.getPropertyValue("--chart-bar").trim() || "#2563eb";
  const gridColor = styles.getPropertyValue("--chart-grid").trim() || "#eef1f6";
  const tickColor = styles.getPropertyValue("--muted").trim() || "#6b7280";

  charts[canvasId] = new Chart(ctx, {
    type: "bar",
    data: { labels, datasets: [{ label: "Applications", data: values, backgroundColor: barColor, borderRadius: 6, maxBarThickness: 26 }] },
    options: {
      indexAxis: horizontal ? "y" : "x",
      responsive: true,
      maintainAspectRatio: false,
      onClick: (_, elements) => {
        if (elements.length > 0) onClickLabel(labels[elements[0].index]);
      },
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: horizontal, color: gridColor }, ticks: { color: tickColor, precision: 0, font: { size: 11 } } },
        y: { grid: { display: !horizontal, color: gridColor }, ticks: { color: tickColor, precision: 0, font: { size: 11 } } }
      }
    }
  });
}

function createJobCard(app) {
  const jobUrl = safeUrl(app.jobUrl);
  const days = daysSince(app.dateApplied);
  const card = document.createElement("article");
  card.className = "job-card";
  card.innerHTML = `
    <div class="card-top">
      <span class="id-badge mono">${escapeHtml(app.id)}</span>
      <span class="badge tone-${statusTone(app.status)}">${escapeHtml(app.status)}</span>
    </div>
    <div>
      <h3 class="card-title">${escapeHtml(app.role)}</h3>
      <p class="card-sub">${escapeHtml(app.company)} · ${escapeHtml(app.location || "-")} (${escapeHtml(app.workMode || "-")})</p>
    </div>
    ${app.tags.length ? `<div class="tags-row">${app.tags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("")}</div>` : ""}
    <div class="card-meta">
      ${field("Applied", `${escapeHtml(app.dateApplied || "-")}${days !== null ? ` (${days}d)` : ""}`)}
      ${field("CTC", `<span class="mono">${fmtLpa(app.expectedCtc)} / ${fmtLpa(app.offeredCtc)}</span>`)}
    </div>
    <div class="card-actions">
      ${jobUrl ? `<a class="btn btn-secondary btn-xs" href="${escapeHtml(jobUrl)}" target="_blank" rel="noopener noreferrer">${icon("external", 12)} Link</a>` : ""}
      <button type="button" class="btn btn-secondary btn-xs" data-focus-id="${escapeHtml(app.id)}">View in tracker</button>
      <button type="button" class="btn btn-secondary btn-xs" data-edit-id="${escapeHtml(app.id)}">${icon("edit", 12)} Edit</button>
    </div>`;
  return card;
}

function openDrilldown(type, value) {
  const v = String(value);
  let matched = [];
  if (type === "status") matched = state.applications.filter((a) => a.status === v);
  else if (type === "location") matched = state.applications.filter((a) => (a.location || "Unspecified") === v);
  else if (type === "company") matched = state.applications.filter((a) => (a.company || "Unknown") === v);
  else if (type === "tag") matched = state.applications.filter((a) => a.tags.some((t) => t.toLowerCase() === v.toLowerCase()));

  $("drilldownTitle").textContent = `${v} (${matched.length})`;
  $("drilldownSubtitle").textContent = `Filtered by ${type}`;
  const container = $("drilldownCards");
  container.innerHTML = "";
  if (!matched.length) container.innerHTML = `<p class="muted-note">No applications currently match this category.</p>`;
  else matched.forEach((app) => container.appendChild(createJobCard(app)));
  $("drilldownSection").classList.remove("hidden");
  $("drilldownSection").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ==========================================================================
   Profile
   ========================================================================== */
const PROFILE_FIELDS = {
  currentRole: "profCurrentRole",
  currentCompany: "profCurrentCompany",
  currentCtc: "profCurrentCtc",
  currentLocation: "profCurrentLocation",
  expectedRoles: "profExpectedRoles",
  expectedCompanies: "profExpectedCompanies",
  expectedCtc: "profExpectedCtc",
  linkedinUrl: "profLinkedin",
  githubUrl: "profGithub",
  email: "profEmail",
  resumeUrl: "profResume"
};

function renderProfile(force = false) {
  if (profileDirty && !force) return; // never wipe unsaved edits
  const p = state.profile;
  for (const [key, id] of Object.entries(PROFILE_FIELDS)) $(id).value = p[key] ?? "";
  clearFieldErrors($("profileForm"));
  profileDirty = false;
  $("profileSavedNote").textContent = "";
  $("profileDiscardBtn").classList.add("hidden");
}

function setFieldError(id, msg) {
  const el = document.querySelector(`[data-error-for="${id}"]`);
  if (el) el.textContent = msg;
  $(id)?.classList.toggle("is-invalid", Boolean(msg));
  $(id)?.setAttribute("aria-invalid", msg ? "true" : "false");
}

function clearFieldErrors(root) {
  root.querySelectorAll(".field-error").forEach((el) => (el.textContent = ""));
  root.querySelectorAll(".is-invalid").forEach((el) => {
    el.classList.remove("is-invalid");
    el.setAttribute("aria-invalid", "false");
  });
}

function hostMatches(url, domain) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === domain || h.endsWith(`.${domain}`);
  } catch {
    return false;
  }
}

async function handleProfileSubmit(e) {
  e.preventDefault();
  const form = $("profileForm");
  clearFieldErrors(form);
  let firstError = null;
  const fail = (id, msg) => {
    setFieldError(id, msg);
    firstError = firstError || id;
  };

  const num = (id) => {
    const raw = $(id).value.trim();
    if (!raw) return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) {
      fail(id, "Enter a positive number");
      return null;
    }
    return n;
  };
  const link = (id, domain, label) => {
    const raw = $(id).value.trim();
    if (!raw) return "";
    const url = safeUrl(raw);
    if (!url) {
      fail(id, `Enter a valid ${label} URL`);
      return "";
    }
    if (domain && !hostMatches(url, domain)) {
      fail(id, `Should be a ${domain} link`);
      return "";
    }
    return url;
  };

  const email = $("profEmail").value.trim();
  if (email && !isValidEmail(email)) fail("profEmail", "Enter a valid email address");

  const next = {
    currentRole: $("profCurrentRole").value.trim(),
    currentCompany: $("profCurrentCompany").value.trim(),
    currentCtc: num("profCurrentCtc"),
    currentLocation: $("profCurrentLocation").value.trim(),
    expectedRoles: $("profExpectedRoles").value.trim(),
    expectedCompanies: $("profExpectedCompanies").value.trim(),
    expectedCtc: num("profExpectedCtc"),
    linkedinUrl: link("profLinkedin", "linkedin.com", "LinkedIn"),
    githubUrl: link("profGithub", "github.com", "GitHub"),
    email,
    resumeUrl: link("profResume", "", "resume")
  };

  if (firstError) {
    $(firstError).focus();
    showToast("Please fix the highlighted fields", "err");
    return;
  }

  state.profile = next;
  profileDirty = false;
  renderProfile(true);
  $("profileSavedNote").textContent = "Saved";
  renderTrackerProfileCard();
  if (expandedIds.size) renderTracker(); // hike % depends on current CTC
  showToast("Profile saved", "ok");
  await saveState(true);
}

/* ==========================================================================
   Add / edit application modal
   ========================================================================== */
let lastFocused = null;

function openModal(id) {
  lastFocused = document.activeElement;
  closeSelect(false);
  closeNotifPanel();
  $(id).classList.remove("hidden");
  document.body.classList.add("modal-open");
  const focusable = $(id).querySelector("input:not([readonly]):not([type=hidden]), textarea, button");
  setTimeout(() => focusable?.focus(), 30);
}

function closeModal(id) {
  if (!$(id) || $(id).classList.contains("hidden")) return;
  closeSelect(false);
  $(id).classList.add("hidden");
  if (id === "appModal") editingId = null;
  if (!document.querySelector(".modal-backdrop:not(.hidden)")) document.body.classList.remove("modal-open");
  if (lastFocused && document.body.contains(lastFocused)) lastFocused.focus({ preventScroll: true });
}

function renderTagSuggestions() {
  const current = new Set(
    $("fieldTags").value.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean)
  );
  const existing = getAllTags().filter((t) => !current.has(t.toLowerCase())).slice(0, 12);
  $("tagSuggestions").innerHTML = existing
    .map((t) => `<button type="button" class="tag-suggest-btn" data-add-tag="${escapeHtml(t)}">${icon("plus", 11)} ${escapeHtml(t)}</button>`)
    .join("");
}

function openAppModal(id = null) {
  const app = id ? state.applications.find((a) => a.id === id) : null;
  if (id && !app) {
    showToast("Application not found", "err");
    return;
  }
  editingId = app ? app.id : null;
  clearFieldErrors($("appForm"));

  $("appModalTitle").textContent = app ? `Edit ${app.id}` : "Add Application";
  $("deleteAppBtn").classList.toggle("hidden", !app);
  $("fieldId").value = app ? app.id : nextListId();
  $("fieldPortalId").value = app?.portalId || "";
  $("fieldCompany").value = app?.company || "";
  $("fieldRole").value = app?.role || "";
  $("fieldTags").value = app ? app.tags.join(", ") : "";
  $("fieldLocation").value = app?.location || "";
  $("fieldDateApplied").value = app ? app.dateApplied : todayStr();
  $("fieldReferrerContact").value = app?.referrerContact || "";
  $("fieldReferralFollowUp").value = app?.referralFollowUp || "";
  $("fieldHrContact").value = app?.hrContact || "";
  $("fieldFollowUp").value = app?.followUpDate || "";
  $("fieldExpectedCtc").value = app?.expectedCtc ?? "";
  $("fieldOfferedCtc").value = app?.offeredCtc ?? "";
  $("fieldJobUrl").value = app?.jobUrl || "";
  $("fieldNotes").value = app?.notes || "";
  renderTagSuggestions();

  const withCurrent = (list, value) => (value && !list.includes(value) ? [value, ...list] : list);
  const toOpts = (list) => list.map((v) => ({ label: v, value: v }));

  initCustomSelect($("fieldWorkMode"), toOpts(withCurrent(WORK_MODES, app?.workMode)), app?.workMode || "Hybrid");
  const stageList = withCurrent(state.stages, app?.status);
  const defaultStage = state.stages.includes("Applied") ? "Applied" : state.stages[0];
  initCustomSelect($("fieldStatus"), toOpts(stageList), app ? app.status : defaultStage);
  initCustomSelect($("fieldPriority"), toOpts(PRIORITIES), app?.priority || "Medium");
  initCustomSelect($("fieldSource"), toOpts(withCurrent(SOURCES, app?.source)), app?.source || "LinkedIn");
  initCustomSelect($("fieldReferralStatus"), toOpts(withCurrent(REFERRAL_STATUSES, app?.referralStatus)), app?.referralStatus || "N/A");

  openModal("appModal");
}

async function handleAppSubmit(e) {
  e.preventDefault();
  const form = $("appForm");
  clearFieldErrors(form);
  let firstError = null;
  const fail = (id, msg) => {
    setFieldError(id, msg);
    firstError = firstError || id;
  };

  const company = $("fieldCompany").value.trim();
  const role = $("fieldRole").value.trim();
  if (!company) fail("fieldCompany", "Company is required");
  if (!role) fail("fieldRole", "Role is required");

  const num = (id) => {
    const raw = $(id).value.trim();
    if (!raw) return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) {
      fail(id, "Enter a positive number");
      return null;
    }
    return n;
  };
  const expectedCtc = num("fieldExpectedCtc");
  const offeredCtc = num("fieldOfferedCtc");

  const rawUrl = $("fieldJobUrl").value.trim();
  const jobUrl = rawUrl ? safeUrl(rawUrl) : "";
  if (rawUrl && !jobUrl) fail("fieldJobUrl", "Enter a valid http(s) link");

  if (firstError) {
    $(firstError).focus();
    return;
  }

  let id = $("fieldId").value.trim();
  if (!editingId && state.applications.some((a) => a.id.toUpperCase() === id.toUpperCase())) id = nextListId();

  const record = normalizeApp({
    id,
    portalId: $("fieldPortalId").value,
    company,
    role,
    tags: $("fieldTags").value,
    location: $("fieldLocation").value,
    workMode: getCustomSelectValue($("fieldWorkMode")),
    source: getCustomSelectValue($("fieldSource")),
    referralStatus: getCustomSelectValue($("fieldReferralStatus")),
    referrerContact: $("fieldReferrerContact").value,
    referralFollowUp: $("fieldReferralFollowUp").value,
    dateApplied: $("fieldDateApplied").value,
    status: getCustomSelectValue($("fieldStatus")),
    priority: getCustomSelectValue($("fieldPriority")),
    expectedCtc,
    offeredCtc,
    hrContact: $("fieldHrContact").value,
    followUpDate: $("fieldFollowUp").value,
    jobUrl,
    notes: $("fieldNotes").value
  });

  if (editingId) {
    const idx = state.applications.findIndex((a) => a.id === editingId);
    if (idx !== -1) state.applications[idx] = record;
    showToast(`Updated ${record.id}`, "ok");
  } else {
    state.applications.unshift(record);
    showToast(`Added ${record.id}`, "ok");
  }

  closeModal("appModal");
  renderAll();
  await saveState(true);
}

async function handleDeleteApp() {
  if (!editingId) return;
  const app = state.applications.find((a) => a.id === editingId);
  if (!app) return;
  if (!window.confirm(`Delete ${app.id} (${app.company} · ${app.role})? This cannot be undone.`)) return;
  state.applications = state.applications.filter((a) => a.id !== app.id);
  expandedIds.delete(app.id);
  expandedNotes.delete(app.id);
  closeModal("appModal");
  renderAll();
  showToast(`Deleted ${app.id}`, "ok");
  await saveState(true);
}

/* ==========================================================================
   Stages
   ========================================================================== */
function renderStagesModal() {
  const counts = new Map();
  for (const a of state.applications) counts.set(a.status, (counts.get(a.status) || 0) + 1);
  $("stagesList").innerHTML = state.stages
    .map(
      (s, i) => `
      <li class="stage-item">
        <span class="stage-name"><span class="stage-dot tone-${statusTone(s)}"></span>${escapeHtml(s)}<span class="stage-count">${counts.get(s) || 0}</span></span>
        <div class="stage-item-actions">
          <button type="button" class="icon-btn sm" data-stage-up="${i}" ${i === 0 ? "disabled" : ""} aria-label="Move ${escapeHtml(s)} up">${icon("up", 14)}</button>
          <button type="button" class="icon-btn sm" data-stage-down="${i}" ${i === state.stages.length - 1 ? "disabled" : ""} aria-label="Move ${escapeHtml(s)} down">${icon("down", 14)}</button>
          <button type="button" class="icon-btn sm danger" data-stage-del="${i}" ${state.stages.length <= 1 ? "disabled" : ""} aria-label="Remove ${escapeHtml(s)}">${icon("trash", 14)}</button>
        </div>
      </li>`
    )
    .join("");
}

async function handleStageListClick(e) {
  const up = e.target.closest("[data-stage-up]");
  const down = e.target.closest("[data-stage-down]");
  const del = e.target.closest("[data-stage-del]");
  if (up) {
    const i = Number(up.dataset.stageUp);
    if (i <= 0) return;
    [state.stages[i - 1], state.stages[i]] = [state.stages[i], state.stages[i - 1]];
  } else if (down) {
    const i = Number(down.dataset.stageDown);
    if (i >= state.stages.length - 1) return;
    [state.stages[i + 1], state.stages[i]] = [state.stages[i], state.stages[i + 1]];
  } else if (del) {
    const i = Number(del.dataset.stageDel);
    if (state.stages.length <= 1) return;
    const stage = state.stages[i];
    const fallback = i > 0 ? state.stages[i - 1] : state.stages[i + 1];
    const affected = state.applications.filter((a) => a.status === stage);
    const msg = affected.length
      ? `Remove "${stage}"? ${affected.length} application${affected.length > 1 ? "s" : ""} will move to "${fallback}".`
      : `Remove "${stage}"?`;
    if (!window.confirm(msg)) return;
    affected.forEach((a) => (a.status = fallback));
    state.stages.splice(i, 1);
    showToast(`Removed stage: ${stage}`, "ok");
  } else {
    return;
  }
  renderStagesModal();
  renderAll();
  await saveState(true);
}

async function handleAddStage(e) {
  e.preventDefault();
  const val = $("newStageInput").value.trim();
  if (!val) return;
  if (state.stages.some((s) => s.toLowerCase() === val.toLowerCase())) {
    showToast(`"${val}" already exists`, "err");
    return;
  }
  state.stages.push(val);
  $("newStageInput").value = "";
  renderStagesModal();
  renderAll();
  showToast(`Added stage: ${val}`, "ok");
  await saveState(true);
}

/* ==========================================================================
   Views & render
   ========================================================================== */
function switchView(view) {
  if (!$(`view-${view}`)) return;
  currentView = view;
  document.querySelectorAll(".view").forEach((el) => el.classList.remove("active"));
  $(`view-${view}`).classList.add("active");
  document.querySelectorAll("[data-view]").forEach((btn) => btn.classList.toggle("active", btn.dataset.view === view));
  closeSelect(false);
  if (view === "stats") renderStats();
  if (view === "profile") renderProfile();
}

function renderAll() {
  populateDropdowns();
  renderNotifications();
  renderTrackerProfileCard();
  renderTracker();
  renderProfile();
  if (currentView === "stats") renderStats();
}

/* ==========================================================================
   Import / export
   ========================================================================== */
function exportJsonFile() {
  downloadBlob(new Blob([JSON.stringify(state, null, 2)], { type: "application/json" }), "data.json");
  showToast("Exported data.json", "ok");
}

function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // prevent spreadsheet formula injection
  return `"${s.replace(/"/g, '""')}"`;
}

function exportCsvFile() {
  const headers = [
    "List ID", "Portal ID", "Company", "Role Name", "Tags", "Location", "Work Mode", "Source",
    "Referral Status", "Referrer Contact", "Referral Follow-Up", "Date Applied", "Status", "Priority",
    "Expected CTC", "Offered CTC", "HR Contact", "Follow-Up Date", "Job URL", "Notes"
  ];
  const rows = state.applications.map((a) =>
    [
      a.id, a.portalId, a.company, a.role, a.tags.join("; "), a.location, a.workMode, a.source,
      a.referralStatus, a.referrerContact, a.referralFollowUp, a.dateApplied, a.status, a.priority,
      a.expectedCtc ?? "", a.offeredCtc ?? "", a.hrContact, a.followUpDate, a.jobUrl, a.notes
    ].map(csvCell).join(",")
  );
  const csv = "\uFEFF" + [headers.map(csvCell).join(","), ...rows].join("\r\n");
  downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8;" }), "job_applications.csv");
  showToast("Exported job_applications.csv", "ok");
}

function handleImport(e) {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => showToast("Could not read file", "err");
  reader.onload = async () => {
    let parsed;
    try {
      parsed = JSON.parse(String(reader.result));
    } catch {
      showToast("Invalid JSON file", "err");
      return;
    }
    if (!parsed || !Array.isArray(parsed.applications)) {
      showToast("JSON must contain an \"applications\" array", "err");
      return;
    }
    const next = normalizeState(parsed);
    const extra = getSyncUrl() ? " The connected Google Sheet will be overwritten too." : "";
    if (!window.confirm(`Replace current data (${state.applications.length} applications) with ${next.applications.length} imported applications?${extra}`)) return;
    state = next;
    expandedIds.clear();
    profileDirty = false;
    renderAll();
    closeModal("dataModal");
    showToast("Imported JSON", "ok");
    await saveState(true);
  };
  reader.readAsText(file);
}

/* ==========================================================================
   Sync modal actions
   ========================================================================== */
async function handleConnect() {
  const url = $("syncUrlInput").value.trim();
  const token = $("syncTokenInput").value.trim();
  if (!url) {
    showToast("Paste the Apps Script /exec URL first", "err");
    return;
  }
  if (!isValidSyncUrl(url)) {
    showToast(/docs\.google\.com\/spreadsheets/.test(url) ? "That is the Sheet URL. Use the Apps Script Web App /exec URL." : "URL must be an https://script.google.com/... Web App URL", "err");
    return;
  }
  localStorage.setItem(SYNC_URL_KEY, url);
  if (token) localStorage.setItem(SYNC_TOKEN_KEY, token);
  else localStorage.removeItem(SYNC_TOKEN_KEY);

  setSyncStatus("Connecting…", "busy");
  let remote;
  try {
    remote = await pullRemote();
  } catch (err) {
    setSyncStatus("Connection failed", "err");
    showToast(`Could not connect: ${err.message}`, "err");
    return;
  }

  const remoteHas = hasMeaningfulData(remote);
  const localHas = hasMeaningfulData(state);
  if (remoteHas && localHas && JSON.stringify(remote) !== JSON.stringify(state)) {
    const useSheet = window.confirm(
      `Both have data.\n\nGoogle Sheet: ${remote.applications.length} applications\nThis browser: ${state.applications.length} applications\n\nOK = load the Sheet data here (replaces this browser's copy)\nCancel = keep this browser's data and overwrite the Sheet`
    );
    if (useSheet) {
      state = remote;
      saveLocal();
      localStorage.removeItem(PENDING_KEY);
      renderAll();
      setSyncStatus("Synced with Google Sheets", "ok");
    } else {
      await saveState(true);
    }
  } else if (remoteHas) {
    state = remote;
    saveLocal();
    localStorage.removeItem(PENDING_KEY);
    renderAll();
    setSyncStatus("Synced with Google Sheets", "ok");
  } else {
    await saveState(true);
  }
  closeModal("dataModal");
  showToast("Google Sheets connected", "ok");
}

async function handlePull() {
  if (!getSyncUrl()) {
    showToast("Connect a sync URL first", "err");
    return;
  }
  if (!window.confirm("Replace this browser's data with the Google Sheet data?")) return;
  setSyncStatus("Loading from Google Sheets…", "busy");
  try {
    state = await pullRemote();
    saveLocal();
    localStorage.removeItem(PENDING_KEY);
    profileDirty = false;
    renderAll();
    setSyncStatus("Synced with Google Sheets", "ok");
    showToast("Pulled latest data from Sheet", "ok");
  } catch (err) {
    setSyncStatus("Pull failed", "err");
    showToast(`Pull failed: ${err.message}`, "err");
  }
}

async function handlePush() {
  if (!getSyncUrl()) {
    showToast("Connect a sync URL first", "err");
    return;
  }
  if (!window.confirm("Overwrite the Google Sheet with this browser's data?")) return;
  await saveState(true);
  showToast(localStorage.getItem(PENDING_KEY) ? "Push failed; data kept locally" : "Pushed to Google Sheets", localStorage.getItem(PENDING_KEY) ? "err" : "ok");
}

function handleDisconnect() {
  localStorage.setItem(SYNC_URL_KEY, ""); // explicit empty overrides DEFAULT_SYNC_URL
  localStorage.removeItem(SYNC_TOKEN_KEY);
  localStorage.removeItem(PENDING_KEY);
  $("syncUrlInput").value = "";
  $("syncTokenInput").value = "";
  updateSyncBadge();
  showToast("Disconnected Google Sheets sync", "ok");
}

async function handleReset() {
  const extra = getSyncUrl() ? "\n\nSync is connected, so the Google Sheet will be overwritten too." : "";
  if (!window.confirm(`Replace all current data with the bundled data.json?${extra}`)) return;
  const seeded = await fetchDataJson();
  if (!seeded) {
    showToast("Could not load data.json", "err");
    return;
  }
  state = seeded;
  expandedIds.clear();
  profileDirty = false;
  renderAll();
  closeModal("dataModal");
  showToast("Reloaded from data.json", "ok");
  await saveState(true);
}

/* ==========================================================================
   Wiring
   ========================================================================== */
document.addEventListener("DOMContentLoaded", () => {
  applyTheme(document.documentElement.getAttribute("data-theme") || "light");
  $("themeToggleBtn").addEventListener("click", toggleTheme);

  // Notifications
  $("notifBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    toggleNotifPanel();
  });
  $("notifPanel").addEventListener("click", (e) => {
    e.stopPropagation();
    const item = e.target.closest("[data-notif-id]");
    if (item) focusApplication(item.dataset.notifId);
  });
  $("notifShowAllBtn").addEventListener("click", () => {
    closeNotifPanel();
    switchView("tracker");
    dueOnlyFilter = true;
    renderTracker();
  });
  $("dueFilterChip").addEventListener("click", () => {
    dueOnlyFilter = false;
    renderTracker();
  });

  // Global dismissal
  document.addEventListener("click", (e) => {
    if (openSelect && !e.target.closest(".c-select-menu")) closeSelect(false);
    if (!e.target.closest(".notif-wrap")) closeNotifPanel();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (openSelect) {
      closeSelect(true);
      return;
    }
    if (!$("notifPanel").classList.contains("hidden")) {
      closeNotifPanel();
      $("notifBtn").focus();
      return;
    }
    const open = [...document.querySelectorAll(".modal-backdrop:not(.hidden)")].pop();
    if (open) closeModal(open.id);
  });
  window.addEventListener("resize", () => openSelect && positionMenu(openSelect));
  window.addEventListener(
    "scroll",
    (e) => {
      if (!openSelect || (openSelect.menu && openSelect.menu.contains(e.target))) return;
      positionMenu(openSelect);
    },
    true
  );

  // Navigation
  document.querySelectorAll("[data-view]").forEach((btn) => btn.addEventListener("click", () => switchView(btn.dataset.view)));

  // Filters
  let searchTimer;
  $("searchInput").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderTracker, 120);
  });
  $("clearFiltersBtn").addEventListener("click", () => {
    clearFilters();
    renderTracker();
  });
  $("expandAllBtn").addEventListener("click", () => {
    const list = getFilteredApplications();
    const allExpanded = list.every((a) => expandedIds.has(a.id));
    list.forEach((a) => (allExpanded ? expandedIds.delete(a.id) : expandedIds.add(a.id)));
    renderTracker();
  });

  // Table interactions
  $("tableBody").addEventListener("click", (e) => {
    const toggle = e.target.closest("[data-toggle-id]");
    if (toggle) {
      toggleRow(toggle.dataset.toggleId);
      return;
    }
    const notesBtn = e.target.closest("[data-notes-toggle]");
    if (notesBtn) {
      const id = notesBtn.dataset.notesToggle;
      expandedNotes.has(id) ? expandedNotes.delete(id) : expandedNotes.add(id);
      const detail = notesBtn.closest(".detail-row");
      const app = state.applications.find((a) => a.id === id);
      if (detail && app) detail.outerHTML = detailHtml(app);
      return;
    }
    // Clicking empty space on a collapsed row also toggles it
    const row = e.target.closest("tr.app-row");
    if (row && !e.target.closest("button, a, input, .c-select")) toggleRow(row.dataset.rowId);
  });

  // Profile
  $("profileForm").addEventListener("submit", handleProfileSubmit);
  $("profileForm").addEventListener("input", () => {
    profileDirty = true;
    $("profileSavedNote").textContent = "Unsaved changes";
    $("profileDiscardBtn").classList.remove("hidden");
  });
  $("profileDiscardBtn").addEventListener("click", () => {
    profileDirty = false;
    renderProfile(true);
  });
  window.addEventListener("beforeunload", (e) => {
    if (profileDirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  // App modal
  $("openAddBtn").addEventListener("click", () => openAppModal());
  $("mobileAddBtn").addEventListener("click", () => openAppModal());
  $("appForm").addEventListener("submit", handleAppSubmit);
  $("deleteAppBtn").addEventListener("click", handleDeleteApp);
  $("fieldTags").addEventListener("input", renderTagSuggestions);
  $("tagSuggestions").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-add-tag]");
    if (!btn) return;
    const current = $("fieldTags").value.split(",").map((t) => t.trim()).filter(Boolean);
    if (!current.some((t) => t.toLowerCase() === btn.dataset.addTag.toLowerCase())) {
      current.push(btn.dataset.addTag);
      $("fieldTags").value = current.join(", ");
    }
    renderTagSuggestions();
  });

  // Modal close buttons + backdrop
  document.querySelectorAll("[data-close-modal]").forEach((btn) => btn.addEventListener("click", () => closeModal(btn.dataset.closeModal)));
  document.querySelectorAll(".modal-backdrop").forEach((bd) => {
    let downOnBackdrop = false;
    bd.addEventListener("mousedown", (e) => (downOnBackdrop = e.target === bd));
    bd.addEventListener("click", (e) => {
      if (e.target === bd && downOnBackdrop) closeModal(bd.id);
    });
  });

  // Delegated actions
  document.addEventListener("click", (e) => {
    const copyBtn = e.target.closest("[data-copy]");
    if (copyBtn) {
      e.preventDefault();
      copyText(copyBtn.dataset.copy);
      return;
    }
    const editBtn = e.target.closest("[data-edit-id]");
    if (editBtn) {
      openAppModal(editBtn.dataset.editId);
      return;
    }
    const focusBtn = e.target.closest("[data-focus-id]");
    if (focusBtn) {
      focusApplication(focusBtn.dataset.focusId);
      return;
    }
    if (e.target.closest("[data-goto-profile]")) {
      switchView("profile");
      return;
    }
    const drillRow = e.target.closest("[data-drill-type]");
    if (drillRow) openDrilldown(drillRow.dataset.drillType, drillRow.dataset.drillVal);
  });
  document.addEventListener("keydown", (e) => {
    const drillRow = e.target.closest?.("[data-drill-type]");
    if (drillRow && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openDrilldown(drillRow.dataset.drillType, drillRow.dataset.drillVal);
    }
  });
  $("closeDrilldownBtn").addEventListener("click", () => $("drilldownSection").classList.add("hidden"));

  // Stages
  const openStages = () => {
    renderStagesModal();
    openModal("stagesModal");
  };
  $("openStagesBtn").addEventListener("click", openStages);
  $("openStagesFromSyncBtn").addEventListener("click", () => {
    closeModal("dataModal");
    openStages();
  });
  $("stageAddForm").addEventListener("submit", handleAddStage);
  $("stagesList").addEventListener("click", handleStageListClick);

  // Sync / data
  const openData = () => {
    $("syncUrlInput").value = getSyncUrl();
    $("syncTokenInput").value = getSyncToken();
    openModal("dataModal");
  };
  $("openDataBtn").addEventListener("click", openData);
  $("mobileDataBtn").addEventListener("click", openData);
  $("saveSyncUrlBtn").addEventListener("click", handleConnect);
  $("pullSyncBtn").addEventListener("click", handlePull);
  $("pushSyncBtn").addEventListener("click", handlePush);
  $("clearSyncUrlBtn").addEventListener("click", handleDisconnect);
  $("exportJsonBtn").addEventListener("click", exportJsonFile);
  $("exportCsvBtn").addEventListener("click", exportCsvFile);
  $("importJsonInput").addEventListener("change", handleImport);
  $("resetSampleBtn").addEventListener("click", handleReset);

  window.addEventListener("online", () => {
    if (getSyncUrl() && localStorage.getItem(PENDING_KEY)) queuePush();
  });

  // Refresh "today" based UI when the date rolls over or the tab becomes visible again
  let lastDay = todayStr();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && todayStr() !== lastDay) {
      lastDay = todayStr();
      renderAll();
    }
  });

  loadInitialData();
});
