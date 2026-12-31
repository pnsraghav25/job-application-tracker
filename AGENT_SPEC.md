# Agent Spec: writing to the Job Tracker Google Sheet

Give this file to the AI agent. It describes exactly which tabs the agent may write, the columns, and the rules.

## 1. Ownership (most important)
| Tab | Who writes | Agent may… |
|---|---|---|
| Applications, Profile, Lists, Settings | Tracker app only | **Never write.** The app clears and rewrites Applications on every save, so anything the agent adds there is erased. Reading Applications and Lists is fine. |
| Agent_Jobs | Agent appends; app updates review columns | Append new rows. Never edit `Review Status`, `Tracker ID`, `Reviewed At` on existing rows. |
| Agent_Inbox | Agent appends; app updates review columns | Append new rows. Never edit `Review Status`, `Reviewed At`, `Matched Tracker ID` on rows the user has reviewed. |
| Agent_Runs | Agent only | Append one row per task per run. Delete rows older than 60 days. |

Create the tabs once by running `setupAgentSheets()` in the Apps Script editor. Columns are read **by header name**, so order does not matter, but header text must match exactly.

## 2. Agent_Jobs (one row per job posting)
| Column | Format / rule |
|---|---|
| Job Key | **Required, unique.** `platform:externalId` (e.g. `linkedin:3901234567`); if no ID, `company|role|location` lower-cased. Skip the job if this key already exists. |
| Discovered At | `YYYY-MM-DD HH:mm` (IST) |
| Platform | LinkedIn, Naukri, Instahyre, Company Site, Wellfound, Indeed, Other |
| External Job ID | Portal's own ID, if any |
| Company, Role, Location | Plain text |
| Work Mode | Remote / Hybrid / Onsite |
| Employment Type | Full-time / Contract / Internship |
| Experience Required | e.g. `2-4 yrs` |
| Tech Stack | Comma-separated: `Python, Spark, SQL` |
| Listed CTC | Exactly as on the posting (e.g. `12-18 LPA`); blank if not shown |
| Expected CTC Min / Max | **Numbers in LPA** (e.g. `14`, `20`) from web research; blank if nothing reliable found |
| CTC Unit | Always `LPA` |
| CTC Basis | Experience + role + city used, e.g. `2 YOE, Data Engineer, Bangalore` |
| CTC Sources | `;`-separated site names or URLs |
| CTC Confidence | High / Medium / Low |
| CTC Notes | Optional |
| Posted Date, Apply Deadline | `YYYY-MM-DD`; blank if unknown |
| Job URL | Direct posting link |
| JD Summary | 1–3 sentences |
| JD Text | Full description (max ~45,000 chars) |
| HR Name / HR Email / HR LinkedIn / HR Phone | Only if shown publicly. **Never guess.** |
| Match Score | 0–100 vs. the user's profile |
| Match Reasons | Short text |
| Review Status | Write `New` on insert. App changes it to Shortlisted / Applied / Dismissed. |
| Tracker ID, Reviewed At | Leave blank (app fills) |

### Expected CTC research rules
1. Search salary sites (AmbitionBox, Glassdoor, Levels.fyi, 6figr, Naukri salary pages) for **company + role + experience + city**. If company data is thin, fall back to **role + experience + city** and say so in CTC Basis.
2. Report **total annual CTC in LPA** (fixed + variable), not in-hand. Convert monthly (×12 / 1e5) or other currencies to LPA; if you can't convert reliably, leave blank.
3. Confidence: **High** = 3+ sources agree within ~20% for this company; **Medium** = 2 sources or role-level data only; **Low** = 1 weak source.
4. Never write a guess as a number. No data → blank Min/Max and Confidence `Low`.
5. Research CTC once per Job Key, not on every run.

## 3. Agent_Inbox (one row per recruitment message)
| Column | Format / rule |
|---|---|
| Event Key | **Required, unique.** `gmail:<messageId>` or `linkedin:<threadId>:<timestamp>` |
| Received At | `YYYY-MM-DD HH:mm` |
| Source | Gmail / LinkedIn |
| Channel | Email / InMail / Message |
| Sender Name / Sender Email / Sender Profile | As received |
| Company, Role | Best detection; blank if unsure |
| Subject | Email subject or first line |
| Message Summary | 1–2 sentences, no sensitive data |
| Category | Interview Invite / Assessment / Rejection / Offer / Recruiter Outreach / Follow-up / Other |
| Suggested Stage | **Exact** stage name from the `Lists` tab (e.g. `Round 1 Selected`); blank if none applies |
| Action Required | e.g. `Confirm slot`, `Submit assignment` |
| Action Date | `YYYY-MM-DD` or `YYYY-MM-DD HH:mm` (include time for interviews) |
| Matched Tracker ID | `APP-xxx` from Applications if confidently matched (company + role), else blank |
| Matched Job Key | Job Key from Agent_Jobs if it relates to a discovered job |
| Match Confidence | High / Medium / Low |
| Message Link | Gmail / LinkedIn URL |
| Review Status | `New` on insert |
| Reviewed At | Blank |

## 4. Agent_Runs (one row per task per run)
| Column | Format |
|---|---|
| Run ID | e.g. `run_20261231_0900_jobs` |
| Started At / Ended At | `YYYY-MM-DD HH:mm` |
| Task | Job Search / Gmail Monitor / LinkedIn Monitor / CTC Lookup |
| Status | Success / Partial / Failed |
| Sources Checked | e.g. `LinkedIn, Naukri · 6 queries` |
| Items Found / New Rows Added / Duplicates Skipped | Numbers |
| Errors | Short text; blank if none |
| Summary | One line |

Retention: delete rows whose Started At is older than 60 days (or run `installAgentRunsPruneTrigger()` once in Apps Script to do it nightly).

## 5. General rules
- Append only; deduplicate by Job Key / Event Key before writing.
- Prefix any value starting with `=`, `+`, `-`, `@` with `'` so Sheets doesn't treat it as a formula.
- Leave unknown fields blank. Don't invent HR details, CTC, dates or matches.
