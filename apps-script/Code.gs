/**
 * Google Apps Script Web App for Job Application Tracker
 * Paste into Extensions -> Apps Script in your Google Sheet, then Deploy -> New deployment -> Web app
 * Execute as: Me | Who has access: Anyone
 */

const SHEETS = {
  APPS: "Applications",
  PROFILE: "Profile",
  LISTS: "Lists"
};

function doGet() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const apps = readApplications(ss.getSheetByName(SHEETS.APPS));
    const profile = readProfile(ss.getSheetByName(SHEETS.PROFILE));
    const stages = readStages(ss.getSheetByName(SHEETS.LISTS));

    return jsonResponse({ status: "success", stages, profile, applications: apps });
  } catch (err) {
    return jsonResponse({ status: "error", message: String(err) });
  }
}

function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.contents);
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    if (Array.isArray(payload.stages)) {
      writeStages(ss.getSheetByName(SHEETS.LISTS), payload.stages);
    }
    if (payload.profile && typeof payload.profile === "object") {
      writeProfile(ss.getSheetByName(SHEETS.PROFILE), payload.profile);
    }
    if (Array.isArray(payload.applications)) {
      writeApplications(ss.getSheetByName(SHEETS.APPS), payload.applications);
    }

    return jsonResponse({ status: "success" });
  } catch (err) {
    return jsonResponse({ status: "error", message: String(err) });
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function readApplications(sheet) {
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return [];
  return rows.slice(1).filter((r) => r[0] || r[2]).map((r) => ({
    id: String(r[0] || ""),
    portalId: String(r[1] || ""),
    company: String(r[2] || ""),
    role: String(r[3] || ""),
    tags: String(r[4] || "").split(",").map((s) => s.trim()).filter(Boolean),
    location: String(r[5] || ""),
    workMode: String(r[6] || "Hybrid"),
    source: String(r[7] || "LinkedIn"),
    referralStatus: String(r[8] || "N/A"),
    referrerContact: String(r[9] || ""),
    referralFollowUp: formatDateCell(r[10]),
    dateApplied: formatDateCell(r[11]),
    status: String(r[12] || "Applied"),
    priority: String(r[13] || "Medium"),
    expectedCtc: r[14] === "" || r[14] == null ? null : Number(r[14]),
    offeredCtc: r[15] === "" || r[15] == null ? null : Number(r[15]),
    hrContact: String(r[16] || ""),
    followUpDate: formatDateCell(r[17]),
    jobUrl: String(r[19] || ""),
    notes: String(r[20] || "")
  }));
}

function writeApplications(sheet, apps) {
  if (!sheet) return;
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, 21).clearContent();
  }
  if (!apps.length) return;
  const rows = apps.map((a, idx) => {
    const rowNum = idx + 2;
    return [
      a.id || "",
      a.portalId || "",
      a.company || "",
      a.role || "",
      (a.tags || []).join(", "),
      a.location || "",
      a.workMode || "Hybrid",
      a.source || "LinkedIn",
      a.referralStatus || "N/A",
      a.referrerContact || "",
      a.referralFollowUp || "",
      a.dateApplied || "",
      a.status || "Applied",
      a.priority || "Medium",
      a.expectedCtc != null ? a.expectedCtc : "",
      a.offeredCtc != null ? a.offeredCtc : "",
      a.hrContact || "",
      a.followUpDate || "",
      `=IF(L${rowNum}="","",TODAY()-L${rowNum})`,
      a.jobUrl || "",
      a.notes || ""
    ];
  });
  sheet.getRange(2, 1, rows.length, 21).setValues(rows);
}

function readStages(sheet) {
  if (!sheet) return [];
  const vals = sheet.getRange("A2:A50").getValues().flat().map((v) => String(v || "").trim()).filter(Boolean);
  return vals;
}

function writeStages(sheet, stages) {
  if (!sheet) return;
  sheet.getRange("A2:A50").clearContent();
  if (!stages.length) return;
  const col = stages.slice(0, 49).map((s) => [s]);
  sheet.getRange(2, 1, col.length, 1).setValues(col);
}

function readProfile(sheet) {
  if (!sheet) return {};
  const rows = sheet.getRange("A2:B10").getValues();
  const map = {};
  rows.forEach(([k, v]) => {
    if (k) map[String(k).trim()] = v;
  });
  return {
    currentRole: String(map["Current Role Name"] || ""),
    currentCompany: String(map["Current Company"] || ""),
    currentCtc: map["Current CTC (LPA)"] === "" || map["Current CTC (LPA)"] == null ? null : Number(map["Current CTC (LPA)"]),
    currentLocation: String(map["Current Location"] || ""),
    expectedRoles: String(map["Expected Role(s)"] || ""),
    expectedCompanies: String(map["Expected Companies"] || ""),
    expectedCtc: map["Expected CTC (LPA)"] === "" || map["Expected CTC (LPA)"] == null ? null : Number(map["Expected CTC (LPA)"])
  };
}

function writeProfile(sheet, p) {
  if (!sheet) return;
  const rows = [
    ["Current Role Name", p.currentRole || ""],
    ["Current Company", p.currentCompany || ""],
    ["Current CTC (LPA)", p.currentCtc != null ? p.currentCtc : ""],
    ["Current Location", p.currentLocation || ""],
    ["Expected Role(s)", p.expectedRoles || ""],
    ["Expected Companies", p.expectedCompanies || ""],
    ["Expected CTC (LPA)", p.expectedCtc != null ? p.expectedCtc : ""]
  ];
  sheet.getRange(2, 1, rows.length, 2).setValues(rows);
}

function formatDateCell(val) {
  if (!val) return "";
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), "yyyy-MM-dd");
  }
  return String(val);
}
