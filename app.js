const STORAGE_KEY = "job_tracker_v1";
const SYNC_URL_KEY = "job_tracker_sync_url";
const THEME_KEY = "job_tracker_theme";
// Optional: paste your deployed Apps Script Web App URL here so all devices auto-connect on Vercel
const DEFAULT_SYNC_URL = "https://docs.google.com/spreadsheets/d/1_EmYnhZUJtECtcSug-Mj35uupyjjzy_cCmy08QvFCiE/edit?gid=1520940129#gid=1520940129";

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
  expectedCtc: null
};

let state = {
  stages: [...DEFAULT_STAGES],
  profile: { ...DEFAULT_PROFILE },
  applications: []
};

let currentView = "tracker";
let editingId = null;
let alertDismissed = false;
let dueOnlyFilter = false;
let charts = {};
const selectInstances = new Map();

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const toast = $("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.add("hidden"), 2400);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function daysBetween(dateStr) {
  if (!dateStr) return null;
  const start = new Date(`${dateStr}T00:00:00`);
  const now = new Date(`${todayStr()}T00:00:00`);
  if (Number.isNaN(start.getTime())) return null;
  return Math.max(0, Math.round((now - start) / 86400000));
}

function dateUrgencyClass(dateStr, status) {
  if (!dateStr) return "";
  if (["Offer", "Rejected", "Ghosted", "Round 1 Rejected", "Round 2 Rejected"].includes(status)) {
    return "";
  }
  const target = new Date(`${dateStr}T00:00:00`);
  const now = new Date(`${todayStr()}T00:00:00`);
  const diff = Math.round((target - now) / 86400000);
  if (diff < 0) return "followup-overdue";
  if (diff < 3) return "followup-due";
  return "";
}

function isFollowUpUrgent(app) {
  return Boolean(dateUrgencyClass(app.followUpDate, app.status) || dateUrgencyClass(app.referralFollowUp, app.status));
}

function statusPillClass(status) {
  const s = (status || "").toLowerCase();
  if (s === "offer") return "status-offer";
  if (s.includes("selected") || s.includes("hr") || s.includes("round 3")) return "status-selected";
  if (s.includes("rejected")) return "status-rejected";
  if (s === "ghosted") return "status-ghosted";
  return "";
}

function isRound1Plus(status) {
  const s = (status || "").toLowerCase();
  return (
    s.includes("round 1") ||
    s.includes("round 2") ||
    s.includes("round 3") ||
    s.includes("hr round") ||
    s === "offer"
  );
}

function isRound1SelectedPlus(status) {
  const s = (status || "").toLowerCase();
  return (
    s.includes("round 1 selected") ||
    s.includes("round 2") ||
    s.includes("round 3") ||
    s.includes("hr round") ||
    s === "offer"
  );
}

function isActiveStatus(status) {
  const s = (status || "").toLowerCase();
  return s !== "saved" && !s.includes("rejected") && s !== "ghosted" && s !== "offer";
}

function nextListId() {
  let max = 0;
  for (const app of state.applications) {
    const match = /^APP-(\d+)$/i.exec(app.id || "");
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `APP-${String(max + 1).padStart(3, "0")}`;
}

/* Theme (Light / Dark) */
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(THEME_KEY, theme);
  const btn = $("themeToggleBtn");
  if (btn) btn.textContent = theme === "dark" ? "Light" : "Dark";
  if (currentView === "stats") renderStats();
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  applyTheme(current === "dark" ? "light" : "dark");
}

/* Custom Dropdown Component */
function closeAllSelects(except = null) {
  document.querySelectorAll(".c-select.open").forEach((el) => {
    if (el !== except) el.classList.remove("open");
  });
}

function initCustomSelect(container, options, value, onChange) {
  if (!container) return;
  const key = container.id || container.dataset.stageId;
  selectInstances.set(key, { options, value, onChange });

  const selectedOpt = options.find((o) => o.value === value) || options[0] || { label: "", value: "" };
  container.innerHTML = `
    <button type="button" class="c-select-trigger" aria-haspopup="listbox" aria-expanded="false">
      <span class="c-select-label">${escapeHtml(selectedOpt.label)}</span>
    </button>
    <div class="c-select-menu" role="listbox">
      ${options
        .map(
          (o) => `
        <button type="button" class="c-select-option ${o.value === selectedOpt.value ? "selected" : ""}" data-val="${escapeHtml(o.value)}">
          ${escapeHtml(o.label)}
        </button>`
        )
        .join("")}
    </div>
  `;

  const trigger = container.querySelector(".c-select-trigger");
  const menu = container.querySelector(".c-select-menu");

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = container.classList.contains("open");
    closeAllSelects(container);
    container.classList.toggle("open", !isOpen);
    trigger.setAttribute("aria-expanded", String(!isOpen));
  });

  menu.addEventListener("click", (e) => {
    const optBtn = e.target.closest(".c-select-option");
    if (!optBtn) return;
    e.stopPropagation();
    const newVal = optBtn.dataset.val;
    setCustomSelectValue(container, newVal);
    container.classList.remove("open");
    trigger.setAttribute("aria-expanded", "false");
    if (onChange) onChange(newVal);
  });
}

function setCustomSelectValue(container, value) {
  if (!container) return;
  const key = container.id || container.dataset.stageId;
  const inst = selectInstances.get(key);
  if (!inst) return;
  const match = inst.options.find((o) => o.value === value) || inst.options[0];
  if (!match) return;
  inst.value = match.value;
  container.dataset.value = match.value;
  const labelEl = container.querySelector(".c-select-label");
  if (labelEl) labelEl.textContent = match.label;
  container.querySelectorAll(".c-select-option").forEach((b) => {
    b.classList.toggle("selected", b.dataset.val === match.value);
  });
}

function getCustomSelectValue(container) {
  if (!container) return "";
  const key = container.id || container.dataset.stageId;
  const inst = selectInstances.get(key);
  return inst ? inst.value : (container.dataset.value || "");
}

function getSyncUrl() {
  return localStorage.getItem(SYNC_URL_KEY) || DEFAULT_SYNC_URL;
}

async function loadInitialData() {
  const syncUrl = getSyncUrl();
  if (syncUrl) {
    try {
      $("syncStatusText").textContent = "Syncing...";
      const res = await fetch(syncUrl);
      if (res.ok) {
        const remote = await res.json();
        if (Array.isArray(remote.applications)) {
          state = {
            stages: Array.isArray(remote.stages) && remote.stages.length ? remote.stages : [...DEFAULT_STAGES],
            profile: { ...DEFAULT_PROFILE, ...(remote.profile || {}) },
            applications: remote.applications
          };
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
          updateSyncBadge();
          renderAll();
          return;
        }
      }
    } catch {
      // Fall back to localStorage
    }
  }

  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      state = {
        stages: Array.isArray(parsed.stages) && parsed.stages.length ? parsed.stages : [...DEFAULT_STAGES],
        profile: { ...DEFAULT_PROFILE, ...(parsed.profile || {}) },
        applications: Array.isArray(parsed.applications) ? parsed.applications : []
      };
      updateSyncBadge();
      renderAll();
      return;
    } catch {
      // Fall through to data.json
    }
  }

  await seedFromDataJson(false);
}

async function seedFromDataJson(notify = true) {
  try {
    const res = await fetch("./data.json", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      state = {
        stages: Array.isArray(data.stages) && data.stages.length ? data.stages : [...DEFAULT_STAGES],
        profile: { ...DEFAULT_PROFILE, ...(data.profile || {}) },
        applications: Array.isArray(data.applications) ? data.applications : []
      };
      await saveState(false);
      renderAll();
      if (notify) showToast("Reloaded from data.json");
    }
  } catch {
    renderAll();
  }
}

async function saveState(pushRemote = true) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  const syncUrl = getSyncUrl();
  if (!pushRemote || !syncUrl) {
    updateSyncBadge();
    return;
  }

  $("syncStatusText").textContent = "Syncing to Google Sheets...";
  try {
    const res = await fetch(syncUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(state)
    });
    if (res.ok) {
      $("syncStatusText").textContent = "Synced with Google Sheets";
    } else {
      $("syncStatusText").textContent = "Sync failed (saved locally)";
    }
  } catch {
    $("syncStatusText").textContent = "Sync offline (saved locally)";
  }
}

function updateSyncBadge() {
  const syncUrl = getSyncUrl();
  $("syncStatusText").textContent = syncUrl ? "Synced with Google Sheets" : "Local Storage + data.json";
}

function getAllTags() {
  const counts = new Map();
  for (const app of state.applications) {
    for (const t of app.tags || []) {
      const clean = t.trim();
      if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
}

function getFilteredApplications() {
  const q = $("searchInput").value.trim().toLowerCase();
  const status = getCustomSelectValue($("filterStatus"));
  const location = getCustomSelectValue($("filterLocation"));
  const workMode = getCustomSelectValue($("filterWorkMode"));
  const referral = getCustomSelectValue($("filterReferral"));

  return state.applications.filter((app) => {
    if (dueOnlyFilter && !isFollowUpUrgent(app)) return false;
    if (status && app.status !== status) return false;
    if (location && (app.location || "") !== location) return false;
    if (workMode && app.workMode !== workMode) return false;
    if (referral && app.referralStatus !== referral) return false;

    if (q) {
      const haystack = [
        app.id,
        app.portalId,
        app.company,
        app.role,
        app.location,
        app.hrContact,
        app.referrerContact,
        app.notes,
        ...(app.tags || [])
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

function populateDropdowns() {
  const prevStatus = getCustomSelectValue($("filterStatus"));
  initCustomSelect(
    $("filterStatus"),
    [{ label: "All Stages", value: "" }, ...state.stages.map((s) => ({ label: s, value: s }))],
    state.stages.includes(prevStatus) ? prevStatus : "",
    () => renderTracker()
  );

  const locations = [...new Set(state.applications.map((a) => a.location).filter(Boolean))].sort();
  const prevLoc = getCustomSelectValue($("filterLocation"));
  initCustomSelect(
    $("filterLocation"),
    [{ label: "All Locations", value: "" }, ...locations.map((l) => ({ label: l, value: l }))],
    locations.includes(prevLoc) ? prevLoc : "",
    () => renderTracker()
  );

  const prevMode = getCustomSelectValue($("filterWorkMode"));
  initCustomSelect(
    $("filterWorkMode"),
    [
      { label: "All Modes", value: "" },
      { label: "Remote", value: "Remote" },
      { label: "Hybrid", value: "Hybrid" },
      { label: "Onsite", value: "Onsite" }
    ],
    prevMode || "",
    () => renderTracker()
  );

  const prevRef = getCustomSelectValue($("filterReferral"));
  initCustomSelect(
    $("filterReferral"),
    [
      { label: "All Referrals", value: "" },
      { label: "Referred", value: "Referred" },
      { label: "Requested", value: "Requested" },
      { label: "N/A", value: "N/A" }
    ],
    prevRef || "",
    () => renderTracker()
  );
}

function renderFollowUpNotification() {
  const urgent = state.applications.filter(isFollowUpUrgent);
  const banner = $("followupAlert");
  if (!urgent.length || alertDismissed) {
    banner.classList.add("hidden");
    return;
  }
  const names = urgent.slice(0, 3).map((a) => `${a.id} (${a.company})`).join(", ");
  const extra = urgent.length > 3 ? ` +${urgent.length - 3} more` : "";
  $("followupAlertText").textContent = `${urgent.length} follow-up${urgent.length > 1 ? "s" : ""} due in < 3 days or overdue: ${names}${extra}`;
  banner.classList.remove("hidden");
}

function renderTrackerProfileCard() {
  const p = state.profile || DEFAULT_PROFILE;
  const box = $("trackerProfileCard");
  if (!box) return;

  const hasCurrent = p.currentRole || p.currentCompany || p.currentCtc != null || p.currentLocation;
  const hasExpected = p.expectedRoles || p.expectedCompanies || p.expectedCtc != null;

  if (!hasCurrent && !hasExpected) {
    box.innerHTML = `
      <div class="tracker-profile-grid">
        <div class="tracker-profile-block">
          <span class="tracker-profile-label">Profile &amp; Target Preferences</span>
          <span class="tracker-profile-sub">Add your current role, CTC, and target companies to keep them pinned here.</span>
        </div>
      </div>
      <div class="tracker-profile-actions">
        <button type="button" class="btn btn-secondary btn-xs" id="trackerEditProfileBtn">Add Profile</button>
      </div>
    `;
  } else {
    const curTitle = [p.currentRole, p.currentCompany ? `at ${p.currentCompany}` : ""].filter(Boolean).join(" ") || "-";
    const curSub = [p.currentLocation, p.currentCtc != null ? `Current CTC: ${p.currentCtc} LPA` : ""].filter(Boolean).join(" · ") || "-";
    const expTitle = p.expectedRoles || "-";
    const expSub = [
      p.expectedCompanies ? `Companies: ${p.expectedCompanies}` : "",
      p.expectedCtc != null ? `Target CTC: ${p.expectedCtc} LPA` : ""
    ].filter(Boolean).join(" · ") || "-";

    box.innerHTML = `
      <div class="tracker-profile-grid">
        <div class="tracker-profile-block">
          <span class="tracker-profile-label">Current Role</span>
          <span class="tracker-profile-title">${escapeHtml(curTitle)}</span>
          <span class="tracker-profile-sub">${escapeHtml(curSub)}</span>
        </div>
        <div class="tracker-profile-block">
          <span class="tracker-profile-label">Expected / Targets</span>
          <span class="tracker-profile-title">${escapeHtml(expTitle)}</span>
          <span class="tracker-profile-sub">${escapeHtml(expSub)}</span>
        </div>
      </div>
      <div class="tracker-profile-actions">
        <button type="button" class="btn btn-secondary btn-xs" id="trackerEditProfileBtn">Edit Profile</button>
      </div>
    `;
  }

  $("trackerEditProfileBtn")?.addEventListener("click", () => switchView("profile"));
}

function createJobCard(app) {
  const days = daysBetween(app.dateApplied);
  const fClass = dateUrgencyClass(app.followUpDate, app.status);
  const rClass = dateUrgencyClass(app.referralFollowUp, app.status);
  const tagsHtml = (app.tags || []).map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("");

  const ctcText = [
    app.expectedCtc != null ? `Exp ${app.expectedCtc} LPA` : null,
    app.offeredCtc != null ? `Off ${app.offeredCtc} LPA` : null
  ]
    .filter(Boolean)
    .join(" / ") || "-";

  const referralText =
    app.referralStatus && app.referralStatus !== "N/A"
      ? `${app.referralStatus}${app.referrerContact ? ` (${app.referrerContact})` : ""}`
      : "N/A";

  const portalBadge = app.portalId
    ? `<button type="button" class="portal-badge" data-copy="${escapeHtml(app.portalId)}" title="Copy Portal ID">Portal: ${escapeHtml(app.portalId)}</button>`
    : `<span class="portal-badge" style="cursor:default">Portal: -</span>`;

  const card = document.createElement("article");
  card.className = "job-card";
  card.innerHTML = `
    <div class="card-top">
      <div class="id-pair">
        <span class="id-badge">${escapeHtml(app.id)}</span>
        ${portalBadge}
      </div>
      <span class="status-pill ${statusPillClass(app.status)}">${escapeHtml(app.status)}</span>
    </div>
    <div>
      <h3 class="card-title">${escapeHtml(app.role)}</h3>
      <p class="card-sub">${escapeHtml(app.company)} &middot; ${escapeHtml(app.location || "-")} (${escapeHtml(app.workMode || "-")})</p>
    </div>
    ${tagsHtml ? `<div class="tags-row">${tagsHtml}</div>` : ""}
    <div class="card-meta">
      <div class="meta-item">
        <span class="meta-label">Applied / Pending</span>
        <span class="meta-val">${escapeHtml(app.dateApplied || "-")}${days !== null ? ` (${days}d)` : ""}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">CTC</span>
        <span class="meta-val">${escapeHtml(ctcText)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">HR Contact</span>
        <span class="meta-val">${escapeHtml(app.hrContact || "-")}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">HR Follow-Up</span>
        <span class="meta-val ${fClass}">${escapeHtml(app.followUpDate || "-")}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">Referral</span>
        <span class="meta-val">${escapeHtml(referralText)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">Referral Follow-Up</span>
        <span class="meta-val ${rClass}">${escapeHtml(app.referralFollowUp || "-")}</span>
      </div>
      ${app.notes ? `<div class="meta-item full"><span class="meta-label">Notes</span><span class="meta-val" title="${escapeHtml(app.notes)}">${escapeHtml(app.notes)}</span></div>` : ""}
    </div>
    <div class="card-actions">
      ${app.jobUrl ? `<a class="btn btn-secondary btn-xs" href="${escapeHtml(app.jobUrl)}" target="_blank" rel="noopener noreferrer">Link</a>` : ""}
      <button type="button" class="btn btn-secondary btn-xs" data-edit-id="${escapeHtml(app.id)}">Edit</button>
    </div>
  `;
  return card;
}

function renderTracker() {
  const list = getFilteredApplications();
  const hasFilters =
    dueOnlyFilter ||
    $("searchInput").value ||
    getCustomSelectValue($("filterStatus")) ||
    getCustomSelectValue($("filterLocation")) ||
    getCustomSelectValue($("filterWorkMode")) ||
    getCustomSelectValue($("filterReferral"));

  $("resultsCount").textContent = `${list.length} of ${state.applications.length} application${state.applications.length === 1 ? "" : "s"}${dueOnlyFilter ? " (Due Follow-Ups)" : ""}`;
  $("clearFiltersBtn").classList.toggle("hidden", !hasFilters);

  const isEmpty = list.length === 0;
  $("emptyState").classList.toggle("hidden", !isEmpty);
  $("tableWrap").classList.toggle("hidden", isEmpty);

  if (isEmpty) {
    $("tableBody").innerHTML = "";
    return;
  }

  $("tableBody").innerHTML = list
    .map((app) => {
      const days = daysBetween(app.dateApplied);
      const fClass = dateUrgencyClass(app.followUpDate, app.status);
      const rClass = dateUrgencyClass(app.referralFollowUp, app.status);
      const ctc = `${app.expectedCtc ?? "-"} / ${app.offeredCtc ?? "-"}`;
      const tagsHtml = (app.tags || [])
        .slice(0, 3)
        .map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`)
        .join("");
      const portalCell = app.portalId
        ? `<button type="button" class="portal-badge" data-copy="${escapeHtml(app.portalId)}">${escapeHtml(app.portalId)}</button>`
        : "-";
      const refText =
        app.referralStatus && app.referralStatus !== "N/A"
          ? `${app.referralStatus}${app.referrerContact ? ` (${app.referrerContact})` : ""}`
          : "N/A";

      return `
        <tr>
          <td class="mono"><span class="id-badge">${escapeHtml(app.id)}</span></td>
          <td>${portalCell}</td>
          <td><strong>${escapeHtml(app.company)}</strong></td>
          <td>${escapeHtml(app.role)}</td>
          <td><div class="table-tags">${tagsHtml || "-"}</div></td>
          <td>${escapeHtml(app.location || "-")} (${escapeHtml(app.workMode || "-")})</td>
          <td><div class="c-select c-select-sm" data-stage-id="${escapeHtml(app.id)}"></div></td>
          <td>${escapeHtml(refText)}</td>
          <td class="${rClass}">${escapeHtml(app.referralFollowUp || "-")}</td>
          <td>${escapeHtml(app.hrContact || "-")}</td>
          <td class="mono">${escapeHtml(ctc)}</td>
          <td class="${fClass}">${escapeHtml(app.followUpDate || "-")}</td>
          <td class="mono">${days !== null ? `${days}d` : "-"}</td>
          <td class="notes-cell" title="${escapeHtml(app.notes || "")}">${escapeHtml(app.notes || "-")}</td>
          <td>
            <div style="display:flex;gap:5px;">
              ${app.jobUrl ? `<a class="btn btn-secondary btn-xs" href="${escapeHtml(app.jobUrl)}" target="_blank" rel="noopener noreferrer">Link</a>` : ""}
              <button type="button" class="btn btn-secondary btn-xs" data-edit-id="${escapeHtml(app.id)}">Edit</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  const stageOpts = state.stages.map((s) => ({ label: s, value: s }));
  document.querySelectorAll("[data-stage-id]").forEach((el) => {
    const appId = el.dataset.stageId;
    const app = state.applications.find((a) => a.id === appId);
    if (!app) return;
    initCustomSelect(el, stageOpts, app.status, async (newStage) => {
      app.status = newStage;
      await saveState();
      renderAll();
      showToast(`${app.id} moved to ${newStage}`);
    });
  });
}

function renderStats() {
  const apps = state.applications;
  const totalApplied = apps.filter((a) => a.status !== "Saved").length;
  const activeCount = apps.filter((a) => isActiveStatus(a.status)).length;
  const r1PlusCount = apps.filter((a) => isRound1Plus(a.status)).length;
  const offersCount = apps.filter((a) => a.status === "Offer").length;
  const followUpsDue = apps.filter(isFollowUpUrgent).length;

  const expCtcList = apps.map((a) => a.expectedCtc).filter((v) => typeof v === "number" && !Number.isNaN(v));
  const avgExpCtc = expCtcList.length ? (expCtcList.reduce((a, b) => a + b, 0) / expCtcList.length).toFixed(1) : "0.0";
  const offCtcList = apps.map((a) => a.offeredCtc).filter((v) => typeof v === "number" && !Number.isNaN(v));
  const maxOfferCtc = offCtcList.length ? Math.max(...offCtcList).toFixed(1) : "0.0";
  const interviewRate = totalApplied ? ((r1PlusCount / totalApplied) * 100).toFixed(1) : "0.0";

  const kpis = [
    { label: "Total Applied", val: totalApplied, ref: "Status (excl. Saved)" },
    { label: "Active Pipeline", val: activeCount, ref: "Active Statuses" },
    { label: "Interview Rate", val: `${interviewRate}%`, ref: "Round 1+ / Applied" },
    { label: "Offers Received", val: offersCount, ref: "Status: Offer" },
    { label: "Follow-Ups Due", val: followUpsDue, ref: "Follow-Up (< 3 days)" },
    { label: "Avg Expected CTC", val: `${avgExpCtc} LPA`, ref: "Expected CTC (LPA)" },
    { label: "Highest Offer", val: `${maxOfferCtc} LPA`, ref: "Offered CTC (LPA)" }
  ];

  $("kpiGrid").innerHTML = kpis
    .map(
      (k) => `
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(k.label)}</div>
        <div class="kpi-value">${escapeHtml(k.val)}</div>
        <div class="kpi-ref">${escapeHtml(k.ref)}</div>
      </div>`
    )
    .join("");

  // 1. Stage Stats
  const totalApps = apps.length || 1;
  const stageRows = state.stages.map((stage) => {
    const count = apps.filter((a) => a.status === stage).length;
    const share = ((count / totalApps) * 100).toFixed(1);
    return { stage, count, share };
  });

  $("stageStatsBody").innerHTML = stageRows
    .map(
      (r) => `
      <tr class="stat-row-clickable" data-drill-type="status" data-drill-val="${escapeHtml(r.stage)}">
        <td>${escapeHtml(r.stage)}</td>
        <td class="num">${r.count}</td>
        <td class="num">${r.share}%</td>
      </tr>`
    )
    .join("");

  renderBarChart("stageChart", stageRows.map((r) => r.stage), stageRows.map((r) => r.count), "Applications", (label) => openDrilldown("status", label), true);

  // 2. Location Stats
  const locMap = new Map();
  for (const a of apps) {
    const loc = a.location || "Unspecified";
    if (!locMap.has(loc)) locMap.set(loc, { loc, applied: 0, r1: 0, offers: 0 });
    const entry = locMap.get(loc);
    entry.applied += 1;
    if (isRound1Plus(a.status)) entry.r1 += 1;
    if (a.status === "Offer") entry.offers += 1;
  }
  const locRows = [...locMap.values()].sort((a, b) => b.applied - a.applied);

  $("locationStatsBody").innerHTML = locRows
    .map(
      (r) => `
      <tr class="stat-row-clickable" data-drill-type="location" data-drill-val="${escapeHtml(r.loc)}">
        <td>${escapeHtml(r.loc)}</td>
        <td class="num">${r.applied}</td>
        <td class="num">${r.r1}</td>
        <td class="num">${r.offers}</td>
      </tr>`
    )
    .join("");

  renderBarChart("locationChart", locRows.map((r) => r.loc), locRows.map((r) => r.applied), "Applications", (label) => openDrilldown("location", label), false);

  // 3. Company Stats
  const compMap = new Map();
  for (const a of apps) {
    const comp = a.company || "Unknown";
    if (!compMap.has(comp)) compMap.set(comp, { comp, roles: 0, r1Sel: 0, offers: 0, rejected: 0 });
    const entry = compMap.get(comp);
    entry.roles += 1;
    if (isRound1SelectedPlus(a.status)) entry.r1Sel += 1;
    if (a.status === "Offer") entry.offers += 1;
    if ((a.status || "").toLowerCase().includes("rejected")) entry.rejected += 1;
  }
  const compRows = [...compMap.values()].sort((a, b) => b.roles - a.roles);

  $("companyStatsBody").innerHTML = compRows
    .map(
      (r) => `
      <tr class="stat-row-clickable" data-drill-type="company" data-drill-val="${escapeHtml(r.comp)}">
        <td>${escapeHtml(r.comp)}</td>
        <td class="num">${r.roles}</td>
        <td class="num">${r.r1Sel}</td>
        <td class="num">${r.offers}</td>
        <td class="num">${r.rejected}</td>
      </tr>`
    )
    .join("");

  // 4. Tech Stack Tags Stats
  const tagMap = new Map();
  for (const a of apps) {
    for (const raw of a.tags || []) {
      const tag = raw.trim();
      if (!tag) continue;
      if (!tagMap.has(tag)) tagMap.set(tag, { tag, apps: 0, r1: 0, offers: 0 });
      const entry = tagMap.get(tag);
      entry.apps += 1;
      if (isRound1Plus(a.status)) entry.r1 += 1;
      if (a.status === "Offer") entry.offers += 1;
    }
  }
  const tagRows = [...tagMap.values()].sort((a, b) => b.apps - a.apps).slice(0, 12);

  $("tagStatsBody").innerHTML = tagRows
    .map(
      (r) => `
      <tr class="stat-row-clickable" data-drill-type="tag" data-drill-val="${escapeHtml(r.tag)}">
        <td>${escapeHtml(r.tag)}</td>
        <td class="num">${r.apps}</td>
        <td class="num">${r.r1}</td>
        <td class="num">${r.offers}</td>
      </tr>`
    )
    .join("");

  renderBarChart("tagChart", tagRows.map((r) => r.tag), tagRows.map((r) => r.apps), "Applications", (label) => openDrilldown("tag", label), false);
}

function renderBarChart(canvasId, labels, values, datasetLabel, onClickLabel, horizontal) {
  if (typeof Chart === "undefined") return;
  const ctx = $(canvasId);
  if (!ctx) return;
  if (charts[canvasId]) charts[canvasId].destroy();

  const styles = getComputedStyle(document.documentElement);
  const barColor = styles.getPropertyValue("--chart-bar").trim() || "#0f172a";
  const gridColor = styles.getPropertyValue("--chart-grid").trim() || "#f1f5f9";
  const tickColor = styles.getPropertyValue("--text-subtle").trim() || "#64748b";

  charts[canvasId] = new Chart(ctx, {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: datasetLabel,
          data: values,
          backgroundColor: barColor,
          borderRadius: 4,
          maxBarThickness: 28
        }
      ]
    },
    options: {
      indexAxis: horizontal ? "y" : "x",
      responsive: true,
      maintainAspectRatio: false,
      onClick: (_, elements) => {
        if (elements.length > 0) onClickLabel(labels[elements[0].index]);
      },
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false }, ticks: { color: tickColor, precision: 0, font: { size: 11 } } },
        y: { grid: { color: gridColor }, ticks: { color: tickColor, precision: 0, font: { size: 11 } } }
      }
    }
  });
}

function openDrilldown(type, value) {
  let matched = [];
  if (type === "status") {
    matched = state.applications.filter((a) => a.status === value);
  } else if (type === "location") {
    matched = state.applications.filter((a) => (a.location || "Unspecified") === value);
  } else if (type === "company") {
    matched = state.applications.filter((a) => (a.company || "Unknown") === value);
  } else if (type === "tag") {
    matched = state.applications.filter((a) =>
      (a.tags || []).some((t) => t.trim().toLowerCase() === value.toLowerCase())
    );
  }

  const section = $("drilldownSection");
  $("drilldownTitle").textContent = `Matching Job ID Cards: ${value} (${matched.length})`;
  $("drilldownSubtitle").textContent = `Filtered by ${type} = "${value}"`;

  const container = $("drilldownCards");
  container.innerHTML = "";
  if (matched.length === 0) {
    container.innerHTML = `<p class="muted-note">No applications currently match this category.</p>`;
  } else {
    for (const app of matched) {
      container.appendChild(createJobCard(app));
    }
  }

  section.classList.remove("hidden");
  section.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderProfile() {
  const p = state.profile || DEFAULT_PROFILE;
  $("profCurrentRole").value = p.currentRole || "";
  $("profCurrentCompany").value = p.currentCompany || "";
  $("profCurrentCtc").value = p.currentCtc != null ? p.currentCtc : "";
  $("profCurrentLocation").value = p.currentLocation || "";
  $("profExpectedRoles").value = p.expectedRoles || "";
  $("profExpectedCompanies").value = p.expectedCompanies || "";
  $("profExpectedCtc").value = p.expectedCtc != null ? p.expectedCtc : "";
}

function renderTagSuggestions() {
  const existing = getAllTags();
  const box = $("tagSuggestions");
  if (!existing.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = existing
    .slice(0, 12)
    .map((t) => `<button type="button" class="tag-suggest-btn" data-add-tag="${escapeHtml(t)}">+ ${escapeHtml(t)}</button>`)
    .join("");
}

function openAppModal(id = null) {
  editingId = id;
  renderTagSuggestions();

  const app = id ? state.applications.find((a) => a.id === id) : null;
  $("appModalTitle").textContent = app ? `Edit ${app.id}` : "Add Application";
  $("deleteAppBtn").classList.toggle("hidden", !app);

  $("fieldId").value = app ? app.id : nextListId();
  $("fieldPortalId").value = app ? app.portalId || "" : "";
  $("fieldCompany").value = app ? app.company || "" : "";
  $("fieldRole").value = app ? app.role || "" : "";
  $("fieldTags").value = app ? (app.tags || []).join(", ") : "";
  $("fieldLocation").value = app ? app.location || "" : "";
  $("fieldDateApplied").value = app ? app.dateApplied || "" : todayStr();
  $("fieldReferrerContact").value = app ? app.referrerContact || "" : "";
  $("fieldReferralFollowUp").value = app ? app.referralFollowUp || "" : "";
  $("fieldHrContact").value = app ? app.hrContact || "" : "";
  $("fieldFollowUp").value = app ? app.followUpDate || "" : "";
  $("fieldExpectedCtc").value = app && app.expectedCtc != null ? app.expectedCtc : "";
  $("fieldOfferedCtc").value = app && app.offeredCtc != null ? app.offeredCtc : "";
  $("fieldJobUrl").value = app ? app.jobUrl || "" : "";
  $("fieldNotes").value = app ? app.notes || "" : "";

  initCustomSelect(
    $("fieldWorkMode"),
    [
      { label: "Hybrid", value: "Hybrid" },
      { label: "Remote", value: "Remote" },
      { label: "Onsite", value: "Onsite" }
    ],
    app ? app.workMode || "Hybrid" : "Hybrid"
  );

  initCustomSelect(
    $("fieldStatus"),
    state.stages.map((s) => ({ label: s, value: s })),
    app ? app.status || state.stages[0] : state.stages[1] || state.stages[0]
  );

  initCustomSelect(
    $("fieldPriority"),
    [
      { label: "High", value: "High" },
      { label: "Medium", value: "Medium" },
      { label: "Low", value: "Low" }
    ],
    app ? app.priority || "Medium" : "Medium"
  );

  initCustomSelect(
    $("fieldSource"),
    [
      { label: "LinkedIn", value: "LinkedIn" },
      { label: "Naukri", value: "Naukri" },
      { label: "Instahyre", value: "Instahyre" },
      { label: "Referral", value: "Referral" },
      { label: "Company Site", value: "Company Site" },
      { label: "Other", value: "Other" }
    ],
    app ? app.source || "LinkedIn" : "LinkedIn"
  );

  initCustomSelect(
    $("fieldReferralStatus"),
    [
      { label: "N/A", value: "N/A" },
      { label: "Requested", value: "Requested" },
      { label: "Referred", value: "Referred" }
    ],
    app ? app.referralStatus || "N/A" : "N/A"
  );

  $("appModal").classList.remove("hidden");
}

function closeAppModal() {
  $("appModal").classList.add("hidden");
  editingId = null;
}

async function handleAppSubmit(e) {
  e.preventDefault();
  const tags = $("fieldTags")
    .value.split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  const expVal = $("fieldExpectedCtc").value.trim();
  const offVal = $("fieldOfferedCtc").value.trim();

  const record = {
    id: $("fieldId").value.trim(),
    portalId: $("fieldPortalId").value.trim(),
    company: $("fieldCompany").value.trim(),
    role: $("fieldRole").value.trim(),
    tags,
    location: $("fieldLocation").value.trim(),
    workMode: getCustomSelectValue($("fieldWorkMode")),
    source: getCustomSelectValue($("fieldSource")),
    referralStatus: getCustomSelectValue($("fieldReferralStatus")),
    referrerContact: $("fieldReferrerContact").value.trim(),
    referralFollowUp: $("fieldReferralFollowUp").value,
    dateApplied: $("fieldDateApplied").value,
    status: getCustomSelectValue($("fieldStatus")),
    priority: getCustomSelectValue($("fieldPriority")),
    expectedCtc: expVal ? Number(expVal) : null,
    offeredCtc: offVal ? Number(offVal) : null,
    hrContact: $("fieldHrContact").value.trim(),
    followUpDate: $("fieldFollowUp").value,
    jobUrl: $("fieldJobUrl").value.trim(),
    notes: $("fieldNotes").value.trim()
  };

  if (editingId) {
    const idx = state.applications.findIndex((a) => a.id === editingId);
    if (idx !== -1) state.applications[idx] = record;
    showToast(`Updated ${record.id}`);
  } else {
    state.applications.unshift(record);
    showToast(`Added ${record.id}`);
  }

  closeAppModal();
  renderAll();
  await saveState(true);
}

function renderStagesModal() {
  $("stagesList").innerHTML = state.stages
    .map(
      (s, i) => `
      <li class="stage-item">
        <span>${escapeHtml(s)}</span>
        <div class="stage-item-actions">
          <button type="button" class="btn btn-secondary btn-xs" data-stage-up="${i}" ${i === 0 ? "disabled" : ""}>Up</button>
          <button type="button" class="btn btn-secondary btn-xs" data-stage-down="${i}" ${i === state.stages.length - 1 ? "disabled" : ""}>Down</button>
          <button type="button" class="btn btn-danger btn-xs" data-stage-del="${i}">Remove</button>
        </div>
      </li>`
    )
    .join("");
}

function switchView(view) {
  currentView = view;
  document.querySelectorAll(".view").forEach((el) => el.classList.remove("active"));
  $(`view-${view}`).classList.add("active");

  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === view);
  });

  if (view === "stats") renderStats();
  if (view === "profile") renderProfile();
}

function renderAll() {
  populateDropdowns();
  renderFollowUpNotification();
  renderTrackerProfileCard();
  renderTracker();
  renderProfile();
  if (currentView === "stats") renderStats();
}

function exportJsonFile() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "data.json";
  a.click();
  URL.revokeObjectURL(a.href);
  showToast("Exported data.json");
}

function exportCsvFile() {
  const headers = [
    "List ID", "Portal ID", "Company", "Role Name", "Tags", "Location",
    "Work Mode", "Source", "Referral Status", "Referrer Contact", "Referral Follow-Up",
    "Date Applied", "Status", "Priority", "Expected CTC", "Offered CTC",
    "HR Contact", "Follow-Up Date", "Job URL", "Notes"
  ];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = state.applications.map((a) =>
    [
      a.id, a.portalId, a.company, a.role, (a.tags || []).join("; "), a.location,
      a.workMode, a.source, a.referralStatus, a.referrerContact, a.referralFollowUp,
      a.dateApplied, a.status, a.priority, a.expectedCtc ?? "", a.offeredCtc ?? "",
      a.hrContact, a.followUpDate, a.jobUrl, a.notes
    ]
      .map(esc)
      .join(",")
  );
  const csv = [headers.map(esc).join(","), ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "job_applications.csv";
  a.click();
  URL.revokeObjectURL(a.href);
  showToast("Exported job_applications.csv");
}

document.addEventListener("DOMContentLoaded", () => {
  applyTheme(localStorage.getItem(THEME_KEY) || "light");

  $("themeToggleBtn").addEventListener("click", toggleTheme);
  $("mobileThemeBtn").addEventListener("click", toggleTheme);

  document.addEventListener("click", () => closeAllSelects());
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllSelects();
  });

  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  $("searchInput").addEventListener("input", renderTracker);

  $("viewDueAppsBtn").addEventListener("click", () => {
    dueOnlyFilter = true;
    switchView("tracker");
    renderTracker();
  });

  $("dismissAlertBtn").addEventListener("click", () => {
    alertDismissed = true;
    $("followupAlert").classList.add("hidden");
  });

  $("clearFiltersBtn").addEventListener("click", () => {
    dueOnlyFilter = false;
    $("searchInput").value = "";
    setCustomSelectValue($("filterStatus"), "");
    setCustomSelectValue($("filterLocation"), "");
    setCustomSelectValue($("filterWorkMode"), "");
    setCustomSelectValue($("filterReferral"), "");
    renderTracker();
  });

  // Profile form
  $("profileForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const curCtc = $("profCurrentCtc").value.trim();
    const expCtc = $("profExpectedCtc").value.trim();
    state.profile = {
      currentRole: $("profCurrentRole").value.trim(),
      currentCompany: $("profCurrentCompany").value.trim(),
      currentCtc: curCtc ? Number(curCtc) : null,
      currentLocation: $("profCurrentLocation").value.trim(),
      expectedRoles: $("profExpectedRoles").value.trim(),
      expectedCompanies: $("profExpectedCompanies").value.trim(),
      expectedCtc: expCtc ? Number(expCtc) : null
    };
    $("profileSavedNote").textContent = "Saved";
    renderTrackerProfileCard();
    showToast("Profile & targets saved");
    await saveState(true);
  });

  // Add / Edit Modal
  $("openAddBtn").addEventListener("click", () => openAppModal());
  $("mobileAddBtn").addEventListener("click", () => openAppModal());
  $("closeAppModalBtn").addEventListener("click", closeAppModal);
  $("cancelAppBtn").addEventListener("click", closeAppModal);
  $("appForm").addEventListener("submit", handleAppSubmit);

  $("deleteAppBtn").addEventListener("click", async () => {
    if (!editingId) return;
    state.applications = state.applications.filter((a) => a.id !== editingId);
    closeAppModal();
    renderAll();
    showToast("Application deleted");
    await saveState(true);
  });

  $("tagSuggestions").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-add-tag]");
    if (!btn) return;
    const tag = btn.dataset.addTag;
    const current = $("fieldTags")
      .value.split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    if (!current.some((t) => t.toLowerCase() === tag.toLowerCase())) {
      current.push(tag);
      $("fieldTags").value = current.join(", ");
    }
  });

  document.addEventListener("click", (e) => {
    const copyBtn = e.target.closest("[data-copy]");
    if (copyBtn) {
      navigator.clipboard?.writeText(copyBtn.dataset.copy).catch(() => {});
      showToast(`Copied ${copyBtn.dataset.copy}`);
      return;
    }

    const editBtn = e.target.closest("[data-edit-id]");
    if (editBtn) {
      openAppModal(editBtn.dataset.editId);
      return;
    }

    const drillRow = e.target.closest("[data-drill-type]");
    if (drillRow) {
      openDrilldown(drillRow.dataset.drillType, drillRow.dataset.drillVal);
    }
  });

  $("closeDrilldownBtn").addEventListener("click", () => {
    $("drilldownSection").classList.add("hidden");
  });

  // Stages Modal
  const openStages = () => {
    renderStagesModal();
    $("stagesModal").classList.remove("hidden");
  };
  $("openStagesBtn").addEventListener("click", openStages);
  $("openStagesFromSyncBtn").addEventListener("click", () => {
    $("dataModal").classList.add("hidden");
    openStages();
  });
  $("closeStagesBtn").addEventListener("click", () => $("stagesModal").classList.add("hidden"));

  $("addStageBtn").addEventListener("click", async () => {
    const val = $("newStageInput").value.trim();
    if (!val) return;
    if (!state.stages.includes(val)) {
      state.stages.push(val);
      renderStagesModal();
      renderAll();
      showToast(`Added stage: ${val}`);
      await saveState(true);
    }
    $("newStageInput").value = "";
  });

  $("stagesList").addEventListener("click", async (e) => {
    const up = e.target.closest("[data-stage-up]");
    const down = e.target.closest("[data-stage-down]");
    const del = e.target.closest("[data-stage-del]");
    if (up) {
      const i = Number(up.dataset.stageUp);
      [state.stages[i - 1], state.stages[i]] = [state.stages[i], state.stages[i - 1]];
    } else if (down) {
      const i = Number(down.dataset.stageDown);
      [state.stages[i + 1], state.stages[i]] = [state.stages[i], state.stages[i + 1]];
    } else if (del) {
      const i = Number(del.dataset.stageDel);
      if (state.stages.length > 1) state.stages.splice(i, 1);
    } else {
      return;
    }
    renderStagesModal();
    renderAll();
    await saveState(true);
  });

  // Data & Sync Modal
  const openData = () => {
    $("syncUrlInput").value = getSyncUrl();
    $("dataModal").classList.remove("hidden");
  };
  $("openDataBtn").addEventListener("click", openData);
  $("mobileDataBtn").addEventListener("click", openData);
  $("closeDataBtn").addEventListener("click", () => $("dataModal").classList.add("hidden"));

  $("exportJsonBtn").addEventListener("click", exportJsonFile);
  $("exportCsvBtn").addEventListener("click", exportCsvFile);

  $("importJsonInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (Array.isArray(parsed.applications)) {
          state = {
            stages: Array.isArray(parsed.stages) && parsed.stages.length ? parsed.stages : [...DEFAULT_STAGES],
            profile: { ...DEFAULT_PROFILE, ...(parsed.profile || {}) },
            applications: parsed.applications
          };
          renderAll();
          $("dataModal").classList.add("hidden");
          showToast("Imported JSON successfully");
          await saveState(true);
        }
      } catch {
        showToast("Invalid JSON file");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  $("saveSyncUrlBtn").addEventListener("click", async () => {
    const url = $("syncUrlInput").value.trim();
    if (!url) return;
    localStorage.setItem(SYNC_URL_KEY, url);
    await loadInitialData();
    $("dataModal").classList.add("hidden");
    showToast("Sync URL saved");
  });

  $("clearSyncUrlBtn").addEventListener("click", () => {
    localStorage.removeItem(SYNC_URL_KEY);
    $("syncUrlInput").value = "";
    updateSyncBadge();
    showToast("Disconnected Google Sheets sync");
  });

  $("resetSampleBtn").addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    seedFromDataJson(true);
    $("dataModal").classList.add("hidden");
  });

  loadInitialData();
});
