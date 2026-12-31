# Project Context: Job Application Tracker

> Paste this at the start of a new chat to continue work on the project.
> Latest build: **job-application-tracker-v5.zip** (31 Dec 2026).

## 1. What it is
A static, single-page job application tracker with no framework (plain HTML, CSS and vanilla JS). Data lives in `localStorage` and can optionally sync two ways with **Google Sheets** through an Apps Script Web App. It can be deployed on Vercel as a static site.

## 2. File structure
```
job-application-tracker/
├── index.html            # Layout: topbar, Tracker / Stats / Profile views, modals
├── styles.css            # Full stylesheet (light + dark themes, responsive)
├── app.js                # All app logic (~3,200 lines)
├── agent.js              # Agent page: jobs, replies, run log (reads Agent_* tabs)
├── AGENT_SPEC.md         # Sheet schema + rules to give the AI agent
├── data.json             # Seed / sample data (also used by "Reload from data.json")
├── vercel.json
├── vendor/chart.umd.min.js   # Chart.js (bar charts in Stats)
└── apps-script/Code.gs   # Google Sheets Web App (doGet / doPost)
```

## 3. Data model
```js
state = {
  stages: [ "Saved","Applied","OA / Assignment","Round 1 Selected","Round 1 Rejected",
            "Round 2 Selected","Round 2 Rejected","Round 3 / Final","HR Round",
            "Offer","Rejected","Ghosted" ],          // user-editable
  profile: { currentRole, currentCompany, currentCtc, currentLocation,
             expectedRoles, expectedCompanies, expectedCtc,
             linkedinUrl, githubUrl, email, resumeUrl },
  settings: { ghostDays: 14, weeklyGoal: 10, presets: [{ id, name, f:{q,status,location,workMode,referral} }] },
  applications: [{
    id: "APP-001", portalId, company, role, tags: [], location,
    workMode: "Hybrid|Remote|Onsite", source, referralStatus: "N/A|Requested|Referred",
    referrerContact, referralFollowUp, dateApplied: "YYYY-MM-DD", status, priority: "High|Medium|Low",
    expectedCtc, offeredCtc,                     // LPA numbers or null
    hrContact, hrEmail, hrLinkedin, hrPhone,     // recruiter
    followUpDate, interviewAt: "YYYY-MM-DDTHH:mm",
    jobUrl, jdText, notes,
    history: [{ stage, date }]                   // stage history, max 50
  }]
}
```
localStorage keys: `job_tracker_v1` (state), `job_tracker_sync_url`, `job_tracker_sync_token`, `job_tracker_pending_push`, `job_tracker_theme`, `job_tracker_mode`.

## 4. Features (as of v4)
**Tracker**
- Table with **expandable rows** (+ / − icon button on the right; multiple rows can stay open)
- Expanded detail layout: Role card · Recruiter & referral · Compensation · Stage history timeline | Schedule · Meta (key/value) · Actions; full-width JD snapshot (collapsible) and **Notes at the bottom**
- Custom dropdowns **portaled to `<body>`** (never clipped by the table) with spaced options
- Rounded stage pills coloured by tone; active filters highlighted blue
- **Kanban board** (Table/Board toggle) with drag-and-drop
- **Bulk actions**: checkboxes → move stage, add tags, delete
- **Quick views**: built-in (Active high-priority, Referrals pending, Interviews next 7 days, Needs a nudge) and saved custom views
- **Undo delete** via toast
- **Duplicate warning** (same company + role) in Add/Edit
- Pinned profile card with link chips

**Header**
- Notifications bell with a red dot: interviews today/tomorrow, follow-ups due/overdue, "Needs a nudge" (silent ≥ ghostDays) with *Follow up* / *Mark Ghosted*
- Quick-links popover (copy LinkedIn/GitHub/Gmail/Resume, Copy all)
- Keyboard shortcuts modal; theme toggle (SVG sun/moon) on the far right

**Stats**
- KPI cards, Pipeline funnel (uses stage history; click a step to drill down), Weekly goal ring + last 4 weeks, Offer comparison (2+ offers), Response rate by source, Stage/Location/Company/Tag breakdowns with Chart.js and drilldown

**Profile**
- Centered form: current job, targets, LinkedIn/GitHub/Gmail/Resume (validated)
- Tracker Preferences: weekly goal (1–200), nudge days (3–90)

**Other**
- Follow-up email (mailto) and copyable template; interview `.ics` download (60 min, 30 min alarm)
- Export JSON/CSV (CSV formula-injection safe), Import JSON, Reload from data.json
- Keyboard: `/` search · `N` add · `B` board · `1/2/3` views · `Esc` close/clear · `?` help

## 5. Key functions (app.js)
`escapeHtml` (escape only, never change case) · `formatLabel` (labels only: `work_mode` → `Work Mode`) · `safeUrl` · `normalizeApp` / `normalizeHistory` / `normalizeSettings` / `normalizeState` · `setAppStage(app, stage)` (**always use this to change stage**; it logs history) · `initCustomSelect` / `positionMenu` · `getFilteredApplications` · `getNotifications` / `isGhostCandidate` · `rowHtml` / `detailHtml` / `timelineHtml` · `renderTracker` / `renderBoard` / `renderBulkBar` / `renderPresets` · `renderStats` → `renderInsights` · `deleteApplications` (undo) · `buildIcs` · `saveState(push)` → queued `pushNow` to Sheets.

## 6. Google Sheets sync (Code.gs)
- Sheets: **Applications** (27 columns; new in v4: HR Email, HR LinkedIn, HR Phone, Interview At, Stage History (JSON), Job Description), **Profile**, **Lists** (stages), **Settings** (ghostDays, weeklyGoal, presets JSON)
- Optional `TOKEN` script property, which must match the token entered in the app's Sync dialog
- Deploy: Web app · Execute as **Me** · Access **Anyone** · use the `/exec` URL. **Redeploy a new version after any edit.**
- `DEFAULT_SYNC_URL` in app.js is intentionally **blank** (the user fills it in)
- Unsynced local edits are never overwritten by older Sheet data (`PENDING_KEY`)

## 6b. Agent integration (v5)
- An external AI agent writes **only** to `Agent_Jobs`, `Agent_Inbox`, `Agent_Runs` (schema in `AGENT_SPEC.md`). Create them with `setupAgentSheets()`.
- `doGet?action=agent` returns `{ agentApi:1, jobs, inbox, runs }` (rows keyed by header text; runs limited to last 60 days).
- `doPost {action:"markAgentRow", sheet, key, fields}` updates only whitelisted review columns (`Review Status`, `Tracker ID`, `Reviewed At`, `Matched Tracker ID`).
- Agent data is fetched **only when the user presses Sync on the Agent page**; cached in `job_tracker_agent_cache`. Failed review writes queue in `job_tracker_agent_pending` and retry on the next Sync.
- **Mark Applied** creates an application with stage Applied, Date Applied = today, Expected CTC = listed max or estimate max, range + sources in Notes. Deadline is not copied.
- **Apply Update** (replies) moves the linked application to Suggested Stage, sets Interview At (interview + time) or Follow-Up Date from Action Date, and appends the summary to Notes.
- Keyboard: `1/2/3/4` = Tracker, Stats, Agent, Profile.

## 7. Design system
```css
:root {
  --bg:#f5f7fb; --panel:#ffffff; --ink:#14213d; --muted:#6b7280; --line:#e4e8f0;
  --accent:#2563eb; --accent-hover:#1d4ed8; --accent-soft:#e8efff; --link:#2563eb;
  --ok:#067647; --ok-bg:#e7f6ee; --err:#b42318; --err-bg:#fdeceb;
  --shadow:0 1px 2px rgba(16,24,40,.06),0 8px 24px rgba(16,24,40,.06); --radius:12px;
  font-family:"Segoe UI",Inter,system-ui,-apple-system,sans-serif;
}
```
Added variables: `--panel-2, --hover, --warn, --warn-bg, --muted-bg, --neutral-bg, --prio-high/medium/low, --radius-sm, --radius-xs, --pill, --focus, --overlay, --topbar-bg, --shadow-lg, --chart-bar, --chart-grid, --mono`.
Dark theme: `[data-theme="dark"]` (bg `#0b1120`, panel `#121a2b`, accent `#5b8def`).
Icons: inline **SVG only** (`ICON_PATHS` + `icon(name, size)`), no emoji or text icons.

## 8. Working agreements (user preferences)
- **Suggest and ask questions first; do the real editing only when the user says "strt".**
- Follow the colour palette above; keep the font style consistent.
- Deliver complete, ready-to-use files as a zip; when asked "give code, no files", reply with code only.
- Preserve working behaviour; change only what was asked; state what changed.
- Evidence-based debugging: separate confirmed causes from guesses.
- Browser-test with Playwright (Chromium at `/opt/pw-browsers/chromium-1228/chrome-linux64/chrome`) before delivery.

## 9. Version history
| Version | Summary |
|---|---|
| v1 | Original upload (scrollable table) |
| v2 | Expandable rows, portaled dropdowns, profile links, dark-mode SVG toggle, notifications, bug fixes |
| v3 | `escapeHtml` / `formatLabel` split (labels only). **Bug: zip shipped without styles.css** |
| v4 | All 15 productivity features, full stylesheet rebuilt, Code.gs with new columns + Settings sheet, stage-pill/mobile fixes |
| v5 | Agent page (Jobs / Replies / Run Log), Agent_* sheet tabs, markAgentRow, CTC estimates, AGENT_SPEC.md |

## 10. Known limitations / next steps
- Code.gs is syntax-checked only; live Sheets sync is not yet tested against a real sheet
- Stage history entries can't be edited or deleted in the UI (max 50 per application)
- Legacy applications show "Date unknown" for their current stage
- Kanban drag-and-drop is mouse-only; on touch devices use the stage dropdown on each card
- The download panel may show zips as 0 bytes; verify the real file size
- Ideas: editable history entries, favicon (currently a 404), a recruiter contacts directory, reminders via browser notifications
