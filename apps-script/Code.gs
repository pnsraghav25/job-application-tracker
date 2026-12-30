/**
 * Google Apps Script Web App for Job Application Tracker
 *
 * Setup:
 * 1. Extensions -> Apps Script in your Google Sheet, paste this file.
 * 2. (Recommended) Project Settings -> Script properties -> add TOKEN = <a long random string>.
 *    Enter the same token in the app's Sync dialog. If TOKEN is not set, requests are not checked.
 * 3. Deploy -> New deployment -> Web app. Execute as: Me | Who has access: Anyone.
 * 4. Copy the URL ending in /exec into the app. Redeploy a NEW VERSION after editing this file.
 */

const SHEETS = {
  APPS: "Applications",
  PROFILE: "Profile",
  LISTS: "Lists",
  SETTINGS: "Settings"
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
