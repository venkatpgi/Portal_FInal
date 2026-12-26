# PORTAL eCRF — logic, calculations and form linkage reference

> **Form names (PI 2026-12-04, Harsh `ba406b2`):** the portal renamed several forms; these docs
> use the new names. Old → new: Helper 3 FiO₂ Logging → **Form J – Oxygen Related Outcomes**;
> Helper 4 Infect / GI / Hema → **Helper 3**; Helper 5 Metab / Renal / Eye → **Helper 4**;
> Form J External Hospital Outcomes → **Form K**; Form K MRI Brain → **Form L**; Form L Blender
> Data & Summary → **Form M – Blender Data** (frozen); Hospital Course → **Form H12 – Hospital Course** (items
> H12.1–H12.6; PI 2026-12-04, not "H1", which is Form H's Neurological section); AE → **AE List**; Form Y → **SAE Report**; SAE → **SAE List**;
> DMS → **Helper 1 – Daily Monitoring Sheet**. Helper 2 and Forms A–I are unchanged. Database
> tables and web addresses keep their old names (e.g. `/form-k` is the MRI form). File names of
> these chapters (e.g. `04_forms_F_to_L.md`) are unchanged.


This folder documents **how every form's data is derived, checked and passed on**,
from Form A (screening) to Form M (summary), the daily logs, AE/SAE and the
screening logs. It exists for one purpose: **when a number looks wrong, find
where it came from and why.**

It was written from the code as of 30-09-2026 (commit on `main` after
`06b9f68`). Every rule names the file and function that implements it — if
the doc and the code ever disagree, **the code is what runs**; fix the doc in
the same commit.

## Chapters

| File | Covers |
|---|---|
| [01_data_model_and_ids.md](01_data_model_and_ids.md) | Tables per form, ID scheme (screening / enrollment / NR-), site isolation, PII split + encryption, autosave, "saved" vs "complete" flags |
| [02_forms_A_to_E.md](02_forms_A_to_E.md) | Screening, birth/resuscitation, maternal, day-1 postnatal, NICU admission |
| [03_daily_logs_DMS_and_helpers.md](03_daily_logs_DMS_and_helpers.md) | Daily Monitoring Sheet (DMS) and Helpers 2–5: what the DMS feeds, completion %, day numbering, locking and override |
| [04_forms_F_to_L.md](04_forms_F_to_L.md) | Cranial USG, ROP, Form H (morbidities) and its 10 auto-fill domains, Form I checkpoints, Forms J/K/L |
| [05_outcome_suggestions.md](05_outcome_suggestions.md) | BPD, ROP, NEC, brain injury and composite-outcome suggestions; death rules |
| [06_ticks_and_unlocking.md](06_ticks_and_unlocking.md) | Sidebar green ticks, form unlocking, "x / 19 forms" |
| [07_ae_sae.md](07_ae_sae.md) | AE detection (41 terms), grading, SAE reports, IEC/CDSCO documents |
| [08_screening_logs_and_consort.md](08_screening_logs_and_consort.md) | Gestation (Inclusion Criteria) Screening Log, Log of All Births, matching, CR-number rules, CONSORT boxes |
| [09_data_integrity_playbook.md](09_data_integrity_playbook.md) | Known failure modes, checks to run, how to investigate and repair |
| [10_value_ranges.md](10_value_ranges.md) | Plausible ranges for typed numbers: refused on save, warned, data queries (PI 2026-11-12) |

## Trial site vs training site (PI 2026-10-14)
- **portaltrial.in** holds the real trial data. Only staff of **live sites**
  can save there: `LIVE_SITES` env var on the server (default `PGIMER`;
  comma-separated; `*` = all). Any save/change/delete (POST/PUT/PATCH/DELETE)
  by a user of another site gets **403** "…not enrolling in the trial yet…
  Please use the training site" (`deps.refuse_non_live_site_write`, run inside
  `get_current_user`). Reading, `/auth/*` and global roles (superadmin,
  global_scientist / project_scientist) are never blocked. **Add the site to `LIVE_SITES` on its
  go-live day** (then restart the backend).
- **training.portaltrial.in**: same app, own database `icmr_training`,
  `LIVE_SITES=*`, red "TRAINING SITE" bar. Sites not yet enrolling practise
  there; the Android app has a "Training site" switch on the login screen.
- **Logins (PI 2026-10-29):** the trial site's accounts are the master.
  `backend/training_user_sync.py` (timer `portal-training-user-sync`, every
  10 min) copies every account (password hash, role, site, on/off, contact
  fields) to training and switches off training-only accounts. On training
  (`LOGINS_FROM_TRIAL=1`) password changes and Manage Staff writes get 403
  "change it on portaltrial.in", and the first-login password change is not
  asked (`deps.logins_from_trial`). Found 2026-10-29: passwords differing
  between the sites, two Site PIs missing on training, and six placeholder
  accounts plus the old superadmin `portal_admin` still active there.
- Trial start: `backend/trial_dates.py` `TRIAL_START_DATE` (2026-10-14) —
  CONSORT and Log of All Births alerts count from this date (chapter 08).

## Roles and rights (access hierarchy SOP 1 Oct 2026, PI 2026-10-15)
Enforced on the server (`deps.py`, `pii_service.py`); the UI only mirrors it (`utils/roles.js`).

| Designation | App role | Scope | Edits data | Participant identity | Dashboards / AI / CSV | Audit trail |
| --- | --- | --- | --- | --- | --- | --- |
| Global PI (Nodal / main PI) | `superadmin` | All sites | Yes; also accounts, day reopening | All sites | Yes | All |
| Project Scientist (PRS3-M) | `project_scientist` | All sites | **Every Global PI right** (PI 2026-12-26): form entry and correction, delete, consent change, randomised in error, Day 1 date, Manage Staff, restore an SAE report; only the Global PI account itself is out of reach | All sites | Yes | All |
| Technical support (PTS3) | `tech_support` | All sites | No | **None** (`/pii/*` refused, Form C address hidden) | **No** (`/dashboard/*`, report `/document` refused) | All |
| Site PI | `site_pi` | Own site | Yes, incl. delete | Own site | Data quality / site views | Own site |
| Site Scientist (PRS3-NM, PRS2-M) | `site_scientist` | Own site | Yes, incl. delete | Own site | Data quality / site views | No |
| Project Nurse (PN3) | `nurse` | Own site | Yes, **no delete**, no CONSORT | Own site | Data quality only | No |

- Global PI rights (PI 2026-12-26): `deps.GLOBAL_PI_ROLES` = `superadmin` + `project_scientist`; `deps.is_superadmin()` is true for both. Only the Global PI account (`deps.is_global_pi_account`) may create a Global PI account or edit, reset or deactivate one. The Project Scientist's inbox is the PI inbox.
- Read-only roles (`global_scientist`, `tech_support`; the Project Scientist until 2026-12-26): every POST/PUT/PATCH/DELETE is refused (403) except `/auth/*`, `/pii/batch` (a read), `/data-queries/`, `/reports/` (running a report is a read; tech support is refused `/reports` outright) and, for analytics roles, `/dashboard/ai-insights` (`deps.refuse_role_restricted_request`, run inside `get_current_user`).
- Oversight writes for the legacy `global_scientist` (PI 2026-11-26 for the Project Scientist, who now has every right; `deps.OVERSIGHT_ROLES` = `project_scientist` + alias `global_scientist`, `deps.OVERSIGHT_ALLOWED_WRITE_PATTERNS`; not PTS3): Override & Unlock a Helper 2 / 4 / 5 day (reopens it for the site's staff; the Project Scientist's own screen stays read-only), withdraw a Form Y, "Not an AE" on a suggested AE, follow-up clinic details, run all data checks now, at every site. Still Global PI only: Manage Staff, restoring a withdrawn Form Y, the Day 1 date override; still Site PI / Global PI: consent correction, "randomised in error" PPV back to Yes, and every other form entry.
- Trial-wide analytics (CONSORT CSV, safety, baseline, clinical quality, enrolment trend, ops summary, AI Insights) = `CENTRAL_ANALYTICS_ROLES` (Global PI, Project Scientist). Opening the site-scoped views to Site PI / Site Scientist (SOP change 3) is still to do.
- Placeholder roles (`pi`, `scientist`, `deo`, `monitor`) no longer see identity data and are being retired.

## CR number and name rules (PI 2026-10-18)
Enforced by the server on every save where they are entered (Form A, Form B,
Form C, AE form via `pii_service.split_and_store_pii`; Gestation Log; Log of
All Births) — `backend/identity_rules.py`; the pages filter typing the same
way (`utils/maternalUid.js`, `utils/personName.js`, Form A `idFieldRule`).
- CR: PGIMER exactly 12 digits; AMC serial/year (`123/2026`); other sites
  numbers only ("-" or "/" as separators). Blank allowed (CR optional in the
  logs). 422 otherwise.
- Mother's / husband's names: no digits (twins use Birth type / Birth order).
- A value already stored is not re-checked when saved unchanged, so an old
  record with a bad value can still be edited; changing it needs a valid one.
- Consent "Trial run" is retired: removed from the dropdowns, refused on
  save (`main.refuse_trial_run_consent`, 422) and no longer counts as consent
  in `compute_screening_status` (such a record becomes Pending, so Form B is
  refused). A record saved with it opens with consent blank and a notice.

## Report builder (PI 2026-10-24)
`/reports` page, `backend/routers/reports.py`. Pick columns from Forms A–J,
filter (site, tile group such as Randomised, screening dates, trial period
from `TRIAL_START_DATE`), preview 50 rows, download CSV (UTF-8 with BOM, opens
in Excel). One row per Form A; every row starts with site, screening ID,
enrollment number (+ optional Stage). Forms A/B join on `screening_id`, C–J on
`enrollment_id`; if a table has two rows for one baby the latest (highest id)
is used. Day-by-day logs are not offered.
- **Column names** (PI 2026-10-25): the picker shows a plain-English name with
  the variable name in brackets (`backend/report_labels.py`: hand-written
  OVERRIDES, else the variable name with abbreviations expanded). Columns are
  click-to-toggle tiles (no Ctrl). CSV headings: "English (variable)" (default),
  English only, or variable names only (for Stata / R / SPSS).
- **Who**: Global PI and Project Scientist all sites; Site PI and Site
  Scientist own site; nurses and tech support refused.
- **Never offered** (PI: IDs only): any column whose name has the word name /
  contact / phone / mobile / address / email / uid / aadhaar / signature /
  image / photo / pincode / landmark / cr, admission numbers, the
  `pii_service` field lists; and, for blinding, Form I `fio2_0..fio2_10`,
  Form L and Form M. Columns come only from this fixed list (no SQL from the
  browser); an unknown column is a 422.
- Each download is an audit row: action `EXPORT`, table `report`, with the
  columns, filters and row count. Saved reports are kept in the browser only.
- **Column value filter** (PI 2026-11-06): each picked column has a filter
  button listing its values with counts (`POST /reports/values`, among the
  rows the other filters keep); ticked values keep only those rows
  (`filters` in the request; "(blank)" = empty). Nothing ticked = all.
- **Row choice "Consent refused"** (tile `consent_refused`, consent = No;
  these women are also inside Not eligible).

### Ready-made reports (PI 2026-11-06)
Top of the `/reports` page; `backend/ready_reports.py`, endpoints in `main.py`
(`GET /reports/ready`, `/reports/ready/{key}`, `/reports/ready/{key}/download?format=pdf|csv`),
same access as the builder, optional site and screening-date range; each
download is an audit row (`EXPORT`, table `report_ready`). PDF (A4 landscape,
tables + bar charts) or CSV; preview draws the same on the page. IDs only,
nothing by arm. Definitions follow CONSORT (`routers/dashboard.py`):
- **Eligible births to consent** (key `consent`, PI 2026-11-09): first a
  funnel per site. Eligible births = women whose baby was born at 25+0 to
  31+6 weeks (Log of All Births, from the trial start, by date of birth;
  twins = one woman, keyed by site + CR + date of birth). No Form A = none
  of her babies has `match_status` matched / possible_match (matches
  refreshed first, as the CONSORT does). Screened = Form A by screening
  date; not asked = no consent Yes/No, reason = A4 exclusion or gestation
  outside the window, else `reason_not_approached`, else "Consent not yet
  recorded". Then reasons for no Form A (birth-log `reason_not_approached`),
  reasons not asked, and both lists (birth-log row numbers / screening IDs).
  Unlike CONSORT Box 2 "never checked", no Form A counts women, and counts
  them whether or not a Gestation Log entry exists. Then the refusals:
  by site (asked = consent Yes or No), by the staff who
  took consent (their refusals / women they asked), reasons (comma-joined
  reasons counted separately), from whom consent was sought
  (`relationship_to_participant`), list.
- **Exclusions**: out of all Form A; excluded = Box 4a (gestation outside
  25+0 to 31+6 or not recorded) + Box 4b (A4 exclusions); reasons; list.
- **Form completeness**: randomised babies, sidebar green tick per form
  (`enrollment-status`), per site; per-baby list of forms not complete. Forms
  due later count as not complete. (Which items are blank: to follow.)
- **Blender check** (PI 2026-11-11): all Form B to date; per site and blender,
  the enrollment IDs used (randomised + randomised in error), lowest, highest
  and missing numbers (a gap may be an activation never entered; the number
  is the blender's own allocation number, PI 2026-11-11); list of
  babies randomised in error with time, reason and who activated.
- **Follow-up due** (key `followup_due`, PI 2026-11-17): Form I checkpoints
  coming up and windows closed with nothing entered; see "Follow-up due"
  below. Ignores the date range.
- **Data queries** (PI 2026-11-12): a snapshot when generated. Summary by site
  (open new / over 72 h / over 7 days, awaiting sign-off, closed no longer raised /
  confirmed correct), open queries by check, the open list (oldest first,
  awaiting sign-off last) and queries closed in the last 7 days with who and
  why. Dates filter by when a query was first raised. Same people as the Data
  queries page (Global PI, Project Scientist, global scientist, site PI, site
  scientist; site roles see their own site).
- **At a glance**: per site, screened / excluded / not approached / refused /
  eligible (Box 5) / consented / randomised babies / randomised in error
  (not counted as randomised); Form I status at 36 / 40 /
  44 wk (`followup_by_baby`, as Boxes 9-11); outcomes from the Form M
  composite suggestion (`components`): death by 36 / 44 wk, BPD, ROP-Rx, NEC
  ≥ IIA, brain injury, composites 1 and 2 (Yes of known). Reason for loss to
  follow-up: Form I `ltfu36/40/44_reason` (PI 2026-11-06).
- **AE summary for IEC / DSMB** (PI 2026-11-09, monthly, pooled, never by
  arm): `ae_summary.py`; details in chapter 07. Dates = AE start date; a
  "Last month" button sets the previous calendar month. Only the Global PI,
  Project Scientist, Site PIs and Site Scientists (own site; site scientists
  since PI 2026-11-26) can open it.

## Data queries (Phase 1, PI 2026-10-15)
Fixed checks in `backend/data_checks.py` (catalogue `CHECKS`) find problems
and keep one row per problem in `data_queries`. `run_checks()` opens new
ones, resolves those whose problem has gone, reopens resolved ones that come
back, and leaves "confirmed correct" ones closed unless their facts change.
It runs hourly (`run_data_checks.py`, systemd timer) and on demand
(`POST /data-queries/run`, Global PI or Project Scientist). Checks never edit clinical data; facts
and details hold ids, numbers and dates only.
- Age colour from `due_at`: amber after 72 h, red after 7 days. Form
  timeliness checks (Form C / D / E not complete for randomised babies) are
  raised only once 72 h have passed.
- Who (`routers/data_queries.py`): Site PI and Site Scientist their site;
  Global PI and Project Scientist all sites. Nurses and PTS3: none.
- Lifecycle: open → acknowledged → resolved (automatic) or "confirmed
  correct" with a reason. Identity, consent / eligibility and safety checks
  (`second_signoff=True`) need the Project Scientist or Global PI to
  sign off a site's confirmation; they can also reopen it. Every action is
  in the audit log (`table_name='data_queries'`).
- Page: `/data-queries` (`DataQueries.jsx`, CSS prefix `dqy-`); top-bar link
  with the open count (`DataQueriesNavLink.jsx`, red if any is over 7 days);
  dashboard Section 2 Panel 0 (open / amber / red per site).
- "Open entry #N" on a Gestation Log / Log of All Births query opens the log
  at that entry (`/ga-check?entry=N`, `/log-of-all-births?entry=N`,
  `hooks/useEntryFocus.js`): search and filters are cleared, the row is
  scrolled into view and highlighted. Both logs show the entry # column and
  search by name, CR or entry # (`utils/gaCheckSearch.js`).
- Gestation Log entries checked before `TRIAL_START_DATE` raise only the
  "eligible / now eligible, no Form A" queries; their CR-mismatch and
  delivery-not-logged statuses show as "Before trial start" (PI 2026-10-17).
- `FORMA_POSSIBLE_SAME_WOMAN`: two live Form A at one site whose CR numbers
  differ by 1-2 characters (edit distance), with names that do not clearly
  differ and GAs that fit the screening dates (±14 d). Second sign-off.
  Exact CR / hospital-number matches stay with `FORMA_DUPLICATE_ID`.
- Banner on every form (`DataQueryBanner.jsx` in `FormLayout`): open queries
  on the current screening / enrollment id, via `GET /data-queries/for-record`
  (also for nurses, their site; read-only).
- On save: a middleware in `main.py` calls `data_checks_trigger.request_run()`
  after every successful write (except auth, dashboards, users, data queries);
  debounced to one run a minute per worker. `run_checks` takes a Postgres
  advisory lock (`RUN_LOCK_KEY`), so overlapping runs skip. A full run takes
  about 2 s.
- **Daily email** (PI 2026-10-25, `backend/daily_query_email.py`): every day
  at 08:00 IST (`deploy/systemd/portal-daily-query-email.timer`). Site PI and
  Site Scientist get their own site; Project Scientist / Global Scientist and
  the Global PI one all-sites email with a by-site table. Each lists open /
  new (24 h) / red / amber / awaiting sign-off / closed (24 h) counts and the
  new, red and closed queries. **Sent on quiet days too** ("nil to report",
  PI). Runs the checks first. One send per IST day (audit `EMAIL`, table
  `daily_query_email`); `--dry-run` builds without sending, `--only EMAIL`
  sends one test copy (audit `EMAIL_TEST`, does not count). Query text holds
  IDs only, so the email carries no names, CR or phone numbers. Needs
  `SES_SENDER_EMAIL` (trial `.env` only; training never sends). It also
  lists the **urgent items of the safety watch list** (W1, W3, W9, W10, W11, below; IDs only),
  under the same heading as the site summary, "Safety watch list" (PI 2026-11-04).
  Every count tile links to its list (`/data-queries?show=new|red|amber|awaiting|closed24`,
  and the watch list on `/site-summary#watch`); the Data Queries page tiles filter the
  list the same way. After login the portal returns to the linked page.

## Twice-daily report (PI 2026-10-31)

`backend/shift_report.py`, web page `/shift-report`, tablet screen (`GET
/shift-report`, `GET /shift-report/pdf`). Staff click **Generate report** and
share the one-page PDF to the site's WhatsApp group, morning and evening;
nothing is sent automatically (no WhatsApp Business API). Any staff member of
a site, own site; Global PI and central scientists pick a site; PTS3 has no
access. Each PDF is logged in the audit trail (table `shift_report`, action
`EXPORT`).

**Randomised** babies born since the trial start, still admitted or with the
stay ended in the last 7 days. IDs only, never by arm; a nil report is
produced. Three columns:

- **Enrollment ID.**
- **Area admitted:** Location on the latest Helper 4 day that has one, with
  that day of life; "Not recorded" if none. After the stay ends: "Discharged
  <date>" or "Died <date>" (end of stay as in the site summary: Form H, or
  Helper 4 survived the day).
- **Morbidities till date:** every AE term from the AE form and the AE
  detectors, worst grade, plus severe Form F scans not yet in Form H. Items
  not on the AE form are marked "auto-detected".

**Randomised but not in the Log of All Births** (PI 2026-12-10; second
section, red when not nil): randomised babies whose mother's birth is not in
the Log of All Births, with Enrollment ID, Form A ID and date of birth. Same
rule as the BIRTH_ENROLLED_NOT_LOGGED query (`data_checks.enrolled_not_logged`,
chapter 09). Should never happen; listed on every report until the birth is
logged; a nil line otherwise.

Below the babies, **Follow-up coming up**: Form I checkpoints within 14 days
(baby at home) or 7 days (in the NICU), or with the window open (see
"Follow-up due" below).

## Follow-up due (PI 2026-11-17)

`backend/followup_due.py`. Form I is due at 36, 40 and 44 weeks PMA; the
checkpoint date is DOB + (weeks × 7 − GA-at-birth in days) — randomization
GA when saved (`gestation_rand_*`), else screening; Form D NBS when it
differs from that baseline by more than 14 days (`gestation_at_birth.py`) — and the
allowed **window is the date ± 2 days**. A checkpoint is done when Form I has
the method of encounter, a death at that checkpoint, or a reason for loss to
follow-up; a death on or before it (Form H, Helper 4 or Form I) or "Consent
withdrawn" ends the list. Randomised babies born since the trial start.
- **Coming up:** window open, or the date within **14 days** for a baby who
  has gone home (stay ended, alive), **7 days** in the NICU. Shown in the site
  summary (page section + tile + Monday/Thursday email), the twice-daily
  report (second table) and the ready-made report **Follow-up due** (key
  `followup_due`, which also lists windows closed with nothing entered).
- **Overdue:** window closed with nothing entered = site summary missed item M5.
- **Email (babies at home only):** to the site's Site PI and Site Scientists,
  once per baby and checkpoint, 7 days before the date (at once if already
  closer and the window is still open). Sent from the hourly data-check run,
  08:00–20:00 IST, one email per site per run; each send is an audit row
  (table `followup_reminder`, action `EMAIL`, checkpoint in `new_values`).
  IDs only. Training sends nothing (no `SES_SENDER_EMAIL`). No nil email.
  A checkpoint with a date booked on Form H gets the booked-date reminders
  below instead.

## Follow-up calendar on Form H (PI 2026-11-19)

`backend/followup_booking.py`, table `followup_bookings` (one row per baby
and checkpoint), API `routers/followup_bookings.py`, card H12.6 on **Form H12 –
Hospital Course** (`components/formh/FollowupCalendar.jsx`; stays open after
discharge for the next booking; Form I's 36 / 40 wk sections link to it).
- **When:** the saved Form H outcome is one where the baby leaves alive
  (Discharged, Back referred, Discharged home on request, Left Against
  Medical Advice). Built from the saved Form H: if the outcome or discharge
  date on screen is unsaved, the card asks to save Form H first.
- **Rows:** each of 36 / 40 / 44 wk PMA is *done* (Form I has it), *ended*
  (death or consent withdrawn), *in NICU* (the window closed on or before
  the day the baby left: assess it before leaving, record on Form I) or
  *bookable*: a date from the later of the window start and the day the baby
  left, to the window end, with **Clinic visit** or **Telephone**; or a
  reason no date could be fixed (family will call; back-referral hospital will
  arrange; lives far away, telephone later; Other + text). The server refuses
  dates outside that range (422).
- **Required (PI 2026-12-05): only the next check-up.** At discharge the first
  checkpoint still to come (usually 36 wk) needs a date or a reason; 40 wk
  becomes required once the 36 wk assessment is on Form I (or done in the
  NICU), 44 wk once the 40 wk one is (`row.required`; later rows show "book it
  at the N wk assessment", `row.book_at`, and may be booked early). The web
  form will not **Submit** Form H until the required one is booked (Save still
  works). Data query `FOLLOWUP_NOT_BOOKED` ("Next follow-up date not booked",
  24 h after it becomes required, while its window is still to come).
- **Clinic visit or telephone call (PI 2026-12-05):** the parent slip says it
  for each check-up in capitals (CLINIC VISIT: come to the clinic / TELEPHONE
  CALL: we will call you), shows the clinic address only when there is a
  clinic visit, and a later check-up not yet booked reads "Fixed at the N-week
  check-up". The follow-up list shows "Booked 04 Dec 2026: clinic visit" /
  ": telephone call" (timeline) or "(Clinic visit)" / "(Telephone)" (list).
- **Emails (Site PI + Site Scientists, IDs only, hourly / on-save run):**
  *booked* once the calendar is complete, again whenever it changes (any
  hour; audit table `followup_booking_notice`); *reminder* 2 days before a
  booked date (`followup_booking_reminder`); *missed* the day after a booked
  date with nothing on Form I (`followup_booking_missed`). Reminder and
  missed only 08:00–20:00 IST. Training sends nothing.
- **Data queries:** `FOLLOWUP_NOT_BOOKED`, `FOLLOWUP_BOOKED_MISSED` (resolves
  once Form I is entered), `FOLLOWUP_BOOKING_OUTSIDE_WINDOW` (a booked date no
  longer fits after the discharge date, DOB or GA was corrected: book again).
- **Shown** after the status in the site summary, twice-daily report and
  Follow-up due report ("Discharged 19 Nov 2026 · Booked 03 Dec 2026 (Clinic
  visit)" or "· Not booked: <reason>").
- **Parent slip:** "Print parent slip" (once complete) makes a one-page PDF
  for the family: booked dates, how, the window ("any day ... to ..."), and
  the site's clinic place, days/times and phone (`followup_clinics`, set on
  the card by the Site PI or a Site Scientist; blank lines if not set). It
  carries the baby's name only when the user may see that site's PII; each
  print is an audit row (`EXPORT`, `followup_slip`).
- **Clinic days (PI 2026-11-24):** the site's clinic weekdays
  (`followup_clinics.weekdays`, e.g. "Wed,Fri"; PGIMER Wednesday or Friday,
  2 pm) are offered as one-tap buttons in each row (`clinic_days`: those
  weekdays from the earliest to the latest allowed date; Clinic visit is set
  too). A window with no clinic day says so (book a telephone call or a
  special appointment); a Clinic visit on another day is allowed, with a note.

## Enrolment status (PI 2026-10-31)

`backend/enrolment_status.py`, `GET /shift-report/enrolment`, on the
Twice-daily report page and tablet screen; same access. Replaces the 8-to-8
message nurses typed by hand. Counts only, for the last finished 8 am-8 pm or
8 pm-8 am (India time); no running totals (PI). The rules for which time
places a record in the window are in the file's header. A record whose own
date and time fall in a window already reported is not picked up later.

## Site summary (PI 2026-10-26)

`backend/site_summary.py`, page `/site-summary` (`GET /site-summary`), email
**Monday and Thursday 08:00 IST** (`deploy/systemd/portal-site-summary.timer`),
same recipients as the daily email; nil summaries are sent. Covers
**randomised** babies born since the trial start (Form B `randomised`; PPV
babies who were not randomised are left out), never by arm. The email shows
enrolment IDs only; the page also shows "Baby of <mother>" (or the Form E
baby name) to viewers who may see that site's PII (`can_view_pii_for_site`),
and the mother's name on Form B-missing rows. The W / M codes below are
internal: page and email show only the rule name (PI 2026-10-26).
The count tiles on the page and in the email go to their list
(`/site-summary?site=<site>#watch|advisory|active|missed|followup|census`; overdue
queries to `/data-queries?show=red`) (PI 2026-11-04).
**Rule-based only, no AI.** Rules approved by the PI (rule sheet
https://claude.ai/artifact/MSSUiC1sRbvQMqN2V6fNmZ ):

| Rule | Fires when |
|---|---|
| W1 Serious AE not reviewed for SAE | AE grade ≥ 3 on the AE form with "Converted to SAE" blank ("<AE> grade N reported on DD/MM/YY: SAE decision not recorded", date = AE start date), or auto-detected grade ≥ 3 whose term is not on the AE form |
| W2 Grade going up | a term's grade is higher than at the last live send (grades kept in the audit row, table `site_summary`) |
| W3 Severe brain scan not in Form H | `detect_pending_cranial_usg_findings` (IVH III/IV, cPVL ≥ II) |
| W4 Proven infection | culture-positive sepsis or meningitis starting in the last 7 days |
| W5 Suspected NEC | Helper 3 NEC suspected / stage I in the last 7 days and no stage IIA+ anywhere |
| W6 Grade 2 band | last 3 days: Na 120–129 or 151–160, K 6.5–8.0, AKI stage ≥ 2; last 7 days: glucose 20–40 on ≥ 2 days or any < 20 |
| W7 Escalating support | invasive ventilation (intubated or SIMV/AC/PSV/HFOV) or inotropes started in the last 3 days (previous day logged without it) |
| W8 Acute event | Helper 2 pneumothorax, pulmonary haemorrhage, shock, clinical / EEG seizure in the last 7 days |
| W9 Death without SAE report | died (Form H outcome or Helper 4) and no Form Y report with a diagnosis that records the death (Death ticked or outcome Fatal; PI 2026-10-31) |
| W10 SAE deadline | SAE list row: 24-h notification blank after the start day; the "14 days" date blank within 3 days of, or past, start + 14 days |
| W11 Converted to SAE, no report | AE row answered Converted to SAE = Yes with no Form Y for that term (urgent item) |
| W12 Grade 4-5 AE marked not an SAE | AE row grade 4 or 5 answered Converted to SAE = No: confirm it meets no seriousness criterion (PI 2026-12-04) |
| A1 Review AE grade (advisory, PI 2026-11-04) | AE form row with grade 1–2 or no grade and "Converted to SAE" blank: "review and confirm the AE grade" (blank: "grade not recorded"). Own "Advisory" list and tile; not on the watch list, not in the daily email |
| M1 / M7 / M8 | existing Dashboard tasks: daily logs ≥ 2 days missing, Form C missing, delivered without Form B |
| M2 Cranial USG | a Form F schedule window (< 28 wk or < 1000 g: Day 1–3, 4–7, 10–14, 28, 36 and 40 wk PMA; else Day 4–7, 10–14, 28, 40 wk PMA) ended 2 days ago with no scan in it (± tolerance), skipping windows after the stay ended |
| M3 | Helper 2 IVH / cPVL flag and no Form F scan |
| M4 ROP | no real Form G visit by DOL 30 (national ROP operational guidelines, RBSK / NPCB); auto-suggested visit unfilled. Left the NICU before a screen: only in the first summary after the stay ended (PI 2026-11-25), then the outpatient screen is on the Follow-up list until Form G records one |
| M5 | Form I 36 / 40 / 44 wk checkpoint window (date ± 2 days, PI 2026-11-17) closed with no encounter method, death or loss-to-follow-up reason recorded |
| M6 | Form H incomplete 48 h after discharge / death (**not Form I** (PI 2026-11-25: filled at the 36 / 40 / 44 wk checkpoints, M5 and the Follow-up list) and **not Form M**: it is filled after unblinding) |
| M9 | one item per suggested AE (from data already entered: daily-log values over a grade threshold, transfusions, Form D / H diagnoses) whose term is not a row in the Adverse Events table, with its evidence; cleared by adding the row or by the Site PI / a Site Scientist / the Project Scientist / the Global PI marking it "Not an AE" with a reason (`ae_dismissals`, `POST /adverse-events/suggestions/{id}/dismiss`, undo possible; a dismissed term is also left out of the AE scan, W1 and the reports) |
| M10 | red data queries (count per site) |

AE-form rows are matched to terms by key, CDISC / MedDRA code ("C154928 |
10082059") or term name (`term_of`), because the AE form's "No." is free
text. Gestation is Form B's (no NBS override). `--dry-run` / `--only` /
`--force` as for the daily email (audit `EMAIL` / `EMAIL_TEST`; a test does
not move the W2 baseline).

## Audit trail for every form (PI 2026-10-26)

`backend/audit_trail.py`: an after_flush listener writes one `audit_log` row
per insert / update / delete on every table except `audit_log`, `screenings`
(Form A is audited by hand in main.py), `data_queries` (system-generated)
and `users`. UPDATE stores only the changed columns, old and new. The user
is the request's login (`deps.get_current_user` sets `db.info["audit_user"]`);
scripts are "system". Identity is never stored: encrypted columns, names,
UIDs, contacts, address, annual number and signature images are written as
"[redacted]"; `participant_pii` keeps only its keys. Bulk `query().update()`
/ `delete()` bypass it (only the legacy `/respiratory-log-bulk`). On only
where `AUDIT_ALL_FORMS=1` is in the backend env file: training from
2026-10-26, trial from 2026-10-28. Before then only Form A, day-log override
unlocks, data queries and emails were audited.

## Glossary

| Term | Meaning |
|---|---|
| **Screening ID** | Form A id, `<site code>-<4 digits>`, e.g. `01-0023`. Issued by the server (`main.generate_screening_id`) only once GA is known and inside 25w0d–31w6d. |
| **Enrollment ID** | Randomised baby id, `<site code>-<blender A–D>-<3 digits>`, e.g. `01-B-123`. **Typed by the nurse on Form B** (no generator); valid format `^\d{2}-[A-D]-\d{3}$` (`baby_uid_duplicate.ENROLLMENT_ID_PATTERN`, `frontend utils/enrollmentId.js`). |
| **NR- id** | `NR-<screening id>`, auto-assigned by the server to a birth that was **not randomised or needed no PPV** (`main.resolve_birth_enrollment_id`). Used as that baby's enrollment id everywhere. |
| **Site code** | PGIMER 01, GMCH 02, IOG 03, AFMC 04, GMCH-A 05, AMC 06 (`main.CANONICAL_SITE_ID_MAP`). |
| **DOB / Day 1** | NICU Day 1 = date of birth. Day N = DOB + (N − 1). Form E also stores a nurse-entered "Day 1 Date" (`nicu_admission.day1_date`), which should equal DOB. |
| **NICU working day** | The current NICU day, where **before 08:00 counts as the previous day** (`frontend utils/datetime.nicuDayNumberFromDay1`, `backend form_completion.nicu_day_today`). Clinical time is **IST** (`backend clinical_time.py`); the server clock is UTC. |
| **PMA checkpoint** | Date the baby reaches 36+0 / 40+0 / 44+0 weeks PMA = DOB + (weeks×7 − GA-at-birth days) (`main._pma_target_date`). **GA-at-birth** = randomization GA on Form B when present, else screening GA; use Form D NBS only when \|NBS − baseline\| > 14 days (`gestation_at_birth.py`, web `utils/gestation.js`, mobile `form_f_logic.dart`). |
| **DMS** | Daily Monitoring Sheet (`minimal_monitoring_day_logs`), the bedside scratchpad — was "Helper 1". |
| **Helper 2 / 3 / 4 / 5** | Resp-CV-Neuro daily log / FiO₂ AUC / Infect-GI-Hema daily log / Metab-Renal-Vasc-Eye daily log. **Some backend names still use older numbering** — e.g. `mml_helper5_autofill.py` is Helper 4 today; always check the route, not the name. |
| **Suggestion** | A value the system proposes from other forms. Either fills a blank field (Form H / Form I prefill) or waits for an **Apply** click (BPD, NEC stage, Form M composites, Form G item 18). Never overwrites a saved answer except via an explicit "Force refill". |

## How to use this when data looks wrong

1. Identify the **field** and the **form** it shows on.
2. Look it up in the chapter for that form: it says whether the value is typed, derived, or suggested, and from which source.
3. If derived: check the **source** record(s) named there (the playbook, chapter 09, has read-only queries).
4. If the source is right but the field is wrong: the field was probably **answered before the source existed** (fill-if-blank never overwrites) — use the form's Force refill / Apply, or correct by hand.
5. If the source itself is wrong, go one step further upstream and repeat.


## Follow-up list (PI 2026-11-25; baby by baby from 2026-11-26)

Left panel / top menu **Follow-up list** (`/follow-up`, `FollowupList.jsx`,
`GET /followup-list/timeline`, `backend/followup_timeline.py`), for all site
staff (own site) and the central team; the baby's name only with PII rights.
**One card per randomised baby**, most urgent first: GA, date of birth, now
(DOL and PMA, or died), where (Helper 4 location / discharged), next due item,
then its time points worked out from DOB, GA and PMA, in date order, with what
to document, the date / window and the status:

| Time point | Date | To document |
|---|---|---|
| Day 3 (72 h) | DOL 3 | Form I: resp support 0.5–72 h, early-onset sepsis |
| Day 7 ± 1 | DOL 6–8 | Form F cranial USG 1; Form I death ≤ 7 days; Form B baby UID, admission no. and (PGIMER annual no., AMC logbook serial, IOG SNCU no.; none at GMCH / GMCH-A) by DOL 7 (PI 2026-11-26) |
| Day 28 ± 2 | DOL 26–30 | Form F cranial USG 2; Form I death ≤ 28 days |
| DOL 30 | by DOL 30 | Form G first ROP screen |
| 34 wk PMA | the day | Form L MRI subset allocated by the portal: YES (with the 40+0–44+0 wk MRI window) or NO; before then the date it will be allocated (PI 2026-12-22, chapter 04) |
| 36 wk PMA | ± 2 days | Form I visit: death, BPD, NEC, IVH / cPVL, ROP |
| Discharge | when it happens | Form H; Form I overall; final cranial USG if before the 40 wk window; follow-up booked; Form B designated gender if sex at birth is DSD (also on the death row; PI 2026-11-26) |
| 40 wk PMA (TEA) | ± 2 days | Form I visit; Form L MRI (subset, 40+0 to 44+0 wk); final cranial USG (40 ± 1 wk) if still admitted |
| 44 wk PMA | ± 2 days | Form I visit incl. death after discharge |

Status: Done, Booked (Form H calendar), due in N days, due now, Overdue / Scan
missing / Not entered, at discharge, not applicable (after a death, not in the
MRI subset, left before the window). The **Show** filter filters lines, not
just babies (PI 2026-11-26): "Due in 14 days or overdue" (default) shows only
overdue lines and open lines dated within 14 days (`soon` on each item), "Overdue
only" only overdue lines; done, not-applicable and at-discharge lines are left
out of both and a baby with no line left is hidden. "Everything" shows every line
of every randomised baby, with "Hide done lines". Find by ID / name.
**Calendar** view (PI 2026-11-26): month grid (Monday first) with each day's
babies (worst status colour, ×N tasks); click a day for its tasks grouped by
baby; Overdue and Due now (window already open, dated on or before today) panels above, closed until tapped. A task sits on its item
date: a scan window's first day, a deadline (DOL 7 IDs, DOL 30 ROP), a checkpoint
date, or a booked visit's booked date. At-discharge lines are not on the
calendar. The old row-per-assessment API (`GET /followup-list`,
`followup_list.py`) stays for the outcome matrix and the Form I visit rules.

## Census location (PI 2026-11-25)

Site summary census and tiles say **Admitted** with the latest Helper 4 Location
(e.g. "Admitted: Nursery (Helper 4, DOL 39)"), the same source as the twice-daily
report, instead of "In NICU" for every admitted baby.

## Form Y withdrawn: entered in error (PI 2026-11-25)

The Site PI (own site), the Project Scientist (PI 2026-11-26) or the
Global PI can withdraw a Form Y with a reason (`POST /sae-report/{id}/withdraw`;
only the Global PI can restore with `restore: true`).
Columns `withdrawn_at / _by / _reason`. The report stays (audit trail, shown
"withdrawn" with a red banner, no edits) but is left out of the monthly AE / SAE
summary, dashboard safety tables, site summary (W9 / W11), death alerts, the
14-day banner and the prior-reports list of the CIOMS document.


## Clean-up 26 Nov 2026 (PI)

- **Go to another baby:** the forms sidebar has a search box at the top
  (`components/QuickSwitch.jsx`): enrolment / screening number or the mother's
  name (names only with PII rights, same lists as View Entries). Picking a baby
  saves the current form and opens the same form for that baby (forms keyed by
  enrolment number), else Form A / Form B by screening id, else Form A.
- **Birth log possible match answered:** when the `BIRTH_POSSIBLE_MATCH` data
  query is confirmed correct ("different woman"; awaiting or after the second
  sign-off), the Log of All Births shows "Checked: different woman", it is no
  longer an alert (`/birth-log/alerts`, the alert count), and the Eligible births
  to consent report counts that birth as having **no** Form A
  (`birth_log_matching.checked_possible_matches`).
- **H12 counts default to 0:** with a discharge date, NICU / O₂ / Vent / CPAP /
  PN days with nothing in the logs are filled as 0 (not blank); the empty boxes
  show a grey 0 before then. Age at full feeds and discharge weight stay blank
  when the logs have no answer.
- **Twins / triplets open the right baby (PI 2026-11-26; twin 2 entries had
  gone into twin 1):** View Entries shows a mother's babies as B1 / B2 buttons
  in the Enrollment ID column; the selected baby drives the form dots,
  completion, next action and the expanded Forms panel, and every form opens
  for that baby (Form B of baby 2+ = `/form-b/<screening>/<n>`). Searching a
  twin's number selects that twin. Tile pop-up rows for baby 2+ open that
  baby's Form B. The "Go to another baby" box lists each baby separately. Every
  baby form of a multiple birth shows a coloured bar "Twin 2 of 2 · <ID>:
  everything on this page is for baby 2" (`components/TwinBanner.jsx`).


## Outcome matrix (PI 2026-11-26, redesigned the same day)

Left panel / top menu **Outcome matrix** (`/outcome-matrix`, `OutcomeMatrix.jsx`,
`GET /outcome-matrix`, `backend/outcome_matrix.py`) and the ready-made report
**Outcome matrix** (`outcome_matrix`, PDF / CSV: one table per section).
Global PI, Project Scientist, Site PIs and Site Scientists (own site). One row
per randomised baby born since the trial start.
- **Columns = every Form I item, in the order it happens** (`SECTIONS`, `ITEMS`):
  at birth (I.1: PPV, 100% O₂, compressions, intubation, time to breathing,
  HIE) → first 72 h – 7 days (resp support 0.5–72 h, EOS, death ≤ 7 d) → up to
  28 days / the stay (LOS, culture-positive sepsis, death ≤ 28 d) → 36 wk PMA
  (visit, death, BPD Jensen + NICHD, NEC, IVH, cPVL, ROP, ROP treated) → 40 wk
  (visit, death 36–40, NEC, IVH, cPVL, ROP, treated, MRI at TEA) → 44 wk
  (visit, death 40–44, NEC, IVH, cPVL, ROP, treated) → overall (support days,
  sepsis, death in hospital / after discharge) and composites 1 and 2. A
  "Key outcomes (summary)" view keeps death, BPD, NEC, brain injury, ROP
  treated, MRI and the composites (Form M composite rules). The "Outcomes"
  drop-down shows one section or all.
- **Values:** Form I's saved answer; where blank, the same fill-in Form I uses
  (`main._form_i_suggestions`: Form B for I.1, post-resus / resp / infection /
  survival checks for I.2 and I.6, the 36/40/44 wk assessment suggestion).
  Dashed outline / "*" = not yet saved on Form I.
- **Cell text says the answer** ("Yes · 03 Nov 2026", "No", "Grade 2", "5",
  "due 15 Dec 2026", "at discharge", "not entered", "—"); colour only backs it
  up. Due: birth items at birth (blank = "not entered"), 72 h items day 3,
  ≤ 7 d day 7, ≤ 28 d day 28, LOS / culture / overall at the end of stay,
  checkpoint items at 36 / 40 / 44 wk (+2 days). Items due after a death are "—".
- **Number items** (time to breathing in seconds; ventilation / CPAP / HFNC /
  NIPPV days) show the number; their totals give "Median 5 d (0–21) · 15
  babies" (`summary_texts`).
- **Totals row in words** per column ("Yes 2 · No 21 · Due 3"), all arms
  together; never by arm. Filters: overdue / not entered, still due, not yet on
  Form I.
