/* ==========================================================================
   Agent: review jobs, replies and run logs written by the AI agent into the
   Agent_Jobs / Agent_Inbox / Agent_Runs tabs of the Google Sheet.
   Data is fetched only when the user presses Sync on the Agent page.
   The app never edits agent-owned columns; it only writes review fields
   (Review Status, Tracker ID, Reviewed At, Matched Tracker ID) by row key.
   ========================================================================== */
const AGENT_CACHE_KEY = "job_tracker_agent_cache";
const AGENT_PENDING_KEY = "job_tracker_agent_pending";
const AGENT_RUN_DAYS = 60;

const AGENT_JOB_MAP = {
  "Job Key": "key", "Discovered At": "discoveredAt", "Platform": "platform", "External Job ID": "externalId",
  "Company": "company", "Role": "role", "Location": "location", "Work Mode": "workMode",
  "Employment Type": "employmentType", "Experience Required": "experience", "Tech Stack": "techStack",
  "Listed CTC": "listedCtc", "Expected CTC Min": "ctcMin", "Expected CTC Max": "ctcMax", "CTC Unit": "ctcUnit",
  "CTC Basis": "ctcBasis", "CTC Sources": "ctcSources", "CTC Confidence": "ctcConfidence", "CTC Notes": "ctcNotes",
  "Posted Date": "postedDate", "Apply Deadline": "deadline", "Job URL": "jobUrl", "JD Summary": "jdSummary",
  "JD Text": "jdText", "HR Name": "hrName", "HR Email": "hrEmail", "HR LinkedIn": "hrLinkedin",
  "HR Phone": "hrPhone", "Match Score": "matchScore", "Match Reasons": "matchReasons",
  "Review Status": "reviewStatus", "Tracker ID": "trackerId", "Reviewed At": "reviewedAt"
};
const AGENT_INBOX_MAP = {
  "Event Key": "key", "Received At": "receivedAt", "Source": "source", "Channel": "channel",
  "Sender Name": "senderName", "Sender Email": "senderEmail", "Sender Profile": "senderProfile",
  "Company": "company", "Role": "role", "Subject": "subject", "Message Summary": "summary",
  "Category": "category", "Suggested Stage": "suggestedStage", "Action Required": "actionRequired",
  "Action Date": "actionDate", "Matched Tracker ID": "matchedTrackerId", "Matched Job Key": "matchedJobKey",
  "Match Confidence": "matchConfidence", "Message Link": "messageLink", "Review Status": "reviewStatus",
  "Reviewed At": "reviewedAt"
};
const AGENT_RUN_MAP = {
  "Run ID": "id", "Started At": "startedAt", "Ended At": "endedAt", "Task": "task", "Status": "status",
  "Sources Checked": "sources", "Items Found": "found", "New Rows Added": "added",
  "Duplicates Skipped": "duplicates", "Errors": "errors", "Summary": "summary"
};

const agentUi = {
  tab: "jobs",
  syncing: false,
  openJobs: new Set(),
  jobStatus: "open",
  jobPlatform: "",
  jobSort: "newest",
  replyStatus: "open",
  replySource: "",
  runTask: "",
  runStatus: "",
  initialized: false
};

let agentData = readAgentCache();

/* ---------- Storage ---------- */
function readAgentCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(AGENT_CACHE_KEY) || "null");
    if (raw && typeof raw === "object") {
      return {
        jobs: Array.isArray(raw.jobs) ? raw.jobs : [],
        inbox: Array.isArray(raw.inbox) ? raw.inbox : [],
        runs: Array.isArray(raw.runs) ? raw.runs : [],
        syncedAt: raw.syncedAt || null
      };
    }
  } catch {}
  return { jobs: [], inbox: [], runs: [], syncedAt: null };
}

function saveAgentCache() {
  try {
    localStorage.setItem(AGENT_CACHE_KEY, JSON.stringify(agentData));
  } catch {
    showToast("Browser storage is full; agent data not cached", "err");
  }
}

function readPendingMarks() {
  try {
    const v = JSON.parse(localStorage.getItem(AGENT_PENDING_KEY) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function writePendingMarks(list) {
  if (list.length) localStorage.setItem(AGENT_PENDING_KEY, JSON.stringify(list));
  else localStorage.removeItem(AGENT_PENDING_KEY);
}

/* ---------- Normalizing ---------- */
function mapRow(row, map) {
  const out = {};
  for (const [header, key] of Object.entries(map)) {
    const v = row ? row[header] : "";
    out[key] = v == null ? "" : typeof v === "number" ? v : String(v).trim();
  }
  return out;
}

function normReview(v) {
  const k = String(v || "").trim().toLowerCase();
  if (k === "shortlisted") return "Shortlisted";
  if (k === "applied" || k === "added") return "Applied";
  if (k === "dismissed") return "Dismissed";
  return "New";
}

function normalizeAgentJob(row) {
  const j = mapRow(row, AGENT_JOB_MAP);
  j.reviewStatus = normReview(j.reviewStatus);
  j.ctcMin = parseNum(j.ctcMin);
  j.ctcMax = parseNum(j.ctcMax);
  j.matchScore = parseNum(j.matchScore);
  j.ctcConfidence = ["High", "Medium", "Low"].find((c) => c.toLowerCase() === String(j.ctcConfidence).toLowerCase()) || (j.ctcMin != null || j.ctcMax != null ? "Low" : "");
  return j;
}

function normalizeAgentReply(row) {
  const r = mapRow(row, AGENT_INBOX_MAP);
  r.reviewStatus = normReview(r.reviewStatus);
  return r;
}

function normalizeAgentRun(row) {
  const r = mapRow(row, AGENT_RUN_MAP);
  ["found", "added", "duplicates"].forEach((k) => (r[k] = parseNum(r[k])));
  const s = String(r.status).toLowerCase();
  r.status = s.startsWith("succ") ? "Success" : s.startsWith("part") ? "Partial" : s.startsWith("fail") ? "Failed" : r.status || "Unknown";
  return r;
}

/* ---------- Dates ---------- */
function parseAgentDate(v) {
  const s = String(v || "").trim();
  if (!s) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00` : s.replace(" ", "T"));
  return isNaN(d.getTime()) ? null : d;
}

function agentDatePart(v) {
  const d = parseAgentDate(v);
  return d ? ymd(d) : "";
}

function agentTimePart(v) {
  const m = /(\d{1,2}):(\d{2})/.exec(String(v || ""));
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : "";
}

function timeAgo(iso) {
  const d = parseAgentDate(iso);
  if (!d) return "never";
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

function fmtAgentDateTime(v) {
  const d = parseAgentDate(v);
  if (!d) return escapeHtml(v || "");
  const date = d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const t = agentTimePart(v);
  return escapeHtml(t ? `${date}, ${t}` : date);
}

/* ---------- CTC ---------- */
function parseListedCtc(text) {
  const nums = String(text || "").replace(/,/g, "").match(/\d+(\.\d+)?/g);
  if (!nums) return null;
  let vals = nums.map(Number).filter((n) => n > 0);
  if (!vals.length) return null;
  // Rupee amounts like 1200000 -> 12 LPA
  vals = vals.map((n) => (n >= 10000 ? n / 100000 : n));
  return { min: Math.min(...vals), max: Math.max(...vals) };
}

function jobCtc(job) {
  const listed = parseListedCtc(job.listedCtc);
  if (job.listedCtc && listed) return { ...listed, kind: "listed" };
  if (job.ctcMin != null || job.ctcMax != null) {
    const min = job.ctcMin ?? job.ctcMax;
    const max = job.ctcMax ?? job.ctcMin;
    return { min: Math.min(min, max), max: Math.max(min, max), kind: "estimate" };
  }
  return null;
}

function fmtRange(min, max) {
  const f = (n) => (Math.round(n * 10) / 10).toString();
  return min === max ? `${f(min)} LPA` : `${f(min)}–${f(max)} LPA`;
}

function ctcBadge(job) {
  const c = jobCtc(job);
  if (!c) return `<span class="badge tone-muted">CTC unknown</span>`;
  if (c.kind === "listed") return `<span class="badge tone-ok" title="Listed on the posting">${escapeHtml(fmtRange(c.min, c.max))}</span>`;
  const conf = job.ctcConfidence || "Low";
  return `<span class="badge tone-neutral ctc-est" title="Agent estimate · ${escapeHtml(conf)} confidence"><span class="conf-dot" data-conf="${escapeHtml(conf.toLowerCase())}"></span>~${escapeHtml(fmtRange(c.min, c.max))}</span>`;
}

/* ---------- Network ---------- */
function agentUrl() {
  const u = new URL(getSyncUrl());
  const token = getSyncToken();
  if (token) u.searchParams.set("token", token);
  u.searchParams.set("action", "agent");
  u.searchParams.set("_", String(Date.now()));
  return u.toString();
}

async function postAgentMark(mark) {
  const payload = { action: "markAgentRow", sheet: mark.sheet, key: mark.key, fields: mark.fields };
  const token = getSyncToken();
  if (token) payload.token = token;
  const res = await fetch(getSyncUrl(), {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (body.status !== "success") throw new Error(body.message || "Sheet returned an error");
}

/** Queue a review-field update and try to send it now. Failed sends are retried on the next Sync. */
async function markAgentRow(sheet, key, fields) {
  const list = readPendingMarks().filter((m) => !(m.sheet === sheet && m.key === key));
  const prev = readPendingMarks().find((m) => m.sheet === sheet && m.key === key);
  const mark = { sheet, key, fields: { ...(prev ? prev.fields : {}), ...fields } };
  list.push(mark);
  writePendingMarks(list);
  if (!getSyncUrl() || !isValidSyncUrl(getSyncUrl())) return false;
  try {
    await postAgentMark(mark);
    writePendingMarks(readPendingMarks().filter((m) => !(m.sheet === sheet && m.key === key)));
    return true;
  } catch (err) {
    console.warn("Agent row update failed:", err);
    showToast("Saved here; the Sheet will be updated on next Sync", "err");
    renderAgentStrip();
    return false;
  }
}

async function flushPendingMarks() {
  const remaining = [];
  for (const m of readPendingMarks()) {
    try {
      await postAgentMark(m);
    } catch (err) {
      console.warn("Pending agent update failed:", err);
      remaining.push(m);
    }
  }
  writePendingMarks(remaining);
  return remaining.length;
}

/** Re-applies queued review changes on top of freshly fetched rows so nothing flips back. */
function applyPendingToData() {
  for (const m of readPendingMarks()) {
    const list = m.sheet === "Agent_Jobs" ? agentData.jobs : m.sheet === "Agent_Inbox" ? agentData.inbox : null;
    const item = list && list.find((x) => x.key === m.key);
    if (!item) continue;
    const map = m.sheet === "Agent_Jobs" ? AGENT_JOB_MAP : AGENT_INBOX_MAP;
    for (const [h, v] of Object.entries(m.fields)) {
      const k = map[h];
      if (k) item[k] = k === "reviewStatus" ? normReview(v) : v;
    }
  }
}

async function syncAgent() {
  if (agentUi.syncing) return;
  const url = getSyncUrl();
  if (!url || !isValidSyncUrl(url)) {
    showToast("Connect Google Sheets first (Sync button in the header)", "err");
    openModal("dataModal");
    return;
  }
  agentUi.syncing = true;
  renderAgentStrip();
  try {
    const left = await flushPendingMarks();
    const res = await fetch(agentUrl(), { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let body;
    try {
      body = await res.json();
    } catch {
      throw new Error("Response was not JSON. Check the /exec URL and access.");
    }
    if (body.status !== "success") throw new Error(body.message || "Sheet returned an error");
    if (!body.agentApi) throw new Error("Apps Script is out of date. Paste the new Code.gs and redeploy a new version.");
    agentData = {
      jobs: (body.jobs || []).map(normalizeAgentJob).filter((j) => j.key || j.company || j.role),
      inbox: (body.inbox || []).map(normalizeAgentReply).filter((r) => r.key || r.subject || r.summary),
      runs: (body.runs || []).map(normalizeAgentRun),
      syncedAt: new Date().toISOString()
    };
    applyPendingToData();
    saveAgentCache();
    showToast(left ? `Synced · ${left} review change(s) still waiting` : "Agent data synced", left ? "err" : "ok");
  } catch (err) {
    showToast(`Agent sync failed: ${err.message}`, "err");
  } finally {
    agentUi.syncing = false;
    renderAgent();
  }
}

/* ---------- Helpers ---------- */
function nowStamp() {
  const d = new Date();
  return `${ymd(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function splitList(v) {
  return String(v || "")
    .split(/[,;|\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function mapSource(platform) {
  const p = String(platform || "").trim().toLowerCase();
  if (!p) return "Other";
  const exact = SOURCES.find((s) => s.toLowerCase() === p);
  if (exact) return exact;
  if (p.includes("linkedin")) return "LinkedIn";
  if (p.includes("naukri")) return "Naukri";
  if (p.includes("instahyre")) return "Instahyre";
  if (p.includes("career") || p.includes("company")) return "Company Site";
  return "Other";
}

function mapWorkMode(v) {
  const p = String(v || "").toLowerCase();
  if (p.includes("remote")) return "Remote";
  if (p.includes("hybrid")) return "Hybrid";
  if (p.includes("onsite") || p.includes("on-site") || p.includes("office")) return "Onsite";
  return "Hybrid";
}

function appliedStage() {
  return state.stages.find((s) => statusKey(s) === "applied") || state.stages.find((s) => !isSavedStatus(s)) || "Applied";
}

function deadlineBadge(job) {
  const d = agentDatePart(job.deadline);
  if (!d) return "";
  const diff = dayDiff(d);
  if (diff < 0) return `<span class="badge tone-muted">Deadline passed</span>`;
  if (diff === 0) return `<span class="badge tone-err">Closes today</span>`;
  if (diff <= 3) return `<span class="badge tone-warn">Closes in ${diff}d</span>`;
  return `<span class="badge tone-neutral">Closes ${escapeHtml(fmtDate(d))}</span>`;
}

function reviewBadge(status) {
  const tone = { New: "accent", Shortlisted: "warn", Applied: "ok", Dismissed: "muted" }[status] || "neutral";
  return `<span class="badge tone-${tone}">${escapeHtml(status)}</span>`;
}

function findApp(id) {
  return id ? state.applications.find((a) => a.id === String(id).trim()) : null;
}

/* ---------- Actions: jobs ---------- */
async function markJobApplied(key) {
  const job = agentData.jobs.find((j) => j.key === key);
  if (!job) return;
  if (job.reviewStatus === "Applied" && findApp(job.trackerId)) {
    focusApplication(job.trackerId);
    return;
  }
  if (!job.company || !job.role) {
    showToast("This job has no company or role; fix it in the Sheet first", "err");
    return;
  }
  const dup = findDuplicate(job.company, job.role);
  if (dup && !window.confirm(`${dup.id} already tracks ${job.company} · ${job.role} (${dup.status}).\n\nOK = add a new application anyway\nCancel = link this job to ${dup.id} instead`)) {
    job.reviewStatus = "Applied";
    job.trackerId = dup.id;
    job.reviewedAt = nowStamp();
    saveAgentCache();
    renderAgent();
    showToast(`Linked to ${dup.id}`, "ok");
    await markAgentRow("Agent_Jobs", job.key, { "Review Status": "Applied", "Tracker ID": dup.id, "Reviewed At": job.reviewedAt });
    return;
  }

  const ctc = jobCtc(job);
  const noteLines = [`Added from Agent on ${todayStr()} (Job Key: ${job.key || "n/a"}, platform: ${job.platform || "n/a"}).`];
  if (ctc) {
    const label = ctc.kind === "listed" ? `Listed CTC: ${job.listedCtc}` : `Expected CTC (agent estimate): ${fmtRange(ctc.min, ctc.max)}, ${job.ctcConfidence || "Low"} confidence`;
    noteLines.push(label + (job.ctcBasis ? ` · basis: ${job.ctcBasis}` : "") + (job.ctcSources ? ` · sources: ${job.ctcSources}` : ""));
  }
  if (job.experience) noteLines.push(`Experience required: ${job.experience}`);
  if (job.matchReasons) noteLines.push(`Match: ${job.matchReasons}`);

  const record = normalizeApp({
    id: nextListId(),
    portalId: job.externalId,
    company: job.company,
    role: job.role,
    tags: splitList(job.techStack).slice(0, 12),
    location: job.location,
    workMode: mapWorkMode(job.workMode),
    source: mapSource(job.platform),
    referralStatus: "N/A",
    dateApplied: todayStr(),
    status: appliedStage(),
    priority: "Medium",
    expectedCtc: ctc ? Math.round(ctc.max * 10) / 10 : null,
    hrContact: job.hrName,
    hrEmail: isValidEmail(job.hrEmail) ? job.hrEmail : "",
    hrLinkedin: job.hrLinkedin,
    hrPhone: job.hrPhone,
    jobUrl: job.jobUrl,
    jdText: job.jdText || job.jdSummary,
    notes: noteLines.join("\n")
  });
  state.applications.unshift(record);

  job.reviewStatus = "Applied";
  job.trackerId = record.id;
  job.reviewedAt = nowStamp();
  saveAgentCache();
  renderAll();
  showToast(`Added ${record.id} as ${record.status}`, "ok", { label: "Open", onClick: () => focusApplication(record.id) });
  await saveState(true);
  await markAgentRow("Agent_Jobs", job.key, { "Review Status": "Applied", "Tracker ID": record.id, "Reviewed At": job.reviewedAt });
}

async function setJobReview(key, status) {
  const job = agentData.jobs.find((j) => j.key === key);
  if (!job) return;
  job.reviewStatus = status;
  job.reviewedAt = status === "New" ? "" : nowStamp();
  saveAgentCache();
  renderAgent();
  await markAgentRow("Agent_Jobs", key, { "Review Status": status, "Reviewed At": job.reviewedAt });
}

/* ---------- Actions: replies ---------- */
function replyLinkedApp(r) {
  return findApp(r.matchedTrackerId) || (r.matchedJobKey ? findApp((agentData.jobs.find((j) => j.key === r.matchedJobKey) || {}).trackerId) : null);
}

function isInterviewish(r) {
  return /interview|round|assessment|assignment|\boa\b|test|call/i.test(`${r.category} ${r.suggestedStage}`);
}

/** Describes what Apply Update will change, so the user can see it before clicking. */
function replyChanges(r, app) {
  const out = [];
  if (!app) return out;
  if (r.suggestedStage && state.stages.includes(r.suggestedStage) && r.suggestedStage !== app.status) out.push({ type: "stage", text: `Move to ${r.suggestedStage}` });
  const d = agentDatePart(r.actionDate);
  if (d) {
    const t = agentTimePart(r.actionDate);
    if (t && isInterviewish(r)) out.push({ type: "interview", value: `${d}T${t}`, text: `Set interview ${fmtDate(d)} ${t}` });
    else out.push({ type: "followup", value: d, text: `Set follow-up ${fmtDate(d)}` });
  }
  out.push({ type: "note", text: "Add summary to notes" });
  return out;
}

async function applyReply(key) {
  const r = agentData.inbox.find((x) => x.key === key);
  if (!r) return;
  const app = replyLinkedApp(r);
  if (!app) {
    showToast("Link this reply to an application first", "err");
    return;
  }
  const changes = replyChanges(r, app);
  for (const c of changes) {
    if (c.type === "stage") setAppStage(app, r.suggestedStage);
    if (c.type === "interview") app.interviewAt = c.value;
    if (c.type === "followup") app.followUpDate = c.value;
  }
  const line = `[${agentDatePart(r.receivedAt) || todayStr()}] ${r.source || "Agent"}${r.category ? ` · ${r.category}` : ""}: ${r.summary || r.subject || ""}`.trim();
  app.notes = app.notes ? `${app.notes}\n${line}` : line;

  r.reviewStatus = "Applied";
  r.matchedTrackerId = app.id;
  r.reviewedAt = nowStamp();
  saveAgentCache();
  renderAll();
  showToast(`Updated ${app.id}`, "ok", { label: "Open", onClick: () => focusApplication(app.id) });
  await saveState(true);
  await markAgentRow("Agent_Inbox", key, { "Review Status": "Applied", "Matched Tracker ID": app.id, "Reviewed At": r.reviewedAt });
}

async function setReplyReview(key, status) {
  const r = agentData.inbox.find((x) => x.key === key);
  if (!r) return;
  r.reviewStatus = status;
  r.reviewedAt = status === "New" ? "" : nowStamp();
  saveAgentCache();
  renderAgent();
  await markAgentRow("Agent_Inbox", key, { "Review Status": status, "Reviewed At": r.reviewedAt });
}

async function linkReply(key, appId) {
  const r = agentData.inbox.find((x) => x.key === key);
  if (!r) return;
  r.matchedTrackerId = appId;
  saveAgentCache();
  renderAgentReplies();
  await markAgentRow("Agent_Inbox", key, { "Matched Tracker ID": appId });
}

/* ---------- Rendering ---------- */
function renderAgentCounts() {
  const newJobs = agentData.jobs.filter((j) => j.reviewStatus === "New").length;
  const newReplies = agentData.inbox.filter((r) => r.reviewStatus === "New").length;
  const total = newJobs + newReplies;
  const nav = $("agentNavCount");
  if (nav) {
    nav.textContent = total > 99 ? "99+" : String(total);
    nav.classList.toggle("hidden", !total);
  }
  if ($("agentJobsCount")) $("agentJobsCount").textContent = newJobs ? String(newJobs) : "";
  if ($("agentRepliesCount")) $("agentRepliesCount").textContent = newReplies ? String(newReplies) : "";
}

function recentRuns() {
  const cutoff = Date.now() - AGENT_RUN_DAYS * 86400000;
  return agentData.runs
    .filter((r) => {
      const d = parseAgentDate(r.startedAt);
      return !d || d.getTime() >= cutoff;
    })
    .sort((a, b) => (parseAgentDate(b.startedAt)?.getTime() || 0) - (parseAgentDate(a.startedAt)?.getTime() || 0));
}

function runTone(status) {
  return { Success: "ok", Partial: "warn", Failed: "err" }[status] || "muted";
}

function renderAgentStrip() {
  const box = $("agentStrip");
  if (!box) return;
  const pending = readPendingMarks().length;
  const lastByTask = new Map();
  for (const r of recentRuns()) if (r.task && !lastByTask.has(r.task)) lastByTask.set(r.task, r);
  const chips = [...lastByTask.values()]
    .slice(0, 6)
    .map(
      (r) => `<div class="run-chip" title="${escapeHtml(r.summary || r.task)}">
        <span class="run-dot" data-tone="${runTone(r.status)}"></span>
        <span class="run-chip-task">${escapeHtml(r.task)}</span>
        <span class="run-chip-meta">${escapeHtml(timeAgo(r.startedAt))}${r.added != null ? ` · ${escapeHtml(r.added)} new` : ""}</span>
      </div>`
    )
    .join("");
  box.innerHTML = `
    <div class="agent-strip-main">
      <div>
        <div class="agent-strip-title">${icon("clock", 15)}<span>${agentData.syncedAt ? `Last synced ${escapeHtml(timeAgo(agentData.syncedAt))}` : "Not synced yet"}</span></div>
        <div class="agent-strip-sub">${agentData.jobs.length} jobs · ${agentData.inbox.length} replies · ${recentRuns().length} runs in the last ${AGENT_RUN_DAYS} days${pending ? ` · <span class="text-err">${pending} change(s) waiting to save to the Sheet</span>` : ""}</div>
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="agentSyncBtn" ${agentUi.syncing ? "disabled" : ""}>
        <svg class="i ${agentUi.syncing ? "spin" : ""}" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
        ${agentUi.syncing ? "Syncing…" : "Sync"}
      </button>
    </div>
    ${chips ? `<div class="run-chips">${chips}</div>` : ""}`;
}

function filteredJobs() {
  const q = normKey($("agentJobSearch")?.value);
  const minCtc = parseNum($("agentMinCtc")?.value);
  let list = agentData.jobs.filter((j) => {
    const st = agentUi.jobStatus;
    if (st === "open" && !(j.reviewStatus === "New" || j.reviewStatus === "Shortlisted")) return false;
    if (st !== "open" && st !== "all" && j.reviewStatus !== st) return false;
    if (agentUi.jobPlatform && j.platform !== agentUi.jobPlatform) return false;
    if (minCtc != null) {
      const c = jobCtc(j);
      if (!c || c.max < minCtc) return false;
    }
    if (q) {
      const hay = normKey([j.company, j.role, j.techStack, j.location, j.platform, j.jdSummary].join(" "));
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const time = (v) => parseAgentDate(v)?.getTime();
  const sorters = {
    newest: (a, b) => (time(b.postedDate) || time(b.discoveredAt) || 0) - (time(a.postedDate) || time(a.discoveredAt) || 0),
    deadline: (a, b) => (time(a.deadline) ?? Infinity) - (time(b.deadline) ?? Infinity),
    ctc: (a, b) => (jobCtc(b)?.max ?? -1) - (jobCtc(a)?.max ?? -1),
    match: (a, b) => (b.matchScore ?? -1) - (a.matchScore ?? -1)
  };
  return list.sort(sorters[agentUi.jobSort] || sorters.newest);
}

function jobCardHtml(j) {
  const open = agentUi.openJobs.has(j.key);
  const app = j.reviewStatus === "Applied" ? findApp(j.trackerId) : null;
  const stack = splitList(j.techStack);
  const meta = [j.location, j.workMode, j.employmentType, j.experience ? `${j.experience}` : ""].filter(Boolean);
  const posted = agentDatePart(j.postedDate);
  const hr = [j.hrName, j.hrEmail, j.hrPhone].filter(Boolean);
  const jobUrl = safeUrl(j.jobUrl);
  const hrLi = safeUrl(j.hrLinkedin);
  const k = escapeHtml(j.key);

  const actions = [];
  if (j.reviewStatus === "Applied") {
    actions.push(app
      ? `<button type="button" class="btn btn-secondary btn-sm" data-job-act="open-app" data-key="${k}">${icon("arrowRight", 14)}In tracker · ${escapeHtml(app.id)}</button>`
      : `<span class="badge tone-ok">Applied${j.trackerId ? ` · ${escapeHtml(j.trackerId)}` : ""}</span>`);
  } else if (j.reviewStatus === "Dismissed") {
    actions.push(`<button type="button" class="btn btn-secondary btn-sm" data-job-act="restore" data-key="${k}">${icon("undo", 14)}Restore</button>`);
  } else {
    actions.push(`<button type="button" class="btn btn-primary btn-sm" data-job-act="apply" data-key="${k}">${icon("check", 14)}Mark Applied</button>`);
    actions.push(j.reviewStatus === "Shortlisted"
      ? `<button type="button" class="btn btn-secondary btn-sm" data-job-act="unshortlist" data-key="${k}">${icon("bookmark", 14)}Unshortlist</button>`
      : `<button type="button" class="btn btn-secondary btn-sm" data-job-act="shortlist" data-key="${k}">${icon("bookmark", 14)}Shortlist</button>`);
    actions.push(`<button type="button" class="btn btn-secondary btn-sm" data-job-act="dismiss" data-key="${k}">${icon("x", 14)}Dismiss</button>`);
  }
  if (jobUrl) actions.push(`<a class="btn btn-secondary btn-sm" href="${escapeHtml(jobUrl)}" target="_blank" rel="noopener noreferrer">${icon("external", 14)}Open posting</a>`);

  const details = `
    <div class="agent-details ${open ? "" : "hidden"}" id="jobDetails-${k}">
      <div class="agent-detail-grid">
        <div>
          <div class="card-label">Compensation</div>
          <dl class="agent-kv">
            <div><dt>Listed</dt><dd>${escapeHtml(j.listedCtc || "Not on posting")}</dd></div>
            <div><dt>Estimate</dt><dd>${j.ctcMin != null || j.ctcMax != null ? escapeHtml(fmtRange(j.ctcMin ?? j.ctcMax, j.ctcMax ?? j.ctcMin)) : "Not found"}${j.ctcConfidence ? ` · ${escapeHtml(j.ctcConfidence)} confidence` : ""}</dd></div>
            ${j.ctcBasis ? `<div><dt>Basis</dt><dd>${escapeHtml(j.ctcBasis)}</dd></div>` : ""}
            ${j.ctcSources ? `<div><dt>Sources</dt><dd>${escapeHtml(j.ctcSources)}</dd></div>` : ""}
            ${j.ctcNotes ? `<div><dt>Notes</dt><dd>${escapeHtml(j.ctcNotes)}</dd></div>` : ""}
          </dl>
        </div>
        <div>
          <div class="card-label">Recruiter</div>
          <dl class="agent-kv">
            ${hr.length || hrLi ? `
              ${j.hrName ? `<div><dt>Name</dt><dd>${escapeHtml(j.hrName)}</dd></div>` : ""}
              ${j.hrEmail ? `<div><dt>Email</dt><dd>${escapeHtml(j.hrEmail)}</dd></div>` : ""}
              ${j.hrPhone ? `<div><dt>Phone</dt><dd>${escapeHtml(j.hrPhone)}</dd></div>` : ""}
              ${hrLi ? `<div><dt>LinkedIn</dt><dd><a href="${escapeHtml(hrLi)}" target="_blank" rel="noopener noreferrer">Profile</a></dd></div>` : ""}`
              : `<div><dt></dt><dd class="muted">Not available</dd></div>`}
          </dl>
          <div class="card-label">Meta</div>
          <dl class="agent-kv">
            ${j.platform ? `<div><dt>Platform</dt><dd>${escapeHtml(j.platform)}</dd></div>` : ""}
            ${j.externalId ? `<div><dt>Job ID</dt><dd class="mono">${escapeHtml(j.externalId)}</dd></div>` : ""}
            ${j.discoveredAt ? `<div><dt>Found</dt><dd>${fmtAgentDateTime(j.discoveredAt)}</dd></div>` : ""}
            ${j.reviewedAt ? `<div><dt>Reviewed</dt><dd>${fmtAgentDateTime(j.reviewedAt)}</dd></div>` : ""}
          </dl>
        </div>
      </div>
      ${j.matchReasons ? `<div class="card-label">Why it matches</div><p class="agent-text">${escapeHtml(j.matchReasons)}</p>` : ""}
      ${j.jdText ? `<div class="card-label">Job description</div><div class="agent-jd">${escapeHtml(j.jdText)}</div>` : ""}
    </div>`;

  return `
    <article class="agent-card ${j.reviewStatus === "Dismissed" ? "is-dim" : ""}" data-key="${k}">
      <div class="agent-card-head">
        <div class="agent-card-title">
          <h3>${escapeHtml(j.role || "Untitled role")}</h3>
          <div class="agent-card-company">${escapeHtml(j.company || "Unknown company")}${j.platform ? ` <span class="dot-sep"></span> ${escapeHtml(j.platform)}` : ""}</div>
        </div>
        <div class="agent-card-badges">
          ${j.matchScore != null ? `<span class="badge tone-accent" title="Agent match score">Match ${escapeHtml(Math.round(j.matchScore))}</span>` : ""}
          ${reviewBadge(j.reviewStatus)}
        </div>
      </div>
      <div class="agent-card-meta">
        ${ctcBadge(j)}
        ${deadlineBadge(j)}
        ${meta.map((m) => `<span class="meta-item">${escapeHtml(m)}</span>`).join("")}
        ${posted ? `<span class="meta-item">Posted ${escapeHtml(fmtDate(posted))}</span>` : ""}
      </div>
      ${stack.length ? `<div class="agent-stack">${stack.slice(0, 14).map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join("")}</div>` : ""}
      ${j.jdSummary ? `<p class="agent-summary">${escapeHtml(j.jdSummary)}</p>` : ""}
      ${details}
      <div class="agent-card-actions">
        ${actions.join("")}
        <button type="button" class="btn btn-secondary btn-sm agent-more" data-job-act="toggle" data-key="${k}" aria-expanded="${open}" aria-controls="jobDetails-${k}">
          ${icon(open ? "minus" : "plus", 14)}${open ? "Less" : "Details"}
        </button>
      </div>
    </article>`;
}

function emptyHtml(title, sub) {
  return `<div class="empty-state"><p class="empty-title">${escapeHtml(title)}</p><p class="empty-sub">${escapeHtml(sub)}</p></div>`;
}

function renderAgentJobs() {
  const list = filteredJobs();
  $("agentJobsMeta").textContent = `${list.length} of ${agentData.jobs.length} jobs`;
  if (!agentData.jobs.length) {
    $("agentJobsList").innerHTML = emptyHtml(agentData.syncedAt ? "No jobs in Agent_Jobs yet" : "No agent data yet", agentData.syncedAt ? "Jobs appear here once the agent adds rows to the Agent_Jobs tab." : "Press Sync to load jobs, replies and run logs from your Google Sheet.");
    return;
  }
  $("agentJobsList").innerHTML = list.length ? list.map(jobCardHtml).join("") : emptyHtml("No jobs match these filters", "Change the status, platform or minimum CTC.");
}

function replyCardHtml(r) {
  const app = replyLinkedApp(r);
  const k = escapeHtml(r.key);
  const link = safeUrl(r.messageLink);
  const changes = replyChanges(r, app);
  const stageInvalid = r.suggestedStage && !state.stages.includes(r.suggestedStage);
  const open = r.reviewStatus === "New";

  const actions = [];
  if (open) {
    actions.push(`<button type="button" class="btn btn-primary btn-sm" data-reply-act="apply" data-key="${k}" ${app ? "" : "disabled"}>${icon("check", 14)}Apply Update</button>`);
    actions.push(`<button type="button" class="btn btn-secondary btn-sm" data-reply-act="dismiss" data-key="${k}">${icon("x", 14)}Dismiss</button>`);
  } else {
    actions.push(`<button type="button" class="btn btn-secondary btn-sm" data-reply-act="restore" data-key="${k}">${icon("undo", 14)}Move back to New</button>`);
  }
  if (app) actions.push(`<button type="button" class="btn btn-secondary btn-sm" data-reply-act="open-app" data-key="${k}">${icon("arrowRight", 14)}${escapeHtml(app.id)}</button>`);
  if (link) actions.push(`<a class="btn btn-secondary btn-sm" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${icon("external", 14)}Open message</a>`);

  return `
    <article class="agent-card ${r.reviewStatus === "Dismissed" ? "is-dim" : ""}" data-key="${k}">
      <div class="agent-card-head">
        <div class="agent-card-title">
          <h3>${escapeHtml(r.subject || r.category || "Message")}</h3>
          <div class="agent-card-company">${escapeHtml([r.company, r.role].filter(Boolean).join(" · ") || "Company not detected")}</div>
        </div>
        <div class="agent-card-badges">
          ${r.source ? `<span class="badge tone-neutral">${escapeHtml(r.source)}</span>` : ""}
          ${r.category ? `<span class="badge tone-accent">${escapeHtml(r.category)}</span>` : ""}
          ${reviewBadge(r.reviewStatus)}
        </div>
      </div>
      <div class="agent-card-meta">
        ${r.receivedAt ? `<span class="meta-item">${icon("clock", 13)}${fmtAgentDateTime(r.receivedAt)}</span>` : ""}
        ${r.senderName || r.senderEmail ? `<span class="meta-item">From ${escapeHtml([r.senderName, r.senderEmail].filter(Boolean).join(" · "))}</span>` : ""}
        ${r.suggestedStage ? `<span class="badge tone-${statusTone(r.suggestedStage)}" title="Suggested stage">${escapeHtml(r.suggestedStage)}</span>` : ""}
        ${stageInvalid ? `<span class="badge tone-warn" title="Not one of your stages">Unknown stage</span>` : ""}
      </div>
      ${r.summary ? `<p class="agent-summary">${escapeHtml(r.summary)}</p>` : ""}
      ${r.actionRequired ? `<div class="agent-action-box">${icon("alert", 14)}<span><strong>Action:</strong> ${escapeHtml(r.actionRequired)}${r.actionDate ? ` · ${fmtAgentDateTime(r.actionDate)}` : ""}</span></div>` : ""}
      <div class="agent-link-row">
        ${app
          ? `<span class="muted">Linked to <strong class="mono">${escapeHtml(app.id)}</strong> · ${escapeHtml(app.company)} · ${escapeHtml(app.role)} (${escapeHtml(app.status)})${r.matchConfidence ? ` · ${escapeHtml(r.matchConfidence)} match` : ""}</span>`
          : `<span class="muted">${r.matchedTrackerId ? `Tracker ID ${escapeHtml(r.matchedTrackerId)} not found.` : "Not matched to an application."}</span>`}
        ${open ? `<div class="c-select c-select-sm reply-link-select" id="replyLink-${k}" data-reply-key="${k}"></div>` : ""}
      </div>
      ${open && app && changes.length ? `<div class="agent-preview">${changes.map((c) => `<span>${icon("arrowRight", 12)}${escapeHtml(c.text)}</span>`).join("")}</div>` : ""}
      <div class="agent-card-actions">${actions.join("")}</div>
    </article>`;
}

function filteredReplies() {
  return agentData.inbox
    .filter((r) => {
      const st = agentUi.replyStatus;
      if (st === "open" && r.reviewStatus !== "New") return false;
      if (st !== "open" && st !== "all" && r.reviewStatus !== st) return false;
      if (agentUi.replySource && r.source !== agentUi.replySource) return false;
      return true;
    })
    .sort((a, b) => (parseAgentDate(b.receivedAt)?.getTime() || 0) - (parseAgentDate(a.receivedAt)?.getTime() || 0));
}

function renderAgentReplies() {
  const list = filteredReplies();
  $("agentRepliesMeta").textContent = `${list.length} of ${agentData.inbox.length} replies`;
  const box = $("agentRepliesList");
  if (!agentData.inbox.length) {
    box.innerHTML = emptyHtml("No replies yet", "Gmail and LinkedIn messages the agent records in Agent_Inbox appear here.");
    return;
  }
  box.innerHTML = list.length ? list.map(replyCardHtml).join("") : emptyHtml("No replies match these filters", "Change the status or source filter.");
  const appOptions = [{ value: "", label: "Link to application…" }].concat(
    state.applications.map((a) => ({ value: a.id, label: `${a.id} · ${a.company} · ${a.role}` }))
  );
  box.querySelectorAll(".reply-link-select").forEach((el) => {
    const r = agentData.inbox.find((x) => x.key === el.dataset.replyKey);
    const current = replyLinkedApp(r);
    initCustomSelect(el, appOptions, current ? current.id : "", (v) => v && linkReply(el.dataset.replyKey, v), { ariaLabel: "Link reply to application" });
  });
}

function renderAgentRuns() {
  const all = recentRuns();
  const list = all.filter((r) => (!agentUi.runTask || r.task === agentUi.runTask) && (!agentUi.runStatus || r.status === agentUi.runStatus));
  $("agentRunsMeta").textContent = `${list.length} of ${all.length} runs · last ${AGENT_RUN_DAYS} days`;
  if (!all.length) {
    $("agentRunsBox").innerHTML = emptyHtml("No runs logged", "The agent writes one row per run to the Agent_Runs tab.");
    return;
  }
  if (!list.length) {
    $("agentRunsBox").innerHTML = emptyHtml("No runs match these filters", "Change the task or status filter.");
    return;
  }
  const num = (v) => (v == null ? "-" : escapeHtml(v));
  $("agentRunsBox").innerHTML = `
    <div class="table-wrap runs-wrap">
      <table class="runs-table">
        <thead><tr><th>Started</th><th>Task</th><th>Status</th><th class="num">Found</th><th class="num">New</th><th class="num">Dupes</th><th>Summary</th></tr></thead>
        <tbody>
          ${list
            .map(
              (r) => `<tr class="${r.status === "Failed" ? "run-failed" : ""}">
                <td data-label="Started"><span class="nowrap">${fmtAgentDateTime(r.startedAt)}</span>${r.endedAt ? `<div class="muted small">${escapeHtml(durationText(r.startedAt, r.endedAt))}</div>` : ""}</td>
                <td data-label="Task">${escapeHtml(r.task || "-")}${r.sources ? `<div class="muted small">${escapeHtml(r.sources)}</div>` : ""}</td>
                <td data-label="Status"><span class="badge tone-${runTone(r.status)}">${escapeHtml(r.status)}</span></td>
                <td data-label="Found" class="num">${num(r.found)}</td>
                <td data-label="New" class="num">${num(r.added)}</td>
                <td data-label="Dupes" class="num">${num(r.duplicates)}</td>
                <td data-label="Summary">${escapeHtml(r.summary || "")}${r.errors ? `<div class="run-error">${icon("alert", 13)}${escapeHtml(r.errors)}</div>` : ""}</td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
}

function durationText(a, b) {
  const s = parseAgentDate(a);
  const e = parseAgentDate(b);
  if (!s || !e || e < s) return "";
  const mins = Math.round((e - s) / 60000);
  return mins < 1 ? "under 1 min" : mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function uniq(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function initAgentFilters() {
  initCustomSelect($("agentJobStatus"), [
    { value: "open", label: "New + Shortlisted" },
    { value: "New", label: "New" },
    { value: "Shortlisted", label: "Shortlisted" },
    { value: "Applied", label: "Applied" },
    { value: "Dismissed", label: "Dismissed" },
    { value: "all", label: "All jobs" }
  ], agentUi.jobStatus, (v) => { agentUi.jobStatus = v; renderAgentJobs(); }, { ariaLabel: "Job review status" });
  initCustomSelect($("agentJobPlatform"), [{ value: "", label: "All platforms" }].concat(uniq(agentData.jobs.map((j) => j.platform)).map((p) => ({ value: p, label: p }))),
    agentUi.jobPlatform, (v) => { agentUi.jobPlatform = v; renderAgentJobs(); }, { isFilter: true, ariaLabel: "Platform" });
  initCustomSelect($("agentJobSort"), [
    { value: "newest", label: "Newest first" },
    { value: "deadline", label: "Deadline soonest" },
    { value: "ctc", label: "CTC high to low" },
    { value: "match", label: "Best match" }
  ], agentUi.jobSort, (v) => { agentUi.jobSort = v; renderAgentJobs(); }, { ariaLabel: "Sort jobs" });
  initCustomSelect($("agentReplyStatus"), [
    { value: "open", label: "New" },
    { value: "Applied", label: "Applied" },
    { value: "Dismissed", label: "Dismissed" },
    { value: "all", label: "All replies" }
  ], agentUi.replyStatus, (v) => { agentUi.replyStatus = v; renderAgentReplies(); }, { ariaLabel: "Reply status" });
  initCustomSelect($("agentReplySource"), [{ value: "", label: "All sources" }].concat(uniq(agentData.inbox.map((r) => r.source)).map((p) => ({ value: p, label: p }))),
    agentUi.replySource, (v) => { agentUi.replySource = v; renderAgentReplies(); }, { isFilter: true, ariaLabel: "Source" });
  initCustomSelect($("agentRunTask"), [{ value: "", label: "All tasks" }].concat(uniq(agentData.runs.map((r) => r.task)).map((p) => ({ value: p, label: p }))),
    agentUi.runTask, (v) => { agentUi.runTask = v; renderAgentRuns(); }, { isFilter: true, ariaLabel: "Task" });
  initCustomSelect($("agentRunStatus"), [
    { value: "", label: "All statuses" },
    { value: "Success", label: "Success" },
    { value: "Partial", label: "Partial" },
    { value: "Failed", label: "Failed" }
  ], agentUi.runStatus, (v) => { agentUi.runStatus = v; renderAgentRuns(); }, { isFilter: true, ariaLabel: "Run status" });
}

function setAgentTab(tab) {
  agentUi.tab = tab;
  document.querySelectorAll("[data-agent-tab]").forEach((b) => {
    const on = b.dataset.agentTab === tab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  });
  ["jobs", "replies", "runs"].forEach((t) => $(`agentPanel-${t}`).classList.toggle("hidden", t !== tab));
}

function renderAgent() {
  if (!$("view-agent")) return;
  renderAgentCounts();
  if (currentView !== "agent") return;
  initAgentFilters();
  renderAgentStrip();
  setAgentTab(agentUi.tab);
  renderAgentJobs();
  renderAgentReplies();
  renderAgentRuns();
}

/* ---------- Events ---------- */
document.addEventListener("DOMContentLoaded", () => {
  if (!$("view-agent")) return;
  renderAgentCounts();

  $("agentStrip").addEventListener("click", (e) => {
    if (e.target.closest("#agentSyncBtn")) syncAgent();
  });
  $("agentTabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-agent-tab]");
    if (b) setAgentTab(b.dataset.agentTab);
  });
  $("agentJobSearch").addEventListener("input", renderAgentJobs);
  $("agentMinCtc").addEventListener("input", renderAgentJobs);

  $("agentJobsList").addEventListener("click", (e) => {
    const b = e.target.closest("[data-job-act]");
    if (!b) return;
    const key = b.dataset.key;
    const act = b.dataset.jobAct;
    if (act === "toggle") {
      if (agentUi.openJobs.has(key)) agentUi.openJobs.delete(key);
      else agentUi.openJobs.add(key);
      renderAgentJobs();
    } else if (act === "apply") markJobApplied(key);
    else if (act === "shortlist") setJobReview(key, "Shortlisted");
    else if (act === "unshortlist" || act === "restore") setJobReview(key, "New");
    else if (act === "dismiss") setJobReview(key, "Dismissed");
    else if (act === "open-app") {
      const j = agentData.jobs.find((x) => x.key === key);
      if (j) focusApplication(j.trackerId);
    }
  });

  $("agentRepliesList").addEventListener("click", (e) => {
    const b = e.target.closest("[data-reply-act]");
    if (!b) return;
    const key = b.dataset.key;
    const act = b.dataset.replyAct;
    if (act === "apply") applyReply(key);
    else if (act === "dismiss") setReplyReview(key, "Dismissed");
    else if (act === "restore") setReplyReview(key, "New");
    else if (act === "open-app") {
      const r = agentData.inbox.find((x) => x.key === key);
      const app = r && replyLinkedApp(r);
      if (app) focusApplication(app.id);
    }
  });
});
