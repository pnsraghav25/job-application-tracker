"use strict";

/* ==========================================================================
   Constants
   ========================================================================== */
const STORAGE_KEY = "job_tracker_v1";
const SYNC_URL_KEY = "job_tracker_sync_url";
const SYNC_TOKEN_KEY = "job_tracker_sync_token";
const PENDING_KEY = "job_tracker_pending_push";
const THEME_KEY = "job_tracker_theme";
const MODE_KEY = "job_tracker_mode";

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

const DEFAULT_SETTINGS = { ghostDays: 14, weeklyGoal: 10, presets: [] };

/** Built-in quick views. `test` runs on top of the normal filters. */
const BUILTIN_PRESETS = [
  { id: "hot", name: "Active high-priority", test: (a) => isActiveStatus(a.status) && a.priority === "High" },
  { id: "refpending", name: "Referrals pending", test: (a) => a.referralStatus === "Requested" },
  {
    id: "interviews",
    name: "Interviews next 7 days",
    test: (a) => {
      const d = dayDiff(interviewDate(a));
      return d !== null && d >= 0 && d <= 7 && !isClosedStatus(a.status);
    }
  },
  { id: "nudge", name: "Needs a nudge", test: (a) => isGhostCandidate(a) }
];

const WORK_MODES = ["Hybrid", "Remote", "Onsite"];
const PRIORITIES = ["High", "Medium", "Low"];
const SOURCES = ["LinkedIn", "Naukri", "Instahyre", "Referral", "Company Site", "Other"];
const REFERRAL_STATUSES = ["N/A", "Requested", "Referred"];
const CLOSED_KEYWORDS = ["offer", "rejected", "ghosted", "withdrawn", "declined", "closed", "not selected"];
const NOTES_CLAMP = 280;

/* ==========================================================================
   State
   ========================================================================== */
let state = { stages: [...DEFAULT_STAGES], profile: { ...DEFAULT_PROFILE }, settings: { ...DEFAULT_SETTINGS, presets: [] }, applications: [] };
let currentView = "tracker";
let editingId = null;
let dueOnlyFilter = false;
let profileDirty = false;
const charts = {};
const expandedIds = new Set();
const expandedNotes = new Set();
const selects = new Map();
let openSelect = null;
const selectedIds = new Set();
let activePreset = null;
let trackerMode = (() => {
  try {
    return localStorage.getItem(MODE_KEY) === "board" ? "board" : "table";
  } catch {
    return "table";
  }
})();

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
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  ghost: '<path d="M9 10h.01M15 10h.01"/><path d="M12 2a8 8 0 0 0-8 8v12l3-3 2.5 2.5L12 19l2.5 2.5L17 19l3 3V10a8 8 0 0 0-8-8z"/>',
  send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  arrowRight: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  scale: '<path d="M12 3v18M7 21h10M5 7h14"/><path d="M5 7l-3 7a3 3 0 0 0 6 0L5 7zM19 7l-3 7a3 3 0 0 0 6 0l-3-7z"/>',
  bellOff: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M9 11l2 2 4-4"/>'
};

function icon(name, size = 16, extraClass = "") {
  return `<svg class="i ${extraClass}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ""}</svg>`;
}

/* ==========================================================================
   Utilities
   ========================================================================== */
function showToast(msg, tone = "", action = null) {
  const toast = $("toast");
  toast.innerHTML = `<span class="toast-msg"></span>${action ? `<button type="button" class="toast-action" data-toast-action>${icon("undo", 14)}<span></span></button>` : ""}`;
  toast.querySelector(".toast-msg").textContent = msg;
  if (action) toast.querySelector(".toast-action span").textContent = action.label;
  showToast._action = action ? action.onClick : null;
  toast.dataset.tone = tone;
  toast.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toast.classList.add("hidden");
    showToast._action = null;
  }, action ? 7000 : 2600);
}

/** Escaping only. Never change case or characters here: it is also used for IDs, URLs, and data attributes. */
function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Display-only label formatting: "work_mode" -> "Work Mode". Use only for labels, never for IDs, URLs, or data attributes. */
function formatLabel(text) {
  return String(text ?? "")
    .replace(/_/g, " ")
    .split(" ")
    .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(" ");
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

function normalizeHistory(raw, status, dateApplied) {
  let list = raw;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) list = [];
  const out = list
    .filter((h) => h && typeof h === "object")
    .map((h) => {
      const d = String(h.date || "").slice(0, 10);
      return { stage: String(h.stage || "").trim(), date: isValidDateStr(d) ? d : "" };
    })
    .filter((h) => h.stage);
  if (!out.length) {
    const d = isValidDateStr(dateApplied) ? dateApplied : "";
    const k = statusKey(status);
    if (status && k !== "saved" && k !== "applied") {
      out.push({ stage: "Applied", date: d });
      out.push({ stage: status, date: "" });
    } else {
      out.push({ stage: status || "Applied", date: d });
    }
  } else if (status && out[out.length - 1].stage !== status) {
    out.push({ stage: status, date: "" });
  }
  return out.slice(-50);
}

function normalizeInterviewAt(v) {
  const s = String(v || "").trim().replace(" ", "T").slice(0, 16);
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) && !Number.isNaN(new Date(s).getTime()) ? s : "";
}

function normalizeApp(raw) {
  const a = raw && typeof raw === "object" ? raw : {};
  const str = (v) => (v == null ? "" : String(v).trim());
  const status = str(a.status) || "Applied";
  const dateApplied = str(a.dateApplied);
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
    dateApplied,
    status,
    priority: PRIORITIES.includes(str(a.priority)) ? str(a.priority) : "Medium",
    expectedCtc: parseNum(a.expectedCtc),
    offeredCtc: parseNum(a.offeredCtc),
    hrContact: str(a.hrContact),
    hrEmail: str(a.hrEmail),
    hrLinkedin: str(a.hrLinkedin),
    hrPhone: str(a.hrPhone),
    followUpDate: str(a.followUpDate),
    interviewAt: normalizeInterviewAt(a.interviewAt),
    jobUrl: str(a.jobUrl),
    jdText: a.jdText == null ? "" : String(a.jdText).trim(),
    notes: a.notes == null ? "" : String(a.notes).trim(),
    history: normalizeHistory(a.history, status, dateApplied)
  };
}

function normalizeSettings(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const int = (v, def, min, max) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n >= min && n <= max ? n : def;
  };
  let presets = s.presets;
  if (typeof presets === "string") {
    try {
      presets = JSON.parse(presets);
    } catch {
      presets = [];
    }
  }
  const keys = ["q", "status", "location", "workMode", "referral"];
  presets = (Array.isArray(presets) ? presets : [])
    .filter((p) => p && typeof p === "object" && String(p.name || "").trim())
    .map((p, i) => {
      const f = {};
      for (const k of keys) f[k] = String((p.f && p.f[k]) || "");
      return { id: String(p.id || `p${Date.now()}${i}`), name: String(p.name).trim().slice(0, 40), f };
    })
    .slice(0, 12);
  return {
    ghostDays: int(s.ghostDays, DEFAULT_SETTINGS.ghostDays, 3, 90),
    weeklyGoal: int(s.weeklyGoal, DEFAULT_SETTINGS.weeklyGoal, 1, 200),
    presets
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

  return {
    stages: stages.length ? stages : [...DEFAULT_STAGES],
    profile,
    settings: normalizeSettings(src.settings),
    applications: apps
  };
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
  if (currentView === "agent" && typeof renderAgent === "function") renderAgent();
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
  const next = normalizeState(body);
  // Older Apps Script versions do not return settings: keep this browser's preferences.
  if (!body.settings && state.settings) next.settings = normalizeSettings(state.settings);
  return next;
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

function currentFilterValues() {
  return {
    q: $("searchInput").value.trim(),
    status: getCustomSelectValue($("filterStatus")),
    location: getCustomSelectValue($("filterLocation")),
    workMode: getCustomSelectValue($("filterWorkMode")),
    referral: getCustomSelectValue($("filterReferral"))
  };
}

function getFilteredApplications() {
  const f = currentFilterValues();
  const q = f.q.toLowerCase();
  const notifIds = dueOnlyFilter ? new Set(getNotifications().map((n) => n.app.id)) : null;
  const preset = activePreset ? BUILTIN_PRESETS.find((p) => p.id === activePreset) : null;

  return state.applications.filter((app) => {
    if (notifIds && !notifIds.has(app.id)) return false;
    if (preset && !preset.test(app)) return false;
    if (f.status && app.status !== f.status) return false;
    if (f.location && app.location !== f.location) return false;
    if (f.workMode && app.workMode !== f.workMode) return false;
    if (f.referral && app.referralStatus !== f.referral) return false;
    if (q) {
      const haystack = [
        app.id, app.portalId, app.company, app.role, app.location, app.workMode, app.source,
        app.status, app.priority, app.referralStatus, app.hrContact, app.hrEmail, app.hrPhone,
        app.referrerContact, app.notes, app.jdText, ...app.tags
      ].join(" ").toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

function hasUiFilters() {
  return Object.values(currentFilterValues()).some(Boolean);
}

function hasActiveFilters() {
  return Boolean(dueOnlyFilter || activePreset || hasUiFilters());
}

function clearFilters() {
  dueOnlyFilter = false;
  activePreset = null;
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
function lastActivityDate(app) {
  const dates = app.history.map((h) => h.date).filter(isValidDateStr);
  if (isValidDateStr(app.dateApplied)) dates.push(app.dateApplied);
  return dates.sort().pop() || "";
}

function interviewDate(app) {
  return app.interviewAt ? app.interviewAt.slice(0, 10) : "";
}

function hasUpcomingTouchpoint(app) {
  return [app.followUpDate, app.referralFollowUp, interviewDate(app)].some((d) => {
    const diff = dayDiff(d);
    return diff !== null && diff >= 0;
  });
}

function isGhostCandidate(app) {
  if (!isActiveStatus(app.status) || hasUpcomingTouchpoint(app)) return false;
  const last = lastActivityDate(app);
  const idle = daysSince(last);
  return idle !== null && idle >= state.settings.ghostDays;
}

function getNotifications() {
  const items = [];
  for (const app of state.applications) {
    if (isClosedStatus(app.status) || isSavedStatus(app.status)) continue;
    let hasFollow = false;
    for (const [field, label] of [["followUpDate", "HR follow-up"], ["referralFollowUp", "Referral follow-up"]]) {
      const diff = dayDiff(app[field]);
      if (diff !== null && diff <= 0) {
        items.push({ kind: "follow", app, label, date: app[field], diff });
        hasFollow = true;
      }
    }
    const iDiff = dayDiff(interviewDate(app));
    if (iDiff === 0 || iDiff === 1) items.push({ kind: "interview", app, label: "Interview", date: interviewDate(app), diff: iDiff });
    if (!hasFollow && isGhostCandidate(app)) {
      items.push({ kind: "ghost", app, label: "No response", date: lastActivityDate(app), diff: -daysSince(lastActivityDate(app)) });
    }
  }
  return items.sort((a, b) => a.diff - b.diff);
}

function fmtTime(interviewAt) {
  if (!interviewAt) return "";
  const d = new Date(interviewAt);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

function fmtDateTime(interviewAt) {
  if (!interviewAt) return "-";
  return `${fmtDate(interviewAt.slice(0, 10))}, ${fmtTime(interviewAt)}`;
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
        <span>No interviews, follow-ups, or nudges today.</span>
      </div>`;
    return;
  }

  const itemHtml = (n) => {
    const id = escapeHtml(n.app.id);
    let tone = "warn";
    let ic = "clock";
    let badge = "Today";
    let actions = "";
    if (n.kind === "follow") {
      tone = n.diff < 0 ? "err" : "warn";
      ic = n.diff < 0 ? "alert" : "clock";
      badge = n.diff < 0 ? `${-n.diff}d late` : "Today";
    } else if (n.kind === "interview") {
      tone = "accent";
      ic = "calendar";
      badge = `${n.diff === 0 ? "Today" : "Tomorrow"} ${fmtTime(n.app.interviewAt)}`;
      actions = `<button type="button" class="pill-btn" data-ics-id="${id}">${icon("calendar", 12)} Add to calendar</button>`;
    } else {
      tone = "muted";
      ic = "ghost";
      badge = `${-n.diff}d idle`;
      actions = `
        <button type="button" class="pill-btn" data-nudge-follow="${id}">${icon("send", 12)} Follow up</button>
        <button type="button" class="pill-btn" data-nudge-ghost="${id}">Mark Ghosted</button>`;
    }
    return `
      <div class="notif-item">
        <button type="button" class="notif-main" data-notif-id="${id}">
          <span class="notif-icon tone-${tone}">${icon(ic, 16)}</span>
          <span class="notif-text">
            <span class="notif-line"><strong>${escapeHtml(n.label)}</strong> · ${escapeHtml(n.app.company || "Unknown")}</span>
            <span class="notif-sub">${escapeHtml(n.app.role || "-")} · <span class="mono">${id}</span></span>
          </span>
          <span class="badge tone-${tone}">${escapeHtml(badge)}</span>
        </button>
        ${actions ? `<div class="notif-actions">${actions}</div>` : ""}
      </div>`;
  };
  const group = (title, list) =>
    list.length ? `<div class="notif-group-title">${title}<span>${list.length}</span></div>${list.map(itemHtml).join("")}` : "";

  $("notifBody").innerHTML =
    group("Interviews", items.filter((n) => n.kind === "interview")) +
    group("Due today", items.filter((n) => n.kind === "follow" && n.diff === 0)) +
    group("Overdue", items.filter((n) => n.kind === "follow" && n.diff < 0)) +
    group(`Needs a nudge (${state.settings.ghostDays}d+ silent)`, items.filter((n) => n.kind === "ghost"));
}

function togglePopover(btnId, panelId, onOpen) {
  const panel = $(panelId);
  const wasHidden = panel.classList.contains("hidden");
  closePopovers();
  if (!wasHidden) return;
  closeSelect(false);
  if (onOpen) onOpen();
  panel.classList.remove("hidden");
  $(btnId).setAttribute("aria-expanded", "true");
}

function toggleNotifPanel() {
  togglePopover("notifBtn", "notifPanel", renderNotifications);
}

function closePopovers() {
  [["notifBtn", "notifPanel"], ["linksBtn", "linksPanel"]].forEach(([b, p]) => {
    $(p)?.classList.add("hidden");
    $(b)?.setAttribute("aria-expanded", "false");
  });
}

function anyPopoverOpen() {
  return ["notifPanel", "linksPanel"].some((p) => $(p) && !$(p).classList.contains("hidden"));
}

function closeNotifPanel() {
  closePopovers();
}

function focusApplication(id) {
  closePopovers();
  switchView("tracker");
  if (trackerMode !== "table") setTrackerMode("table", false);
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
    { label: "Interview", date: interviewDate(app) },
    { label: "HR", date: app.followUpDate },
    { label: "Referral", date: app.referralFollowUp }
  ].filter((c) => isValidDateStr(c.date));
  if (!candidates.length) return null;
  const upcoming = candidates.filter((c) => dayDiff(c.date) >= 0);
  const pool = upcoming.length ? upcoming : candidates;
  pool.sort((a, b) => Math.abs(dayDiff(a.date)) - Math.abs(dayDiff(b.date)));
  return pool[0];
}

function rowHtml(app) {
  const expanded = expandedIds.has(app.id);
  const days = daysSince(app.dateApplied);
  const next = nextFollowUp(app);
  const closed = isClosedStatus(app.status);
  const id = escapeHtml(app.id);
  const followCell = next
    ? `<div class="cell-title cell-date">${escapeHtml(fmtDate(next.date))}</div>
       <div class="cell-sub">${escapeHtml(next.label)} ${urgencyBadge(next.date, app.status)}</div>`
    : `<span class="cell-sub">-</span>`;

  return `
    <tr class="app-row prio-${escapeHtml(app.priority.toLowerCase())} ${expanded ? "is-expanded" : ""} ${selectedIds.has(app.id) ? "is-selected" : ""}" data-row-id="${id}">
      <td class="col-check"><input type="checkbox" class="row-check" data-select-id="${id}" ${selectedIds.has(app.id) ? "checked" : ""} aria-label="Select ${id}" /></td>
      <td class="col-id" data-label="ID"><span class="id-badge mono">${id}</span></td>
      <td class="col-main">
        <div class="cell-title">${escapeHtml(app.role || "-")}</div>
        <div class="cell-sub"><span class="prio-dot" title="${escapeHtml(app.priority)} priority"></span>${escapeHtml(app.company || "-")}</div>
      </td>
      <td class="col-stage" data-label="Stage"><div class="c-select c-select-sm stage-select" data-stage-id="${id}"></div></td>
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
        <button type="button" class="expand-btn" data-toggle-id="${id}" aria-expanded="${expanded}" aria-label="${expanded ? "Collapse" : "Expand"} details for ${id}">
          ${icon("plus", 16, "ic-plus")}${icon("minus", 16, "ic-minus")}
        </button>
      </td>
    </tr>`;
}

/** Key/value pair for the details card. The label is formatted for display ("list_id" -> "List Id"). */
function kv(label, valueHtml, copyValue = "") {
  const displayLabel = formatLabel(label);
  return `
    <div class="kv">
      <span class="kv-key">${escapeHtml(displayLabel)}</span>
      <span class="kv-val">${valueHtml}</span>
      ${copyValue ? `<button type="button" class="copy-btn" data-copy="${escapeHtml(copyValue)}" aria-label="Copy ${escapeHtml(displayLabel)}" title="Copy">${icon("copy", 12)}</button>` : ""}
    </div>`;
}

function field(label, valueHtml) {
  return `<div class="dfield"><span class="dfield-label">${escapeHtml(label)}</span><span class="dfield-val">${valueHtml}</span></div>`;
}

function followUpEmail(app) {
  const p = state.profile;
  const lines = [
    `Hi ${app.hrContact || "there"},`,
    "",
    `I hope you are doing well. I applied for the ${app.role || "open"} position at ${app.company || "your company"}${isValidDateStr(app.dateApplied) ? ` on ${fmtDate(app.dateApplied)}` : ""}${app.portalId ? ` (application ID: ${app.portalId})` : ""} and wanted to follow up on its status.`,
    "",
    "I remain very interested in the role and would be glad to share anything else you need from me."
  ];
  const links = [];
  if (safeUrl(p.linkedinUrl)) links.push(`LinkedIn: ${safeUrl(p.linkedinUrl)}`);
  if (safeUrl(p.githubUrl)) links.push(`GitHub: ${safeUrl(p.githubUrl)}`);
  if (safeUrl(p.resumeUrl)) links.push(`Resume: ${safeUrl(p.resumeUrl)}`);
  if (links.length) lines.push("", ...links);
  lines.push("", "Thank you for your time.", "", "Best regards,");
  const subject = `Follow-up: ${app.role || "Application"} at ${app.company || ""}`.trim();
  return { subject, body: lines.join("\n") };
}

function followUpMailto(app) {
  if (!isValidEmail(app.hrEmail)) return "";
  const { subject, body } = followUpEmail(app);
  return `mailto:${encodeURIComponent(app.hrEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function timelineHtml(app) {
  const h = app.history;
  return `<ol class="timeline">${h
    .map((x, i) => {
      const nextDate = h[i + 1]?.date;
      let span = "";
      if (x.date && nextDate) {
        const d = Math.max(0, dayDiff(nextDate) - dayDiff(x.date));
        span = ` · ${d}d`;
      } else if (x.date && i === h.length - 1) {
        span = ` · ${daysSince(x.date)}d in stage`;
      }
      return `
        <li class="tl-item ${i === h.length - 1 ? "is-current" : ""}">
          <span class="tl-dot tone-${statusTone(x.stage)}"></span>
          <div class="tl-body">
            <span class="tl-stage">${escapeHtml(x.stage)}</span>
            <span class="tl-date">${x.date ? escapeHtml(fmtDate(x.date)) : "Date unknown"}${span}</span>
          </div>
        </li>`;
    })
    .join("")}</ol>`;
}

function detailHtml(app) {
  const id = escapeHtml(app.id);
  const jobUrl = safeUrl(app.jobUrl);
  const hrLi = safeUrl(app.hrLinkedin);
  const days = daysSince(app.dateApplied);
  const cur = state.profile.currentCtc;
  const target = state.profile.expectedCtc;
  const hikeBase = app.offeredCtc ?? app.expectedCtc;
  const hike = cur && hikeBase != null ? (((hikeBase - cur) / cur) * 100).toFixed(1) : null;
  const tags = app.tags.length ? app.tags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("") : `<span class="muted">No tags</span>`;
  const refTone = app.referralStatus === "Referred" ? "ok" : app.referralStatus === "Requested" ? "warn" : "neutral";
  const notes = app.notes || "";
  const longNotes = notes.length > NOTES_CLAMP;
  const notesOpen = expandedNotes.has(app.id);
  const muted = (t = "-") => `<span class="muted">${t}</span>`;
  const copyBtn = (v, label) => `<button type="button" class="copy-btn inline" data-copy="${escapeHtml(v)}" aria-label="Copy ${escapeHtml(label)}" title="Copy">${icon("copy", 12)}</button>`;
  const mailto = followUpMailto(app);
  const email = followUpEmail(app);
  const iDiff = dayDiff(interviewDate(app));
  const interviewBadge =
    iDiff === null ? "" : iDiff < 0 ? `<span class="badge tone-muted">Done</span>` : iDiff === 0 ? `<span class="badge tone-warn">Today</span>` : `<span class="badge tone-accent">In ${iDiff}d</span>`;

  return `
    <tr class="detail-row" data-detail-for="${id}">
      <td colspan="8">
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
                <div class="card-label">Recruiter &amp; referral</div>
                ${field("Recruiter", app.hrContact ? `${escapeHtml(app.hrContact)} ${copyBtn(app.hrContact, "recruiter name")}` : muted())}
                ${field("Email", isValidEmail(app.hrEmail) ? `<a href="mailto:${escapeHtml(app.hrEmail)}">${escapeHtml(app.hrEmail)}</a> ${copyBtn(app.hrEmail, "recruiter email")}` : muted())}
                ${field("LinkedIn", hrLi ? `<a href="${escapeHtml(hrLi)}" target="_blank" rel="noopener noreferrer">Profile ${icon("external", 11)}</a>` : muted())}
                ${field("Phone", app.hrPhone ? `<a href="tel:${escapeHtml(app.hrPhone.replace(/[^\d+]/g, ""))}">${escapeHtml(app.hrPhone)}</a> ${copyBtn(app.hrPhone, "phone")}` : muted())}
                ${field("Referral", `<span class="badge tone-${refTone}">${escapeHtml(app.referralStatus || "N/A")}</span>`)}
                ${field("Referrer", app.referrerContact ? escapeHtml(app.referrerContact) : muted())}
              </section>
              <section class="dcard">
                <div class="card-label">Compensation</div>
                ${field("Expected", `<span class="mono">${fmtLpa(app.expectedCtc)}</span>`)}
                ${field("Offered", `<span class="mono">${fmtLpa(app.offeredCtc)}</span>`)}
                ${field(app.offeredCtc != null ? "Hike vs current" : "Expected hike", hike !== null ? `<span class="mono ${Number(hike) >= 0 ? "text-ok" : "text-err"}">${Number(hike) >= 0 ? "+" : ""}${hike}%</span>` : muted("Add current CTC in Profile"))}
                ${target != null && hikeBase != null ? field("vs target", `<span class="mono ${hikeBase >= target ? "text-ok" : "text-err"}">${hikeBase >= target ? "+" : ""}${(hikeBase - target).toFixed(1)} LPA</span>`) : ""}
              </section>
            </div>

            <section class="dcard">
              <div class="card-label">Stage history</div>
              ${timelineHtml(app)}
            </section>
          </div>

          <div class="detail-right">
            <section class="dcard">
              <div class="card-label">Schedule</div>
              ${field("Interview", app.interviewAt ? `${escapeHtml(fmtDateTime(app.interviewAt))} ${isClosedStatus(app.status) ? "" : interviewBadge}` : muted("Not scheduled"))}
              ${field("HR follow-up", isValidDateStr(app.followUpDate) ? `${escapeHtml(fmtDate(app.followUpDate))} ${urgencyBadge(app.followUpDate, app.status)}` : muted("Not set"))}
              ${field("Referral follow-up", isValidDateStr(app.referralFollowUp) ? `${escapeHtml(fmtDate(app.referralFollowUp))} ${urgencyBadge(app.referralFollowUp, app.status)}` : muted("Not set"))}
            </section>

            <section class="dcard meta-card">
              ${kv("list_id", `<span class="mono">${id}</span>`, app.id)}
              ${kv("portal_id", app.portalId ? `<span class="mono">${escapeHtml(app.portalId)}</span>` : '<span class="mono muted">none</span>', app.portalId)}
              ${kv("applied", `<span class="mono">${escapeHtml(app.dateApplied || "none")}</span>`)}
              ${kv("days", `<span class="mono">${days !== null ? days : "-"}</span>`)}
              ${kv("source", `<span class="mono">${escapeHtml(app.source || "-")}</span>`)}
              ${kv("priority", `<span class="mono">${escapeHtml(app.priority)}</span>`)}
              ${kv("work_mode", `<span class="mono">${escapeHtml(app.workMode || "-")}</span>`)}
            </section>

            <div class="detail-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-edit-id="${id}">${icon("edit", 14)} Edit</button>
              ${jobUrl ? `<a class="btn btn-outline-accent btn-sm" href="${escapeHtml(jobUrl)}" target="_blank" rel="noopener noreferrer">Job posting ${icon("external", 13)}</a>` : ""}
              ${mailto ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(mailto)}">${icon("send", 14)} Email follow-up</a>` : ""}
              <button type="button" class="btn btn-secondary btn-sm" data-copy="${escapeHtml(email.body)}">${icon("copy", 14)} Copy follow-up text</button>
              ${app.interviewAt ? `<button type="button" class="btn btn-secondary btn-sm" data-ics-id="${id}">${icon("calendar", 14)} Add to calendar</button>` : ""}
            </div>
          </div>

          ${
            app.jdText
              ? `<details class="dcard detail-jd">
                   <summary><span class="card-label">Job description snapshot</span><span class="jd-meta">${app.jdText.length.toLocaleString("en-IN")} chars</span>${icon("chevron", 14, "jd-chevron")}</summary>
                   <div class="jd-text">${escapeHtml(app.jdText)}</div>
                 </details>`
              : ""
          }

          <section class="dcard detail-notes">
            <div class="card-label">Notes</div>
            ${
              notes
                ? `<div class="notes-text ${longNotes && !notesOpen ? "clamped" : ""}">${escapeHtml(notes)}</div>
                   ${longNotes ? `<button type="button" class="pill-btn" data-notes-toggle="${id}">${notesOpen ? "Show less" : `Show full text (${notes.length} chars)`}</button>` : ""}`
                : '<div class="muted">No notes yet.</div>'
            }
          </section>
        </div>
      </td>
    </tr>`;
}

function setAppStage(app, stage) {
  if (!app || app.status === stage) return false;
  app.status = stage;
  app.history.push({ stage, date: todayStr() });
  if (app.history.length > 50) app.history = app.history.slice(-50);
  return true;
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
      setAppStage(app, newStage);
      showToast(`${app.id} moved to ${newStage}`, "ok");
      renderAll();
      await saveState(true);
    },
    { decorate: decorateStage, ariaLabel: `Stage for ${app.id}` }
  );
}

function setTrackerMode(mode, render = true) {
  trackerMode = mode === "board" ? "board" : "table";
  try {
    localStorage.setItem(MODE_KEY, trackerMode);
  } catch {
    /* ignore */
  }
  if (render) renderTracker();
}

function renderTracker() {
  cleanupStageSelects();
  const list = getFilteredApplications();
  const total = state.applications.length;
  const board = trackerMode === "board";

  $("resultsCount").textContent = `${list.length} of ${total} application${total === 1 ? "" : "s"}`;
  $("clearFiltersBtn").classList.toggle("hidden", !hasActiveFilters());
  $("dueFilterChip").classList.toggle("hidden", !dueOnlyFilter);
  $("searchInput").classList.toggle("is-active", Boolean($("searchInput").value.trim()));
  $("modeTableBtn").classList.toggle("active", !board);
  $("modeBoardBtn").classList.toggle("active", board);
  $("modeTableBtn").setAttribute("aria-pressed", String(!board));
  $("modeBoardBtn").setAttribute("aria-pressed", String(board));
  renderPresets();

  const visible = new Set(list.map((a) => a.id));
  for (const id of [...selectedIds]) if (!visible.has(id)) selectedIds.delete(id);

  const allExpanded = list.length > 0 && list.every((a) => expandedIds.has(a.id));
  $("expandAllBtn").textContent = allExpanded ? "Collapse all" : "Expand all";
  $("expandAllBtn").classList.toggle("hidden", list.length === 0 || board);

  const isEmpty = list.length === 0;
  $("emptyState").classList.toggle("hidden", !isEmpty);
  $("tableWrap").classList.toggle("hidden", isEmpty || board);
  $("boardWrap").classList.toggle("hidden", isEmpty || !board);
  if (isEmpty) {
    $("tableBody").innerHTML = "";
    $("boardWrap").innerHTML = "";
  } else if (board) {
    $("tableBody").innerHTML = "";
    renderBoard(list);
  } else {
    $("boardWrap").innerHTML = "";
    $("tableBody").innerHTML = list.map((app) => rowHtml(app) + (expandedIds.has(app.id) ? detailHtml(app) : "")).join("");
    document.querySelectorAll("#tableBody [data-stage-id]").forEach(initStageSelect);
  }
  updateSelectAll(list);
  renderBulkBar();
}

/* ---------- Kanban board ---------- */
function boardCardHtml(app) {
  const id = escapeHtml(app.id);
  const next = nextFollowUp(app);
  const days = daysSince(app.dateApplied);
  const iDiff = dayDiff(interviewDate(app));
  return `
    <article class="board-card prio-${escapeHtml(app.priority.toLowerCase())}" draggable="true" data-card-id="${id}" tabindex="0" aria-label="${escapeHtml(`${app.role} at ${app.company}`)}">
      <div class="board-card-top">
        <span class="id-badge mono">${id}</span>
        <span class="prio-dot" title="${escapeHtml(app.priority)} priority"></span>
      </div>
      <div class="board-card-title">${escapeHtml(app.role || "-")}</div>
      <div class="board-card-sub">${escapeHtml(app.company || "-")}${app.location ? ` · ${escapeHtml(app.location)}` : ""}</div>
      ${
        iDiff !== null && iDiff >= 0 && !isClosedStatus(app.status)
          ? `<div class="board-chip tone-accent">${icon("calendar", 12)} ${escapeHtml(iDiff === 0 ? "Today" : iDiff === 1 ? "Tomorrow" : fmtDate(interviewDate(app)))} ${escapeHtml(fmtTime(app.interviewAt))}</div>`
          : next && next.label !== "Interview"
            ? `<div class="board-chip-row">${escapeHtml(next.label)} ${urgencyBadge(next.date, app.status)}</div>`
            : ""
      }
      <div class="board-card-foot">
        <div class="c-select c-select-xs stage-select" data-stage-id="${id}"></div>
        <span class="board-days">${days !== null ? `${days}d` : ""}</span>
        <button type="button" class="icon-btn xs" data-edit-id="${id}" aria-label="Edit ${id}" title="Edit">${icon("edit", 13)}</button>
      </div>
    </article>`;
}

function renderBoard(list) {
  const cols = [...state.stages];
  for (const a of list) if (!cols.includes(a.status)) cols.push(a.status);
  $("boardWrap").innerHTML = cols
    .map((stage) => {
      const items = list.filter((a) => a.status === stage);
      return `
        <section class="board-col" data-col-stage="${escapeHtml(stage)}">
          <header class="board-col-head">
            <span class="stage-dot tone-${statusTone(stage)}"></span>
            <span class="board-col-name">${escapeHtml(stage)}</span>
            <span class="board-col-count">${items.length}</span>
          </header>
          <div class="board-list" data-drop-stage="${escapeHtml(stage)}">
            ${items.map(boardCardHtml).join("") || '<div class="board-empty">Drop here</div>'}
          </div>
        </section>`;
    })
    .join("");
  document.querySelectorAll("#boardWrap [data-stage-id]").forEach(initStageSelect);
}

/* ---------- Bulk selection ---------- */
function updateSelectAll(list) {
  const box = $("selectAllBox");
  if (!box) return;
  const n = list.filter((a) => selectedIds.has(a.id)).length;
  box.checked = list.length > 0 && n === list.length;
  box.indeterminate = n > 0 && n < list.length;
}

function renderBulkBar() {
  const show = selectedIds.size > 0 && trackerMode === "table";
  $("bulkBar").classList.toggle("hidden", !show);
  if (!show) return;
  $("bulkCount").textContent = `${selectedIds.size} selected`;
  initCustomSelect(
    $("bulkStage"),
    [{ label: "Move to stage…", value: "" }, ...state.stages.map((s) => ({ label: s, value: s }))],
    "",
    async (stage) => {
      if (!stage) return;
      let moved = 0;
      for (const id of selectedIds) moved += setAppStage(state.applications.find((a) => a.id === id), stage) ? 1 : 0;
      showToast(`Moved ${moved} application${moved === 1 ? "" : "s"} to ${stage}`, "ok");
      renderAll();
      await saveState(true);
    },
    { ariaLabel: "Move selected to stage" }
  );
}

/* ---------- Saved filter presets ---------- */
function presetMatches(p) {
  const cur = currentFilterValues();
  return Object.keys(cur).every((k) => (cur[k] || "") === (p.f[k] || ""));
}

function renderPresets() {
  const custom = state.settings.presets;
  const builtins = BUILTIN_PRESETS.map((p) => {
    const count = state.applications.filter(p.test).length;
    return `<button type="button" class="preset-chip ${activePreset === p.id ? "is-active" : ""}" data-preset-builtin="${p.id}" aria-pressed="${activePreset === p.id}">${escapeHtml(p.name)}<span class="preset-count">${count}</span></button>`;
  }).join("");
  const customs = custom
    .map((p) => {
      const on = !activePreset && presetMatches(p);
      return `<span class="preset-chip custom ${on ? "is-active" : ""}">
        <button type="button" class="preset-apply" data-preset-custom="${escapeHtml(p.id)}" aria-pressed="${on}">${icon("bookmark", 12)} ${escapeHtml(p.name)}</button>
        <button type="button" class="preset-del" data-preset-del="${escapeHtml(p.id)}" aria-label="Delete view ${escapeHtml(p.name)}" title="Delete view">${icon("x", 11)}</button>
      </span>`;
    })
    .join("");
  const canSave = hasUiFilters() && !custom.some(presetMatches);
  $("presetRow").innerHTML = `
    <span class="preset-label">Quick views</span>
    ${builtins}${customs}
    ${canSave ? `<button type="button" class="preset-save" data-preset-save>${icon("plus", 12)} Save current view</button>` : ""}`;
}

/* ---------- Undo-able delete ---------- */
async function deleteApplications(ids) {
  const removed = [];
  state.applications.forEach((a, index) => {
    if (ids.includes(a.id)) removed.push({ app: a, index });
  });
  if (!removed.length) return;
  state.applications = state.applications.filter((a) => !ids.includes(a.id));
  ids.forEach((id) => {
    expandedIds.delete(id);
    expandedNotes.delete(id);
    selectedIds.delete(id);
  });
  renderAll();
  const label = removed.length === 1 ? `Deleted ${removed[0].app.id}` : `Deleted ${removed.length} applications`;
  showToast(label, "ok", {
    label: "Undo",
    onClick: async () => {
      for (const r of removed.sort((a, b) => a.index - b.index)) {
        if (state.applications.some((a) => a.id === r.app.id)) continue;
        state.applications.splice(Math.min(r.index, state.applications.length), 0, r.app);
      }
      renderAll();
      showToast(`Restored ${removed.length === 1 ? removed[0].app.id : `${removed.length} applications`}`, "ok");
      await saveState(true);
    }
  });
  await saveState(true);
}

/* ---------- Calendar (.ics) ---------- */
function icsEscape(s) {
  return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

function icsFold(line) {
  const out = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = ` ${rest.slice(74)}`;
  }
  out.push(rest);
  return out.join("\r\n");
}

function icsLocal(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}00`;
}

function buildIcs(app) {
  const start = new Date(app.interviewAt);
  const end = new Date(start.getTime() + 60 * 60000);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const jobUrl = safeUrl(app.jobUrl);
  const desc = [
    `Stage: ${app.status}`,
    app.hrContact ? `Recruiter: ${app.hrContact}${app.hrEmail ? ` (${app.hrEmail})` : ""}` : "",
    app.portalId ? `Portal ID: ${app.portalId}` : "",
    jobUrl ? `Job posting: ${jobUrl}` : "",
    `Tracker ID: ${app.id}`
  ].filter(Boolean).join("\n");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Job Tracker//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${app.id}-${icsLocal(start)}@job-tracker`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${icsLocal(start)}`,
    `DTEND:${icsLocal(end)}`,
    `SUMMARY:${icsEscape(`Interview: ${app.role} at ${app.company}`)}`,
    `DESCRIPTION:${icsEscape(desc)}`,
    jobUrl ? `URL:${jobUrl}` : "",
    "BEGIN:VALARM", "TRIGGER:-PT30M", "ACTION:DISPLAY", `DESCRIPTION:${icsEscape(`Interview with ${app.company} in 30 minutes`)}`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR"
  ].filter(Boolean);
  return lines.map(icsFold).join("\r\n") + "\r\n";
}

function downloadIcs(id) {
  const app = state.applications.find((a) => a.id === id);
  if (!app || !app.interviewAt) {
    showToast("No interview time set", "err");
    return;
  }
  downloadBlob(new Blob([buildIcs(app)], { type: "text/calendar;charset=utf-8" }), `${app.id}-interview.ics`);
  showToast("Calendar file downloaded. Open it to add the event.", "ok");
}

/* ---------- Quick links popover ---------- */
function renderQuickLinks() {
  const links = profileLinks(state.profile);
  if (!links.length) {
    $("linksBody").innerHTML = `
      <div class="notif-empty">
        ${icon("link", 22)}
        <p>No links yet</p>
        <span>Add LinkedIn, GitHub, Gmail, and resume in Profile.</span>
        <button type="button" class="btn btn-secondary btn-xs" data-goto-profile>Open profile</button>
      </div>`;
    $("linksFoot").classList.add("hidden");
    return;
  }
  $("linksBody").innerHTML = links
    .map(
      (l) => `
      <div class="qlink">
        <span class="qlink-icon">${icon(l.icon, 16)}</span>
        <span class="qlink-text"><strong>${escapeHtml(l.icon === "mail" ? "Gmail" : l.label)}</strong><span class="qlink-val">${escapeHtml(l.copy)}</span></span>
        <a class="icon-btn xs" href="${escapeHtml(l.href)}" ${l.href.startsWith("mailto:") ? "" : 'target="_blank" rel="noopener noreferrer"'} aria-label="Open ${escapeHtml(l.label)}" title="Open">${icon("external", 13)}</a>
        <button type="button" class="icon-btn xs accent" data-copy="${escapeHtml(l.copy)}" aria-label="Copy ${escapeHtml(l.label)}" title="Copy">${icon("copy", 13)}</button>
      </div>`
    )
    .join("");
  const all = links.map((l) => `${l.icon === "mail" ? "Email" : l.label}: ${l.copy}`).join("\n");
  $("linksFoot").classList.remove("hidden");
  $("linksCopyAllBtn").dataset.copy = all;
}

/* ---------- Duplicate detection ---------- */
function normKey(s) {
  return String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function findDuplicate(company, role, excludeId) {
  const c = normKey(company);
  const r = normKey(role);
  if (!c || !r) return null;
  return state.applications.find((a) => a.id !== excludeId && normKey(a.company) === c && normKey(a.role) === r) || null;
}

function updateDupWarning() {
  const dup = findDuplicate($("fieldCompany").value, $("fieldRole").value, editingId);
  const box = $("dupWarning");
  box.classList.toggle("hidden", !dup);
  if (dup) {
    box.innerHTML = `${icon("alert", 14)}<span>Possible duplicate of <strong class="mono">${escapeHtml(dup.id)}</strong> (${escapeHtml(dup.status)}${isValidDateStr(dup.dateApplied) ? `, applied ${escapeHtml(fmtDate(dup.dateApplied))}` : ""}).</span>`;
  }
}

/* ---------- Preferences ---------- */
function renderPrefs() {
  $("prefWeeklyGoal").value = state.settings.weeklyGoal;
  $("prefGhostDays").value = state.settings.ghostDays;
  clearFieldErrors($("prefsForm"));
}

async function handlePrefsSubmit(e) {
  e.preventDefault();
  clearFieldErrors($("prefsForm"));
  const goal = Number($("prefWeeklyGoal").value);
  const ghost = Number($("prefGhostDays").value);
  let bad = false;
  if (!Number.isInteger(goal) || goal < 1 || goal > 200) {
    setFieldError("prefWeeklyGoal", "Enter a whole number from 1 to 200");
    bad = true;
  }
  if (!Number.isInteger(ghost) || ghost < 3 || ghost > 90) {
    setFieldError("prefGhostDays", "Enter a whole number from 3 to 90");
    bad = true;
  }
  if (bad) return;
  state.settings.weeklyGoal = goal;
  state.settings.ghostDays = ghost;
  $("prefsSavedNote").textContent = "Saved";
  renderAll();
  showToast("Preferences saved", "ok");
  await saveState(true);
}

function toggleRow(id) {
  const row = document.querySelector(`tr[data-row-id="${cssEscape(id)}"]`);
  const app = state.applications.find((a) => a.id === id);
  if (!row || !app) return;
  const btn = row.querySelector(".expand-btn");
  if (expandedIds.has(id)) {
    expandedIds.delete(id);
    if (row.nextElementSibling && row.nextElementSibling.matches(".detail-row")) row.nextElementSibling.remove();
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
function stageLevel(stage) {
  const k = statusKey(stage);
  if (!k || k === "saved") return 0;
  if (k.includes("offer")) return 6;
  if (k.includes("hr round") || k.includes("round 3") || k.includes("final")) return 5;
  if (k.includes("round 2")) return 4;
  if (k.includes("round 1")) return 3;
  if (k.includes("oa") || k.includes("assignment") || k.includes("screen")) return 2;
  if (CLOSED_KEYWORDS.some((w) => k.includes(w))) return 1;
  return 1;
}

function reachedLevel(app) {
  let lvl = 0;
  for (const s of [...app.history.map((h) => h.stage), app.status]) lvl = Math.max(lvl, stageLevel(s));
  if (!isSavedStatus(app.status)) lvl = Math.max(lvl, 1);
  return lvl;
}

function gotResponse(app) {
  const k = statusKey(app.status);
  return reachedLevel(app) >= 2 || k.includes("rejected") || k.includes("not selected") || k.includes("declined");
}

const FUNNEL_STEPS = [
  { level: 1, label: "Applied" },
  { level: 2, label: "OA / Screening" },
  { level: 3, label: "Round 1" },
  { level: 4, label: "Round 2" },
  { level: 5, label: "Final / HR" },
  { level: 6, label: "Offer" }
];

function weekStart(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (x.getDay() + 6) % 7; // Monday = 0
  x.setDate(x.getDate() - dow);
  return x;
}

function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function countAppliedBetween(from, to) {
  const a = ymd(from);
  const b = ymd(to);
  return state.applications.filter((x) => !isSavedStatus(x.status) && isValidDateStr(x.dateApplied) && x.dateApplied >= a && x.dateApplied <= b).length;
}

function renderInsights() {
  const apps = state.applications;

  // Funnel
  const levels = apps.map(reachedLevel);
  const counts = FUNNEL_STEPS.map((s) => levels.filter((l) => l >= s.level).length);
  const base = counts[0] || 0;
  $("funnelBox").innerHTML = base
    ? FUNNEL_STEPS.map((s, i) => {
        const pctOfApplied = base ? (counts[i] / base) * 100 : 0;
        const conv = i === 0 ? null : counts[i - 1] ? (counts[i] / counts[i - 1]) * 100 : 0;
        return `
          <button type="button" class="funnel-row" data-drill-type="level" data-drill-val="${s.level}">
            <span class="funnel-label">${escapeHtml(s.label)}</span>
            <span class="funnel-track"><span class="funnel-bar" style="width:${Math.max(pctOfApplied, counts[i] ? 2 : 0).toFixed(1)}%"></span></span>
            <span class="funnel-num">${counts[i]}</span>
            <span class="funnel-pct">${pctOfApplied.toFixed(0)}%</span>
            <span class="funnel-conv">${conv === null ? "" : `${icon("arrowRight", 11)} ${conv.toFixed(0)}%`}</span>
          </button>`;
      }).join("") +
      `<p class="panel-foot">Bar = share of all applied. Arrow = conversion from the previous step. Uses stage history, so rejected applications still count for the rounds they reached.</p>`
    : `<p class="muted-note">Add applications to see your funnel.</p>`;

  // Weekly goal
  const goal = state.settings.weeklyGoal;
  const ws = weekStart();
  const we = new Date(ws);
  we.setDate(ws.getDate() + 6);
  const thisWeek = countAppliedBetween(ws, we);
  const pct = Math.min(1, thisWeek / goal);
  const r = 42;
  const c = 2 * Math.PI * r;
  const history = [3, 2, 1].map((k) => {
    const s = new Date(ws);
    s.setDate(ws.getDate() - 7 * k);
    const e = new Date(s);
    e.setDate(s.getDate() + 6);
    return { label: s.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }), n: countAppliedBetween(s, e) };
  });
  history.push({ label: "This week", n: thisWeek });
  const maxN = Math.max(goal, ...history.map((h) => h.n), 1);
  const left = Math.max(0, goal - thisWeek);
  $("goalBox").innerHTML = `
    <div class="goal-wrap">
      <svg class="goal-ring ${pct >= 1 ? "done" : ""}" viewBox="0 0 100 100" width="120" height="120" role="img" aria-label="${thisWeek} of ${goal} applications this week">
        <circle cx="50" cy="50" r="${r}" class="ring-bg"/>
        <circle cx="50" cy="50" r="${r}" class="ring-fg" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - pct)).toFixed(2)}" transform="rotate(-90 50 50)"/>
        <text x="50" y="48" class="ring-num">${thisWeek}</text>
        <text x="50" y="64" class="ring-sub">of ${goal}</text>
      </svg>
      <div class="goal-text">
        <div class="goal-title">${pct >= 1 ? "Goal reached" : `${left} more to go`}</div>
        <div class="goal-sub">Week of ${escapeHtml(ws.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }))} (Mon to Sun)</div>
        <button type="button" class="link-btn" data-goto-profile>Change goal</button>
      </div>
    </div>
    <div class="goal-hist">
      ${history
        .map(
          (h) => `<div class="goal-col ${h.n >= goal ? "hit" : ""}" title="${escapeHtml(h.label)}: ${h.n}">
            <span class="goal-bar" style="height:${Math.max(3, Math.round((h.n / maxN) * 76))}px"></span>
            <span class="goal-n">${h.n}</span>
            <span class="goal-lbl">${escapeHtml(h.label)}</span>
          </div>`
        )
        .join("")}
    </div>`;

  // Response rate by source
  const srcMap = new Map();
  for (const a of apps) {
    if (isSavedStatus(a.status)) continue;
    const s = a.source || "Other";
    if (!srcMap.has(s)) srcMap.set(s, { s, applied: 0, resp: 0, r1: 0 });
    const e = srcMap.get(s);
    e.applied += 1;
    if (gotResponse(a)) e.resp += 1;
    if (reachedLevel(a) >= 3) e.r1 += 1;
  }
  const srcRows = [...srcMap.values()].map((e) => ({ ...e, rate: e.applied ? (e.resp / e.applied) * 100 : 0 })).sort((a, b) => b.rate - a.rate || b.applied - a.applied);
  const best = srcRows.find((r) => r.applied >= 2);
  $("sourceStatsBody").innerHTML = srcRows.length
    ? srcRows
        .map(
          (r) => `<tr class="stat-row-clickable" data-drill-type="source" data-drill-val="${escapeHtml(r.s)}" tabindex="0">
            <td>${escapeHtml(r.s)}${best && best.s === r.s ? ' <span class="badge tone-ok">Best</span>' : ""}</td>
            <td class="num">${r.applied}</td><td class="num">${r.resp}</td><td class="num">${r.r1}</td>
            <td class="num"><span class="rate-pill"><span style="width:${r.rate.toFixed(0)}%"></span></span>${r.rate.toFixed(0)}%</td></tr>`
        )
        .join("")
    : `<tr><td colspan="5" class="muted">No applied applications yet.</td></tr>`;

  // Offer comparison
  const offers = apps.filter((a) => statusKey(a.status).includes("offer") || (a.offeredCtc != null && !isClosedStatus(a.status)) || (a.offeredCtc != null && statusKey(a.status).includes("offer")));
  const cur = state.profile.currentCtc;
  const target = state.profile.expectedCtc;
  if (offers.length < 2) {
    $("offerBox").innerHTML = `<div class="offer-empty">${icon("scale", 22)}<p>${offers.length ? `1 offer so far (${escapeHtml(offers[0].company)}).` : "No offers yet."} The side-by-side comparison appears when 2 or more applications reach Offer or have an offered CTC.</p></div>`;
  } else {
    const maxCtc = Math.max(...offers.map((o) => o.offeredCtc ?? -1));
    const offerDate = (a) => [...a.history].reverse().find((h) => statusKey(h.stage).includes("offer") && h.date)?.date || "";
    $("offerBox").innerHTML = `
      <div class="offer-grid">
        ${offers
          .map((o) => {
            const hike = cur && o.offeredCtc != null ? ((o.offeredCtc - cur) / cur) * 100 : null;
            const vsT = target != null && o.offeredCtc != null ? o.offeredCtc - target : null;
            const od = offerDate(o);
            const took = od && isValidDateStr(o.dateApplied) ? Math.max(0, dayDiff(od) - dayDiff(o.dateApplied)) : null;
            return `
              <article class="offer-card ${o.offeredCtc != null && o.offeredCtc === maxCtc ? "is-best" : ""}">
                <div class="offer-head">
                  <div><div class="offer-co">${escapeHtml(o.company)}</div><div class="offer-role">${escapeHtml(o.role)}</div></div>
                  ${o.offeredCtc != null && o.offeredCtc === maxCtc ? '<span class="badge tone-ok">Highest</span>' : ""}
                </div>
                <div class="offer-ctc mono">${fmtLpa(o.offeredCtc)}</div>
                ${field("Hike vs current", hike === null ? '<span class="muted">-</span>' : `<span class="mono ${hike >= 0 ? "text-ok" : "text-err"}">${hike >= 0 ? "+" : ""}${hike.toFixed(1)}%</span>`)}
                ${field("vs target", vsT === null ? '<span class="muted">-</span>' : `<span class="mono ${vsT >= 0 ? "text-ok" : "text-err"}">${vsT >= 0 ? "+" : ""}${vsT.toFixed(1)} LPA</span>`)}
                ${field("Location", `${escapeHtml(o.location || "-")} · ${escapeHtml(o.workMode || "-")}`)}
                ${field("Stage", `<span class="badge tone-${statusTone(o.status)}">${escapeHtml(o.status)}</span>`)}
                ${field("Time to offer", took === null ? '<span class="muted">-</span>' : `${took} days`)}
                <button type="button" class="btn btn-secondary btn-xs" data-focus-id="${escapeHtml(o.id)}">View in tracker</button>
              </article>`;
          })
          .join("")}
      </div>`;
  }
}

function renderStats() {
  renderInsights();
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
  let title = v;
  if (type === "status") matched = state.applications.filter((a) => a.status === v);
  else if (type === "location") matched = state.applications.filter((a) => (a.location || "Unspecified") === v);
  else if (type === "company") matched = state.applications.filter((a) => (a.company || "Unknown") === v);
  else if (type === "tag") matched = state.applications.filter((a) => a.tags.some((t) => t.toLowerCase() === v.toLowerCase()));
  else if (type === "source") matched = state.applications.filter((a) => !isSavedStatus(a.status) && (a.source || "Other") === v);
  else if (type === "level") {
    const step = FUNNEL_STEPS.find((s) => String(s.level) === v);
    matched = state.applications.filter((a) => reachedLevel(a) >= Number(v));
    title = `Reached ${step ? step.label : "stage"}`;
  }

  $("drilldownTitle").textContent = `${title} (${matched.length})`;
  $("drilldownSubtitle").textContent = type === "level" ? "Filtered by funnel step" : `Filtered by ${type}`;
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
  $("fieldHrEmail").value = app?.hrEmail || "";
  $("fieldHrLinkedin").value = app?.hrLinkedin || "";
  $("fieldHrPhone").value = app?.hrPhone || "";
  $("fieldInterviewAt").value = app?.interviewAt || "";
  $("fieldJd").value = app?.jdText || "";
  $("fieldFollowUp").value = app?.followUpDate || "";
  $("fieldExpectedCtc").value = app?.expectedCtc ?? "";
  $("fieldOfferedCtc").value = app?.offeredCtc ?? "";
  $("fieldJobUrl").value = app?.jobUrl || "";
  $("fieldNotes").value = app?.notes || "";
  renderTagSuggestions();
  updateDupWarning();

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

  const hrEmail = $("fieldHrEmail").value.trim();
  if (hrEmail && !isValidEmail(hrEmail)) fail("fieldHrEmail", "Enter a valid email address");
  const rawHrLi = $("fieldHrLinkedin").value.trim();
  const hrLinkedin = rawHrLi ? safeUrl(rawHrLi) : "";
  if (rawHrLi && !hrLinkedin) fail("fieldHrLinkedin", "Enter a valid profile link");
  const rawInterview = $("fieldInterviewAt").value.trim();
  const interviewAt = normalizeInterviewAt(rawInterview);
  if (rawInterview && !interviewAt) fail("fieldInterviewAt", "Enter a valid date and time");

  if (firstError) {
    $(firstError).focus();
    return;
  }

  const dup = findDuplicate(company, role, editingId);
  if (dup && !window.confirm(`${dup.id} already tracks "${dup.role}" at ${dup.company} (${dup.status}). Save anyway?`)) return;

  const existing = editingId ? state.applications.find((a) => a.id === editingId) : null;
  const newStatus = getCustomSelectValue($("fieldStatus"));
  const dateApplied = $("fieldDateApplied").value;
  let history;
  if (existing) {
    history = existing.history.map((h) => ({ ...h }));
    if (existing.status !== newStatus) history.push({ stage: newStatus, date: todayStr() });
  } else {
    const k = statusKey(newStatus);
    history = k === "saved" ? [{ stage: newStatus, date: todayStr() }] : [{ stage: "Applied", date: isValidDateStr(dateApplied) ? dateApplied : todayStr() }];
    if (k !== "saved" && k !== "applied") history.push({ stage: newStatus, date: todayStr() });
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
    dateApplied,
    status: newStatus,
    priority: getCustomSelectValue($("fieldPriority")),
    expectedCtc,
    offeredCtc,
    hrContact: $("fieldHrContact").value,
    hrEmail,
    hrLinkedin,
    hrPhone: $("fieldHrPhone").value,
    followUpDate: $("fieldFollowUp").value,
    interviewAt,
    jobUrl,
    jdText: $("fieldJd").value,
    notes: $("fieldNotes").value,
    history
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
  const id = editingId;
  closeModal("appModal");
  await deleteApplications([id]);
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
  if (view === "agent" && typeof renderAgent === "function") renderAgent();
  if (view === "profile") {
    renderProfile();
    renderPrefs();
  }
}

function renderAll() {
  populateDropdowns();
  renderNotifications();
  renderTrackerProfileCard();
  renderTracker();
  renderProfile();
  renderPrefs();
  if (!$("linksPanel").classList.contains("hidden")) renderQuickLinks();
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
    "Expected CTC", "Offered CTC", "HR Contact", "HR Email", "HR LinkedIn", "HR Phone", "Follow-Up Date",
    "Interview At", "Job URL", "Stage History", "Job Description", "Notes"
  ];
  const rows = state.applications.map((a) =>
    [
      a.id, a.portalId, a.company, a.role, a.tags.join("; "), a.location, a.workMode, a.source,
      a.referralStatus, a.referrerContact, a.referralFollowUp, a.dateApplied, a.status, a.priority,
      a.expectedCtc ?? "", a.offeredCtc ?? "", a.hrContact, a.hrEmail, a.hrLinkedin, a.hrPhone, a.followUpDate,
      a.interviewAt, a.jobUrl, a.history.map((h) => `${h.stage}${h.date ? ` (${h.date})` : ""}`).join(" > "), a.jdText, a.notes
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
    selectedIds.clear();
    activePreset = null;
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
  const failed = Boolean(localStorage.getItem(PENDING_KEY));
  showToast(failed ? "Push failed; data kept locally" : "Pushed to Google Sheets", failed ? "err" : "ok");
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
    if (!e.target.closest(".pop-wrap")) closePopovers();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (openSelect) {
      closeSelect(true);
      return;
    }
    if (anyPopoverOpen()) {
      const wasLinks = !$("linksPanel").classList.contains("hidden");
      closePopovers();
      $(wasLinks ? "linksBtn" : "notifBtn").focus();
      return;
    }
    const open = [...document.querySelectorAll(".modal-backdrop:not(.hidden)")].pop();
    if (open) {
      closeModal(open.id);
      return;
    }
    if (e.target === $("searchInput") && $("searchInput").value) {
      $("searchInput").value = "";
      renderTracker();
      return;
    }
    if (selectedIds.size) {
      selectedIds.clear();
      renderTracker();
    }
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
      if (expandedNotes.has(id)) expandedNotes.delete(id);
      else expandedNotes.add(id);
      const detail = notesBtn.closest(".detail-row");
      const app = state.applications.find((a) => a.id === id);
      if (detail && app) detail.outerHTML = detailHtml(app);
      return;
    }
    // Clicking empty space on a row also toggles it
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

  // Refresh "today" based UI when the date rolls over and the tab becomes visible again
  let lastDay = todayStr();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && todayStr() !== lastDay) {
      lastDay = todayStr();
      renderAll();
    }
  });

  loadInitialData();
});

/* ==========================================================================
   Wiring for productivity features (board, bulk, presets, nudges, shortcuts)
   ========================================================================== */
document.addEventListener("DOMContentLoaded", () => {
  // Toast undo
  $("toast").addEventListener("click", (e) => {
    if (!e.target.closest("[data-toast-action]") || !showToast._action) return;
    const fn = showToast._action;
    showToast._action = null;
    $("toast").classList.add("hidden");
    fn();
  });

  // Quick links popover
  $("linksBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopover("linksBtn", "linksPanel", renderQuickLinks);
  });

  // Notification actions (nudges + calendar)
  $("notifPanel").addEventListener("click", async (e) => {
    const ics = e.target.closest("[data-ics-id]");
    if (ics) {
      downloadIcs(ics.dataset.icsId);
      return;
    }
    const ghostBtn = e.target.closest("[data-nudge-ghost]");
    const followBtn = e.target.closest("[data-nudge-follow]");
    if (!ghostBtn && !followBtn) return;
    const app = state.applications.find((a) => a.id === (ghostBtn || followBtn).dataset[ghostBtn ? "nudgeGhost" : "nudgeFollow"]);
    if (!app) return;
    if (ghostBtn) {
      const stage = state.stages.find((s) => statusKey(s) === "ghosted") || "Ghosted";
      if (!state.stages.includes(stage)) state.stages.push(stage);
      setAppStage(app, stage);
      showToast(`${app.id} marked as ${stage}`, "ok");
    } else {
      const d = new Date();
      d.setDate(d.getDate() + 7);
      app.followUpDate = ymd(d);
      const mailto = followUpMailto(app);
      if (mailto) window.location.href = mailto;
      else copyText(followUpEmail(app).body);
      showToast(mailto ? `Email drafted. Next check set for ${fmtDate(app.followUpDate)}` : `Follow-up text copied. Next check set for ${fmtDate(app.followUpDate)}`, "ok");
    }
    renderAll();
    await saveState(true);
  });

  // Calendar buttons anywhere else (detail panel)
  document.addEventListener("click", (e) => {
    const ics = e.target.closest("[data-ics-id]");
    if (ics && !ics.closest("#notifPanel")) downloadIcs(ics.dataset.icsId);
  });

  // Table / board mode
  $("modeTableBtn").addEventListener("click", () => setTrackerMode("table"));
  $("modeBoardBtn").addEventListener("click", () => setTrackerMode("board"));

  // Bulk selection
  $("tableBody").addEventListener("change", (e) => {
    const box = e.target.closest("[data-select-id]");
    if (!box) return;
    const id = box.dataset.selectId;
    if (box.checked) selectedIds.add(id);
    else selectedIds.delete(id);
    box.closest("tr")?.classList.toggle("is-selected", box.checked);
    updateSelectAll(getFilteredApplications());
    renderBulkBar();
  });
  $("selectAllBox").addEventListener("change", (e) => {
    const list = getFilteredApplications();
    list.forEach((a) => (e.target.checked ? selectedIds.add(a.id) : selectedIds.delete(a.id)));
    renderTracker();
  });
  $("bulkTagForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const tags = normalizeTags($("bulkTagInput").value);
    if (!tags.length) return;
    for (const id of selectedIds) {
      const app = state.applications.find((a) => a.id === id);
      if (app) app.tags = normalizeTags([...app.tags, ...tags]);
    }
    $("bulkTagInput").value = "";
    showToast(`Tagged ${selectedIds.size} application${selectedIds.size === 1 ? "" : "s"}`, "ok");
    renderAll();
    await saveState(true);
  });
  $("bulkDeleteBtn").addEventListener("click", () => deleteApplications([...selectedIds]));
  $("bulkClearBtn").addEventListener("click", () => {
    selectedIds.clear();
    renderTracker();
  });

  // Presets
  $("presetRow").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-preset-builtin]");
    const c = e.target.closest("[data-preset-custom]");
    const d = e.target.closest("[data-preset-del]");
    const s = e.target.closest("[data-preset-save]");
    if (b) {
      activePreset = activePreset === b.dataset.presetBuiltin ? null : b.dataset.presetBuiltin;
      renderTracker();
    } else if (c) {
      const p = state.settings.presets.find((x) => x.id === c.dataset.presetCustom);
      if (!p) return;
      const wasOn = !activePreset && presetMatches(p);
      activePreset = null;
      dueOnlyFilter = false;
      $("searchInput").value = wasOn ? "" : p.f.q;
      setCustomSelectValue($("filterStatus"), wasOn ? "" : p.f.status);
      setCustomSelectValue($("filterLocation"), wasOn ? "" : p.f.location);
      setCustomSelectValue($("filterWorkMode"), wasOn ? "" : p.f.workMode);
      setCustomSelectValue($("filterReferral"), wasOn ? "" : p.f.referral);
      renderTracker();
    } else if (d) {
      const p = state.settings.presets.find((x) => x.id === d.dataset.presetDel);
      if (!p || !window.confirm(`Delete saved view "${p.name}"?`)) return;
      state.settings.presets = state.settings.presets.filter((x) => x.id !== p.id);
      renderTracker();
      await saveState(true);
    } else if (s) {
      const name = (window.prompt("Name this view (e.g. Remote backend roles):") || "").trim();
      if (!name) return;
      state.settings.presets.push({ id: `p${Date.now()}`, name: name.slice(0, 40), f: currentFilterValues() });
      state.settings = normalizeSettings(state.settings);
      renderTracker();
      showToast(`Saved view "${name.slice(0, 40)}"`, "ok");
      await saveState(true);
    }
  });

  // Kanban drag and drop
  const boardEl = $("boardWrap");
  let dragId = null;
  boardEl.addEventListener("dragstart", (e) => {
    const card = e.target.closest?.(".board-card");
    if (!card) return;
    dragId = card.dataset.cardId;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragId);
    card.classList.add("dragging");
    closeSelect(false);
  });
  boardEl.addEventListener("dragend", (e) => {
    e.target.closest?.(".board-card")?.classList.remove("dragging");
    boardEl.querySelectorAll(".drop-hover").forEach((el) => el.classList.remove("drop-hover"));
    dragId = null;
  });
  boardEl.addEventListener("dragover", (e) => {
    const list = e.target.closest(".board-list");
    if (!list || !dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    boardEl.querySelectorAll(".drop-hover").forEach((el) => el !== list && el.classList.remove("drop-hover"));
    list.classList.add("drop-hover");
  });
  boardEl.addEventListener("dragleave", (e) => {
    const list = e.target.closest(".board-list");
    if (list && !list.contains(e.relatedTarget)) list.classList.remove("drop-hover");
  });
  boardEl.addEventListener("drop", async (e) => {
    const list = e.target.closest(".board-list");
    if (!list) return;
    e.preventDefault();
    const id = e.dataTransfer.getData("text/plain") || dragId;
    const app = state.applications.find((a) => a.id === id);
    const stage = list.dataset.dropStage;
    if (!app || !setAppStage(app, stage)) {
      renderTracker();
      return;
    }
    showToast(`${app.id} moved to ${stage}`, "ok");
    renderAll();
    await saveState(true);
  });
  boardEl.addEventListener("click", (e) => {
    const card = e.target.closest(".board-card");
    if (card && !e.target.closest("button, a, .c-select")) focusApplication(card.dataset.cardId);
  });
  boardEl.addEventListener("keydown", (e) => {
    const card = e.target.closest?.(".board-card");
    if (card && e.target === card && e.key === "Enter") focusApplication(card.dataset.cardId);
  });

  // Duplicate warning
  ["fieldCompany", "fieldRole"].forEach((id) => $(id).addEventListener("input", updateDupWarning));

  // Preferences
  $("prefsForm").addEventListener("submit", handlePrefsSubmit);
  $("prefsForm").addEventListener("input", () => ($("prefsSavedNote").textContent = ""));

  // Keyboard shortcuts
  $("shortcutsBtn").addEventListener("click", () => openModal("shortcutsModal"));
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target.closest?.("input, textarea, select, [contenteditable='true']")) return;
    if (document.querySelector(".modal-backdrop:not(.hidden)") || openSelect) return;
    const k = e.key;
    if (k === "/") {
      e.preventDefault();
      closePopovers();
      switchView("tracker");
      $("searchInput").focus();
      $("searchInput").select();
    } else if (k === "n" || k === "N") {
      e.preventDefault();
      openAppModal();
    } else if (k === "b" || k === "B") {
      e.preventDefault();
      switchView("tracker");
      setTrackerMode(trackerMode === "board" ? "table" : "board");
    } else if (k === "?") {
      e.preventDefault();
      openModal("shortcutsModal");
    } else if (k === "1" || k === "2" || k === "3" || k === "4") {
      switchView(["tracker", "stats", "agent", "profile"][Number(k) - 1]);
    }
  });
});
