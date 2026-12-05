# 07 — Adverse events (AE) and serious adverse events (SAE)

Severity scale: **INC Neonatal Adverse Event Severity Scale (NAESS) v1.0**
as reorganised by the PI (`AdvEvents_26.08.26_VSedits_26aug2026.docx`).
Definitions and grade text: `backend/ae_reference.py` `AE_DEFINITIONS`
(41 terms, stable lowercase keys).

## 1. AE candidate detection (`GET /adverse-events/candidates/{id}`)

The AE form's "Scan daily logs / Form H" button asks for **candidates**; they
are added as suggested rows (badge "auto-detected", evidence quoted) and
**never saved until a person saves the AE form**. The page sends the rows on screen
(`POST /adverse-events/candidates/{id}`) and skips a candidate the form
already records (`ae_terms.duplicate_of`, PI 2026-10-26): same term, matched
by key, CDISC / MedDRA code or name (case, spacing, a bracketed abbreviation
and a leading "Neonatal" / "Infantile" ignored), and its start within 3 days
of the row's start..end, or a start date missing. The scan message names the
skipped ones and their row numbers. A later episode of the same term is
still offered. **What a scanned row holds (PI 2026-12-04):** name; Definition
number = the INC scale's S.No with its code, "35 (C154922 | 10052818)", or
the S.No alone, "62" (`ae_terms.SCALE`, `definition_text`, read from
`PORTAL_Trial_v2_AdvEvents.pdf`; candidates carry it as `definition_code`);
start date from the source form; **end date always blank** (the nurse enters
it); severity text + grade only when the detector grades the event, else both
blank with a page note "Grade not set by the scan". Empty rows on the form
(the one YES adds) are filled, not skipped. Grade 5 (death) is never
auto-assigned; a grade the scale leaves undefined steps down to the highest
defined grade below it (`_resolve_grade`).

| Domain | Detector (`ae_reference.py`) | Terms | Source | Auto-grade |
|---|---|---|---|---|
| 1 | `detect_metab_renal_vasc_eye_candidates` | hyper/hyponatraemia, hyperkalaemia, hypo/hyperglycaemia, hypo/hyperthermia, AKI | Helper 4 values (hard thresholds) | yes, from the numbers / KDIGO stage |
| 2 | `detect_form_h_morbidity_candidates` | IVH, PVL, NEC, BPD, ROP, PDA | **Form H only** (adjudicated) | IVH grade→G1–4; PVL→G1–3; NEC Bell IIA–IIIA→G3, IIIB/surgery→G4, stage I detect-only; ROP treated→G3; PDA none/medical/surgical→G1/2/3; BPD detect-only |
| 3 | `detect_infection_candidates` | culture-positive / culture-negative sepsis, meningitis | Form H infection episodes; else the infection windows | episode→G2 floor; meningitis→G3; lone positive culture detect-only |
| 4 | `detect_form_h_heme_candidates` | hyperbilirubinaemia, anaemia, thrombocytopenia | Form H per term; else Helper 3 treatments | BIND→G4; exchange/DVET→G3; phototherapy→G2; PRBC→G3; platelets→G2 |
| 5 | `detect_form_h_neuro_seizure_candidates` | clinical / EEG seizure | Form H | detect-only |
| 6 | `detect_form_h_cv_shock_candidates` | shock, coagulopathy (weak signal: FFP/cryo) | Form H, else Helper 2 | detect-only |
| 7 | `detect_resp_misc_candidates` | pneumothorax, pulmonary haemorrhage, PPHN, apnoea, feeding intolerance, cholestasis, ventriculomegaly/hydrocephalus, extravasation | Form H per term (an explicit Form H "No" suppresses the day-log fallback), else day logs | detect-only |
| 8 | `detect_domain8_candidates` (PI 2026-10-27) | HIE; hypotension; thromboembolism; administration-site complication; RDS; VAP; UTI; bone-joint infection; osteopenia | HIE: Form I `hie_grade`. Hypotension, line thrombosis / phlebitis: Form H. RDS: surfactant given (Form D, else first Helper 2 day). VAP: Form H infection episode "VAP" or VAP count, else Helper 3. UTI: Form H episode UTI focus or urine culture. Bone-joint: Form H episode focus. Osteopenia: Form H, else Helper 4 "suspected" | HIE Mild/Moderate/Severe→G1/2/3; the rest detect-only |

**Not detected (enter by hand on the AE form; PI 2026-10-27):** porencephalic
cyst (Form F free text only) and the document terms no form captures:
irritability, sedation, brain abscess, stroke, systemic hypertension, sinus
tachy/bradycardia, tachy/bradyarrhythmia, oedema, myocarditis, respiratory
insufficiency, air leak / PIE, lung collapse, subglottic stenosis, pleural
effusion, aspiration, diarrhoea, vomiting, GI bleeding, spontaneous intestinal
perforation, constipation, gastroenteritis, peritonitis, hepatic failure,
liver abscess, rash, fever, neutropenia, polycythaemia, hearing loss, nasal
trauma, nephrocalcinosis, gangrene, accidental injury, inguinal hernia,
pressure sore, and "any other AE". DIC is only suggested through the
coagulopathy check (FFP / cryo given).

Advisory (never a candidate): `detect_pending_cranial_usg_findings` — a severe
Form F finding (IVH III/IV or cPVL ≥ II) not yet reflected in Form H.

Known gap: hyperglycaemia from Helper 4 only sees readings > 180 mg/dL
(the day-log field only stores abnormal values); DMS readings use > 125.

## 2. AE form (`adverse_events`)
- One record per baby; `events` list: description (column "Name of adverse
  event"), definition (S.No / code), start/end, severity description, grade
  (1–5), converted to SAE.
- **Grade and SAE (PI 2026-12-04).** An AE of grade 4 or 5 is usually an SAE:
  the AE list notes it under "Converted to SAE" when that is not Yes, and the
  save message lists such rows (and grade 1-2 rows marked Yes); not a block.
  Site summary W12 flags grade 4-5 rows answered No (W1 already flags a blank
  answer at grade 3+). The SAE Report's AE picker lists grade 4-5 AEs first and
  grade 1-3 / ungraded AEs apart, with a warning on the SAE when one is used.
  The AE list's "Linked to SAE report → Apply: Yes" now covers every SAE of a
  "Several SAEs" report (it read only the first).
- "Any adverse event reported?" starts at **No** on a form never saved (PI
  2026-12-04); a saved form keeps its answer. YES opens the table. The daily-log
  scan fills the table only after YES is chosen; with NO or blank it shows
  "Choose YES … first, then press Scan" and adds nothing.
- An event that an SAE report is linked to shows "Linked to SAE report" with
  **Apply: Yes** for "Converted to SAE" (never automatic; staff answer it).
- **Save rules (PI 2026-10-26, `main._clean_ae_events`, web + mobile + API):**
  rows with nothing in them are dropped; a row with a grade, date or SAE
  answer but no event (description, or a definition other than "NA") is
  refused with its row number ("enter the event (term) or delete the row").
- **Grade from the severity text (PI 2026-11-03, `main._fill_ae_grades`, web +
  mobile + API):** a blank grade is taken from severity text that starts
  "Grade N" ("Grade3:" too), on a new row or when the severity text is
  edited. Prospective only: grades saved blank before 2026-11-03 are not
  filled on opening or re-saving; the site scientist enters them by hand. A
  grade picked by hand is never changed. If the box and the text disagree,
  the form shows "Text says Grade N" under the box.
- **Start and end dates (PI 2026-11-07, `main._check_ae_dates`, web + mobile +
  API):** a save is refused, naming the row, when the end date is before the
  start date or a date is not a real date (typing a short year once saved
  "2-10-30"). The server checks only new rows and rows whose dates this save
  changed, so older rows do not block a save; the web form flags every row
  ("Before the start date" / "Date not valid" under End date), won't save until
  they are fixed, and its calendar offers no end date before the start.
  **PI 2026-12-04 — date rules for all three safety forms (`backend/safety_dates.py`
  = `frontend-app/src/utils/safetyDates.js`; limits from
  `GET /enrollment/{id}/date-limits` = date of birth, end of stay from
  `stay_end.py`, today in India):**
  | Form | Date | Not before | Not after |
  |---|---|---|---|
  | AE list | start | date of birth | end of stay, today |
  | AE list | end (needs a start) | start | death in hospital, today (may be after discharge) |
  | SAE list | start | date of birth | end of stay, today |
  | SAE list | end | start | death in hospital, today |
  | SAE list | 24-h, initial, 14-day, resolution notification | start | today |
  | Form Y | onset (6a) | date of birth | end of stay, today |
  | Form Y | end (7a) | onset | death in hospital, today |
  | Form Y | report (3), death (13b), reporter (23), investigator (24a) | onset | today |
  | all | "Form completed" date | date of birth | today (page only) |
  PI 2026-12-04: an AE / SAE can outlast the stay, so end dates may fall
  after discharge, but never after a death in hospital; start / onset dates
  stay within the stay. Paperwork dates may fall after discharge or death.
  The day of birth / death itself is allowed. AE grade 5 needs a recorded
  death (Form H or Helper 4). Server: refused (422, row and date named) for
  new rows and changed dates / grades only, so rows saved earlier never block
  a save. Page: the calendars offer only allowed days, a typed date outside
  them is not taken, each box shows its problem, and Save lists them. Form Y
  also notes a date of death that differs from the one Form H / Helper 4
  record (a warning, not a block: the report may be urgent).

- **Two people saving the same AE form (PI 2026-10-29, `list_merge.py`):**
  every row has a hidden `row_id`; the page sends the rows as it loaded them
  (`base_events`) and the server merges row by row with what is stored now.
  A row only one side changed keeps that change; rows added or deleted by
  the other person are kept / stay deleted; a row **both** changed differently
  → 409 "Someone else saved this AE form while you had it open (who, when)
  and changed the same row: X. Nothing was saved. Reload …". Found on
  01-B-001: the PI's Hyperthermia grade 3 → 2 was undone 34 min later by a
  nurse's save of her stale copy. A save without `base_events` (mobile app)
  replaces the list as before. Row ids are given to existing rows once at
  startup (`main._backfill_row_ids`). Same for the SAE list (`base_rows`).

## 3. SAE list (`sae_list`) and SAE report — Form Y (`sae_reports`)
- SAE list: one row per SAE with 24-h / 14-day notification dates (India NDCT
  Rules 2019 timeline). The field labelled "14 days" is column `notify_10d`
  (labelled 10 days until PI 2026-10-31). A saved Follow-up or Final report
  fills it. From 3 days before it is due a banner shows on every form, with the
  W10 line in the daily email; an AE with Converted to SAE = Yes and no report
  gives the same banner and W11 (`sae_rules.py`, `GET /enrollment/{id}/sae-alerts`).
- Form Y: one record per report (Initial / Follow-up / Final). Severity uses
  the INC NAESS 5 grades (old 3-level values mapped on load).
- **Form Y needs a diagnosis** to save (create or update, 422 otherwise;
  `main._refuse_empty_sae_report`, PI 2026-10-26). An empty report had been
  saved for 01-B-001 and sent the SAE alert email. The site summary also
  counts only reports with a diagnosis.
- **Linking an AE** (Form Y "Prefill from a recorded AE") saves a **copy** of that
  AE on the report (`linked_ae`: description, dates, grade, evidence) — the
  report keeps what was reported even if the AE list changes; Form Y warns if
  the AE's grade changed or it was removed.
- IEC items stored on the report (v1.1, 30-09-2026): 15.4 dechallenge
  (standard wording by default), 15.9 delay reason (asked when the report date
  is > 24 h after onset), 16.2 cause of death (fatal only), 16.3 other relevant
  information, 20 sponsor causality.
- **Fatal** = "Death" ticked under seriousness **or** outcome "Fatal"
  (`sae_rules.is_fatal`).
- **One report per SAE, death included** (PI 2026-10-31; **since 2026-12-04 a report
  may list several SAEs, see the next point**). A fatal
  SAE is one report: forms, letter and email show "<SAE>, Death", worked out on
  display (the diagnosis stays as typed). A fatal report asks "Did this SAE lead
  to the death?" (`death_from_event`). No is refused: the death goes on a
  separate report. A death from an SAE already reported is a Follow-up or Final
  of that SAE, still due within 24 hours of the death.
- **Several SAEs in one report (PI 2026-12-04, `sae_rules.py`, columns
  `sae_reports.events`, `multi_sae`).** Form Y opens with a choice: **"One
  SAE"** (the single-SAE form as before) or **"Several SAEs"** (a cluster that
  happened together or back to back, often ending in death). One SAE: the
  sections III–VII are as before; an SAE that led to the death ("Did this SAE
  lead to the death?" Yes) has no end date: "Ongoing at death" (server refuses
  an end date, sets `ongoing`). Several SAEs: section II lists the SAEs (tick
  AE rows, rows within 3 days of a listed SAE are marked, or add by hand); every
  item that describes an SAE is in its card: term, definition number, onset,
  end or "Ongoing", **seriousness**, grade, **action taken**, outcome,
  causality and sponsor causality ("Causality: same as SAE 1 for all").
  **"Death" ticked under an SAE's seriousness = that SAE led to the death**: no
  end date ("Ongoing at death", refused otherwise), outcome Fatal, and the
  report is fatal (section IV Death: date of death, 16.2).
  **An SAE written as "Death" is the death itself, not an event** (PI
  2026-12-04; `sae_rules.is_death_term`: any term starting with the word
  "Death", e.g. the portal's draft row or "Death, cause not known"): it has its
  **date of death only** — no onset of its own (the date of death is stored as
  its onset), no end date, no Ongoing; grade 5, outcome Fatal, seriousness
  Death. Form Y clears those boxes when the term is typed, and the server
  refuses an end date on it. Where the cause of death is not known, staff press
  **"+ Death, cause not known"** (one per report). The AE form and the SAE list
  show "Not applicable (death)" in place of its end date, and the AE form
  refuses an end date on a "Death" row. An SAE that *led to* the death is
  different: it keeps its own onset and is "Ongoing at death" (above). Section III is a
  read-only summary (count, first onset, highest grade, which SAE met which
  criterion). Report level: report type and dates, narrative, IEC items,
  reporter, investigator. Switching format keeps what is typed (one SAE ↔ SAE
  1; "One SAE" only with at most one SAE listed). An Initial report asks no causality; a
  Final needs both causalities for every SAE and may close with a non-fatal SAE
  still ongoing (PI default 4 Dec). The single fields are filled from the SAEs
  on save (`summarize`: all terms joined by ";", earliest onset, end only when
  every SAE ended, highest grade as severity, strongest causality,
  `death_from_event` = any SAE led to death), so older readers keep working. A
  report saved before is read as one SAE (`report_events`). The SAE list gets
  **one row per SAE** (the one that led to the death first, as "<SAE>, Death",
  with the report number; also when an Initial report is edited to add an
  SAE); a Follow-up / Final fills the 14-day date of every SAE in it. The AE /
  SAE summary lists one row per SAE and counts SAEs and reports separately.
  The Word report has a table of the SAEs.
- **"Death" itself (PI 2026-12-04, `sae_rules.is_death_term`).** An SAE written
  as "Death" (the portal's draft row, or a death of unknown cause) is the
  outcome, not an event: Form Y shows no onset or end for it (date of death
  only, 13 b / section IV), the server stores onset = date of death, no end and
  no "ongoing", and an end date is refused. The AE list and SAE list "Death"
  rows show "Not applicable (death)" in the end column. "Ongoing at death" is
  only for a real SAE that caused the death ("Shock, Death"). The Form Y AE
  picker does not offer the draft "Death" row; a death of unknown cause is added
  with the button "+ Death, cause not known" (one per report). In "Several SAEs", each SAE has
  **one** seriousness criterion (single choice).
- **A listed SAE that led to the death (PI 2026-12-04, `sae_rules.add_to_list`).**
  When a fatal report names an SAE already on the SAE list under its plain
  name, that row is renamed "<SAE>, Death", marked "Ongoing at death" and its
  end date cleared (start and notification dates kept), and the draft "Death"
  row is removed if nothing was typed into it; if something was, it stays and
  the SAE list page asks the site to copy its dates and delete it. Runs when an
  Initial report is saved or edited.
- **Ongoing (PI 2026-12-04).** AE list and SAE list rows have an "Ongoing"
  tick instead of a blank end date; a blank end date with no tick shows "End
  date, or tick Ongoing". A grade 5 AE row and an SAE list row named
  "<SAE>, Death" are "Ongoing at death" (server sets it on the AE list) and an
  end date there is refused for new / changed rows and flagged on older ones.
- **After a death** (PI 2026-10-31, `death_alert.py`; every randomised baby's death is an SAE): the portal prepares, staff file. A death on Form H, Helper 4, Form I or the DMS button brings a banner on every form with the 24-hour deadline until a fatal Form Y with a diagnosis is saved; Form Y opens as a pre-filled Initial report (Death, Fatal, Grade 5, date of death); the AE form adds a draft "Death" grade 5 row unless a grade 5 or Death row exists (if an illness caused the death, raise that row and delete the draft); the SAE list adds a draft row with the death date, named from the fatal report once there is one. An email goes to the Site PI, Site Scientists, Project Scientist and Global PI about a minute after the save (`data_checks.run_checks`), with one reminder after 12 hours (hourly run). Training sends none. Saving an Initial report adds its row to the SAE list unless that event is listed, and renames a draft "Death" row. Blank SAE list rows are not saved.
- **Causality** (items V / 19 and 20, PI 2026-10-31): dull on Initial (server
  drops new values, a report saved earlier keeps its own, the Word report
  prints "To be provided in the final report"), optional on Follow-up, required
  on Final (422). "Awaiting sponsor assessment" counts as filled.
- **Draft narrative** (`sae_narrative.py`, `POST /sae-report/{id}/draft-narrative`):
  fixed rules, no AI. Built on request from Form B, the daily logs and AE terms,
  oldest first; missing items say "not recorded". Never reads FiO2, SpO2 or AE
  evidence text (blinding) or names. Starts with a draft line to delete after
  review; asks before replacing typed text.
- **Investigator** (section X): the site PI's name from `sae_config` fills in on
  a new report (`GET /sae-config/investigator/{id}`), editable. The date stays
  blank: the name alone is not verification.

## 4. Documents
- `GET /sae-report/{enrollment_id}/{report_id}/document?kind=report|covering_letter`
  → CDSCO / PGIMER-DSMC SAE form (22 items) or PI covering letter (`.docx`),
  built by `sae_report.py` from the report + `main._assemble_sae_context`
  (patient details from Form B / A / PII, concomitant therapy from the helper
  logs, prior reports, linked AE).
- Trial / sponsor / site / IEC constants: `sae_config.py`. Items still marked
  `[TO BE PROVIDED …]` there print as such — never guessed.
- **Blinded**: item 13 "suspect drug" is always the generic 30/60/90% oxygen
  description; the app holds no per-baby arm.
- Periodic cumulative site-wise summary:
  `GET /dashboard/safety/summary-report` (`sae_summary_report.py`) — SAE line
  listing + all-AE listing by site for a chosen date range; rows with an
  unparseable onset date are included, never dropped.
- **Monthly AE summary for the IEC and DSMB** (PI 2026-11-09; ready-made
  report `ae_summary`, `backend/ae_summary.py`): pooled across both arms (no
  unblinding unless the DSMB asks). Period = AE start date (SAE onset);
  cumulative = everything started by the end date. Denominator = randomised
  babies born by the end date; a baby counts once per term. Each AE row is
  grouped under its INC term (`ae_reference.AE_DEFINITIONS`): definition
  number if it is a term key, else the description matched to the term name
  (spelling fixes: billi/bili, brachy/brady; "neonatal", "infantile" ignored),
  else "Other: <as typed>". Deaths from `death_alert.status` (end of stay or
  Form I). Sections: summary by site; terms with babies affected, rows in the
  period / cumulative, grade 1-5 / blank, converted to SAE and the literature
  baseline; terms by site; SAE reports; AE listing for the period; data checks
  (no start date, end date not valid or before start, unmatched term, grade
  blank); sources. Literature values: `backend/ae_baseline.py`, quoted from
  each source's abstract with its population, "not yet sourced" otherwise;
  marked DRAFT until the PI approves (`APPROVED = True`).
  Access (PI 2026-11-09, `main.READY_REPORT_ROLES`): Global PI, Project
  Scientist (all sites), Site PIs and Site Scientists (own site only; site
  scientists since PI 2026-11-26); nurses and everyone else do not see it
  in the list and get 403 on preview or download.
- SAE e-mail notification (`email_service.py`, recipients
  `main._sae_notification_recipients`), sent when a Form Y is saved: the
  site's active Site Scientist(s), the site PI email in `sae_config.py`, and
  (PI 2026-10-25) the Global PI and Project Scientist for **every**
  site (active superadmin / project_scientist / global_scientist accounts
  with an email). Duplicates removed ignoring case. SES production access
  granted 2026-10-25; failures never block saving.
