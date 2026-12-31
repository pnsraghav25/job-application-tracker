/**
 * Google Apps Script Web App for Job Application Tracker
 *
 * Setup:
 * 1. Extensions -> Apps Script in your Google Sheet, paste this file.
 * 2. (Recommended) Project Settings -> Script properties -> add TOKEN = <a long random string>.
 *    Enter the same token in the app's Sync dialog. If TOKEN is not set, requests are not checked.
 * 3. Deploy -> New deployment -> Web app. Execute as: Me | Who has access: Anyone.
 * 4. Copy the URL ending in /exec into the app. Redeploy a NEW VERSION after editing this file.
 * 5. Agent tabs: run setupAgentSheets() once from the editor to create Agent_Jobs, Agent_Inbox and
 *    Agent_Runs with the right headers. Optionally run installAgentRunsPruneTrigger() once to delete
 *    Agent_Runs rows older than 60 days every night.
 *
 * Ownership: the tracker app writes Applications, Profile, Lists, Settings. The agent appends to the
 * Agent_* tabs only. The app writes back to Agent_* only through markAgentRow (review fields).
 */

const SHEETS = {
  APPS: "Applications",
  PROFILE: "Profile",
  LISTS: "Lists",
  SETTINGS: "Settings",
  AGENT_JOBS: "Agent_Jobs",
  AGENT_INBOX: "Agent_Inbox",
  AGENT_RUNS: "Agent_Runs"
};

const AGENT_JOB_HEADERS = [
  "Job Key", "Discovered At", "Platform", "External Job ID", "Company", "Role", "Location", "Work Mode",
  "Employment Type", "Experience Required", "Tech Stack", "Listed CTC", "Expected CTC Min", "Expected CTC Max",
  "CTC Unit", "CTC Basis", "CTC Sources", "CTC Confidence", "CTC Notes", "Posted Date", "Apply Deadline",
  "Job URL", "JD Summary", "JD Text", "HR Name", "HR Email", "HR LinkedIn", "HR Phone", "Match Score",
  "Match Reasons", "Review Status", "Tracker ID", "Reviewed At"
];
const AGENT_INBOX_HEADERS = [
  "Event Key", "Received At", "Source", "Channel", "Sender Name", "Sender Email", "Sender Profile", "Company",
  "Role", "Subject", "Message Summary", "Category", "Suggested Stage", "Action Required", "Action Date",
  "Matched Tracker ID", "Matched Job Key", "Match Confidence", "Message Link", "Review Status", "Reviewed At"
];
const AGENT_RUN_HEADERS = [
  "Run ID", "Started At", "Ended At", "Task", "Status", "Sources Checked", "Items Found", "New Rows Added",
  "Duplicates Skipped", "Errors", "Summary"
];
const AGENT_RUN_RETENTION_DAYS = 60;
/** Only these columns may be written by the app (keyed update). Everything else belongs to the agent. */
const AGENT_WRITABLE = {
  Agent_Jobs: { key: "Job Key", fields: ["Review Status", "Tracker ID", "Reviewed At"] },
  Agent_Inbox: { key: "Event Key", fields: ["Review Status", "Reviewed At", "Matched Tracker ID"] }
};

const APP_HEADERS = [
  "List ID", "Portal ID", "Company", "Role Name", "Tags", "Location", "Work Mode", "Source",
  "Referral Status", "Referrer Contact", "Referral Follow-Up", "Date Applied", "Status", "Priority",
  "Expected CTC (LPA)", "Offered CTC (LPA)", "HR Contact", "Follow-Up Date", "Days", "Job URL", "Notes",
  "HR Email", "HR LinkedIn", "HR Phone", "Interview At", "Stage History (JSON)", "Job Description"
];
const APP_COLS = APP_HEADERS.length; // 27
const TEXT_COLS = [22, 25, 26]; // HR Phone, Interview At, Stage History: keep as plain text
const CELL_LIMIT = 45000; // Sheets cell limit is 50,000 characters

const PROFILE_FIELDS = [
  ["currentRole", "Current Role Name"],
  ["currentCompany", "Current Company"],
  ["currentCtc", "Current CTC (LPA)"],
  ["currentLocation", "Current Location"],
  ["expectedRoles", "Expected Role(s)"],
  ["expectedCompanies", "Expected Companies"],
  ["expectedCtc", "Expected CTC (LPA)"],
  ["linkedinUrl", "LinkedIn URL"],
  ["githubUrl", "GitHub URL"],
  ["email", "Email"],
  ["resumeUrl", "Resume URL"]
];
const NUMERIC_PROFILE = { currentCtc: true, expectedCtc: true };

function doGet(e) {
  try {
    if (!isAuthorized((e && e.parameter && e.parameter.token) || "")) {
      return jsonResponse({ status: "error", message: "Unauthorized: token missing or wrong" });
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (e && e.parameter && e.parameter.action === "agent") {
      return jsonResponse({
        status: "success",
        agentApi: 1,
        jobs: readAgentSheet(ss.getSheetByName(SHEETS.AGENT_JOBS)),
        inbox: readAgentSheet(ss.getSheetByName(SHEETS.AGENT_INBOX)),
        runs: filterRecentRuns(readAgentSheet(ss.getSheetByName(SHEETS.AGENT_RUNS)))
      });
    }
    return jsonResponse({
      status: "success",
      stages: readStages(ss.getSheetByName(SHEETS.LISTS)),
      profile: readProfile(ss.getSheetByName(SHEETS.PROFILE)),
      settings: readSettings(ss.getSheetByName(SHEETS.SETTINGS)),
      applications: readApplications(ss.getSheetByName(SHEETS.APPS))
    });
  } catch (err) {
    return jsonResponse({ status: "error", message: String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ status: "error", message: "Empty request body" });
    }
    const payload = JSON.parse(e.postData.contents);
    if (!isAuthorized(payload.token || "")) {
      return jsonResponse({ status: "error", message: "Unauthorized: token missing or wrong" });
    }
    if (!lock.tryLock(20000)) {
      return jsonResponse({ status: "error", message: "Sheet is busy, try again" });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (payload.action === "markAgentRow") {
      const result = markAgentRow(ss, payload.sheet, payload.key, payload.fields);
      SpreadsheetApp.flush();
      return jsonResponse(result);
    }
    if (Array.isArray(payload.stages)) {
      writeStages(getOrCreateSheet(ss, SHEETS.LISTS, ["Stages"]), payload.stages);
    }
    if (payload.profile && typeof payload.profile === "object") {
      writeProfile(getOrCreateSheet(ss, SHEETS.PROFILE, ["Field", "Value"]), payload.profile);
    }
    if (payload.settings && typeof payload.settings === "object") {
      writeSettings(getOrCreateSheet(ss, SHEETS.SETTINGS, ["Key", "Value"]), payload.settings);
    }
    if (Array.isArray(payload.applications)) {
      writeApplications(getOrCreateSheet(ss, SHEETS.APPS, APP_HEADERS), payload.applications);
    }
    SpreadsheetApp.flush();
    return jsonResponse({ status: "success" });
  } catch (err) {
    return jsonResponse({ status: "error", message: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function isAuthorized(token) {
  const expected = PropertiesService.getScriptProperties().getProperty("TOKEN");
  if (!expected) return true; // backward compatible: no token configured
  return String(token) === String(expected);
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheet(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/** Prevent user text from being interpreted as a formula. */
function safeText(v) {
  const s = v == null ? "" : String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function toNumberOrNull(v) {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

function readApplications(sheet) {
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return [];
  return rows.slice(1).filter(function (r) { return r[0] || r[2]; }).map(function (r) {
    return {
      id: String(r[0] || "").trim(),
      portalId: String(r[1] || ""),
      company: String(r[2] || ""),
      role: String(r[3] || ""),
      tags: String(r[4] || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean),
      location: String(r[5] || ""),
      workMode: String(r[6] || "Hybrid"),
      source: String(r[7] || "LinkedIn"),
      referralStatus: String(r[8] || "N/A"),
      referrerContact: String(r[9] || ""),
      referralFollowUp: formatDateCell(r[10]),
      dateApplied: formatDateCell(r[11]),
      status: String(r[12] || "Applied"),
      priority: String(r[13] || "Medium"),
      expectedCtc: toNumberOrNull(r[14]),
      offeredCtc: toNumberOrNull(r[15]),
      hrContact: String(r[16] || ""),
      followUpDate: formatDateCell(r[17]),
      jobUrl: String(r[19] || ""),
      notes: String(r[20] || ""),
      hrEmail: String(r[21] || ""),
      hrLinkedin: String(r[22] || ""),
      hrPhone: String(r[23] || ""),
      interviewAt: formatDateTimeCell(r[24]),
      history: parseJson(r[25], []),
      jdText: String(r[26] || "")
    };
  });
}

function writeApplications(sheet, apps) {
  // Upgrade older sheets: rewrite the header row so new columns get titles.
  sheet.getRange(1, 1, 1, APP_COLS).setValues([APP_HEADERS]).setFontWeight("bold");
  const lastRow = sheet.getLastRow();
  const width = Math.max(APP_COLS, sheet.getLastColumn());
  if (lastRow > 1) sheet.getRange(2, 1, lastRow - 1, width).clearContent();
  if (!apps.length) return;
  const rows = apps.map(function (a, idx) {
    const rowNum = idx + 2;
    return [
      safeText(a.id),
      safeText(a.portalId),
      safeText(a.company),
      safeText(a.role),
      safeText((a.tags || []).join(", ")),
      safeText(a.location),
      safeText(a.workMode || "Hybrid"),
      safeText(a.source || "LinkedIn"),
      safeText(a.referralStatus || "N/A"),
      safeText(a.referrerContact),
      a.referralFollowUp || "",
      a.dateApplied || "",
      safeText(a.status || "Applied"),
      safeText(a.priority || "Medium"),
      a.expectedCtc != null ? a.expectedCtc : "",
      a.offeredCtc != null ? a.offeredCtc : "",
      safeText(a.hrContact),
      a.followUpDate || "",
      '=IF(L' + rowNum + '="","",TODAY()-L' + rowNum + ')',
      safeText(a.jobUrl),
      safeText(clip(a.notes)),
      safeText(a.hrEmail),
      safeText(a.hrLinkedin),
      safeText(a.hrPhone),
      a.interviewAt || "",
      JSON.stringify(Array.isArray(a.history) ? a.history : []),
      safeText(clip(a.jdText))
    ];
  });
  TEXT_COLS.forEach(function (c) {
    sheet.getRange(2, c + 1, rows.length, 1).setNumberFormat("@");
  });
  sheet.getRange(2, 1, rows.length, APP_COLS).setValues(rows);
}

function readStages(sheet) {
  if (!sheet) return [];
  return sheet.getRange("A2:A100").getValues().flat()
    .map(function (v) { return String(v || "").trim(); })
    .filter(Boolean);
}

function writeStages(sheet, stages) {
  sheet.getRange("A2:A100").clearContent();
  const col = stages.slice(0, 99).map(function (s) { return [safeText(s)]; });
  if (col.length) sheet.getRange(2, 1, col.length, 1).setValues(col);
}

function readProfile(sheet) {
  const out = {};
  PROFILE_FIELDS.forEach(function (f) { out[f[0]] = NUMERIC_PROFILE[f[0]] ? null : ""; });
  if (!sheet) return out;
  const map = {};
  sheet.getRange("A2:B30").getValues().forEach(function (row) {
    if (row[0]) map[String(row[0]).trim()] = row[1];
  });
  PROFILE_FIELDS.forEach(function (f) {
    const v = map[f[1]];
    out[f[0]] = NUMERIC_PROFILE[f[0]] ? toNumberOrNull(v) : String(v == null ? "" : v);
  });
  return out;
}

function writeProfile(sheet, p) {
  const rows = PROFILE_FIELDS.map(function (f) {
    const v = p[f[0]];
    return [f[1], NUMERIC_PROFILE[f[0]] ? (v != null && v !== "" ? Number(v) : "") : safeText(v)];
  });
  sheet.getRange("A2:B30").clearContent();
  sheet.getRange(2, 1, rows.length, 2).setValues(rows);
}

function formatDateCell(val) {
  if (!val) return "";
  if (val instanceof Date) return Utilities.formatDate(val, Session.getScriptTimeZone(), "yyyy-MM-dd");
  return String(val);
}

function clip(v) {
  const s = v == null ? "" : String(v);
  return s.length > CELL_LIMIT ? s.slice(0, CELL_LIMIT) : s;
}

function parseJson(v, fallback) {
  if (v == null || v === "") return fallback;
  try {
    return JSON.parse(String(v));
  } catch (err) {
    return fallback;
  }
}

function formatDateTimeCell(val) {
  if (!val) return "";
  if (val instanceof Date) return Utilities.formatDate(val, Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm");
  return String(val).trim().replace(" ", "T").slice(0, 16);
}

/** Settings sheet: Key | Value. presets is stored as JSON. */
function readSettings(sheet) {
  if (!sheet) return null;
  const out = {};
  sheet.getRange("A2:B20").getValues().forEach(function (row) {
    if (row[0]) out[String(row[0]).trim()] = row[1];
  });
  if (!Object.keys(out).length) return null;
  return {
    ghostDays: toNumberOrNull(out.ghostDays),
    weeklyGoal: toNumberOrNull(out.weeklyGoal),
    presets: parseJson(out.presets, [])
  };
}

function writeSettings(sheet, s) {
  const rows = [
    ["ghostDays", s.ghostDays != null ? Number(s.ghostDays) : ""],
    ["weeklyGoal", s.weeklyGoal != null ? Number(s.weeklyGoal) : ""],
    ["presets", clip(JSON.stringify(Array.isArray(s.presets) ? s.presets : []))]
  ];
  sheet.getRange("A2:B20").clearContent();
  sheet.getRange(2, 2, rows.length, 1).setNumberFormat("@");
  sheet.getRange(2, 1, rows.length, 2).setValues(rows);
}

/* ==========================================================================
   Agent tabs (Agent_Jobs, Agent_Inbox, Agent_Runs)
   ========================================================================== */

/** Run once from the Apps Script editor. Creates missing tabs and missing header columns. */
function setupAgentSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  [[SHEETS.AGENT_JOBS, AGENT_JOB_HEADERS], [SHEETS.AGENT_INBOX, AGENT_INBOX_HEADERS], [SHEETS.AGENT_RUNS, AGENT_RUN_HEADERS]]
    .forEach(function (pair) {
      const sheet = getOrCreateSheet(ss, pair[0], pair[1]);
      ensureHeaders(sheet, pair[1]);
    });
}

/** Appends any expected header that is missing, without moving existing columns. */
function ensureHeaders(sheet, headers) {
  const lastCol = Math.max(1, sheet.getLastColumn());
  const current = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h || "").trim(); });
  const missing = headers.filter(function (h) { return current.indexOf(h) === -1; });
  if (!missing.length) return current;
  const start = current.filter(Boolean).length ? lastCol + 1 : 1;
  sheet.getRange(1, start, 1, missing.length).setValues([missing]).setFontWeight("bold");
  sheet.setFrozenRows(1);
  return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (h) { return String(h || "").trim(); });
}

/** Reads a tab into objects keyed by header text, so column order never matters. */
function readAgentSheet(sheet) {
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return [];
  const headers = rows[0].map(function (h) { return String(h || "").trim(); });
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r.some(function (v) { return v !== "" && v != null; })) continue;
    const obj = {};
    headers.forEach(function (h, c) {
      if (h) obj[h] = agentCell(r[c]);
    });
    out.push(obj);
  }
  return out;
}

function agentCell(v) {
  if (v instanceof Date) {
    const tz = Session.getScriptTimeZone();
    const hasTime = v.getHours() || v.getMinutes();
    return Utilities.formatDate(v, tz, hasTime ? "yyyy-MM-dd HH:mm" : "yyyy-MM-dd");
  }
  if (v == null) return "";
  return typeof v === "number" ? v : String(v);
}

function parseLooseDate(v) {
  if (v instanceof Date) return v;
  const s = String(v || "").trim();
  if (!s) return null;
  const d = new Date(s.replace(" ", "T"));
  return isNaN(d.getTime()) ? null : d;
}

function filterRecentRuns(runs) {
  const cutoff = Date.now() - AGENT_RUN_RETENTION_DAYS * 86400000;
  return runs.filter(function (r) {
    const d = parseLooseDate(r["Started At"]);
    return !d || d.getTime() >= cutoff;
  });
}

/** Updates review fields on one agent row, found by its key. Never touches agent-owned columns. */
function markAgentRow(ss, sheetName, key, fields) {
  const rule = AGENT_WRITABLE[sheetName];
  if (!rule) return { status: "error", message: "Sheet not writable: " + sheetName };
  if (!key) return { status: "error", message: "Missing key" };
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return { status: "error", message: "Missing tab: " + sheetName };
  const headers = ensureHeaders(sheet, rule.fields.concat([rule.key]));
  const keyCol = headers.indexOf(rule.key);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { status: "error", message: "Row not found" };
  const keys = sheet.getRange(2, keyCol + 1, lastRow - 1, 1).getValues();
  let rowNum = -1;
  for (let i = 0; i < keys.length; i++) {
    if (String(keys[i][0]).trim() === String(key).trim()) { rowNum = i + 2; break; }
  }
  if (rowNum === -1) return { status: "error", message: "Row not found: " + key };
  Object.keys(fields || {}).forEach(function (name) {
    if (rule.fields.indexOf(name) === -1) return; // ignore anything the app does not own
    const col = headers.indexOf(name);
    if (col === -1) return;
    const cell = sheet.getRange(rowNum, col + 1);
    cell.setNumberFormat("@");
    cell.setValue(safeText(fields[name]));
  });
  return { status: "success" };
}

/** Deletes Agent_Runs rows whose Started At is older than 60 days. */
function pruneAgentRuns() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEETS.AGENT_RUNS);
  if (!sheet || sheet.getLastRow() < 2) return;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  const col = headers.indexOf("Started At");
  if (col === -1) return;
  const cutoff = Date.now() - AGENT_RUN_RETENTION_DAYS * 86400000;
  const values = sheet.getRange(2, col + 1, sheet.getLastRow() - 1, 1).getValues();
  for (let i = values.length - 1; i >= 0; i--) {
    const d = parseLooseDate(values[i][0]);
    if (d && d.getTime() < cutoff) sheet.deleteRow(i + 2);
  }
}

/** Run once: prunes Agent_Runs every night around 3 AM. */
function installAgentRunsPruneTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "pruneAgentRuns") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("pruneAgentRuns").timeBased().everyDays(1).atHour(3).create();
}
