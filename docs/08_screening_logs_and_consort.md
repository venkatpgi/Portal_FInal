# 08 — Screening logs, matching and CONSORT

## 1. Gestation (Inclusion Criteria) Screening Log (`ga_check_log`)
Page `GACheckLog.jsx`; API `/ga-check/…`; rules `backend/ga_check.py`.

- One entry per woman whose gestation is checked (antenatal clinic / labour
  triage), **including those who turn out not eligible** — this is the true
  "approached" population (CONSORT Box 1).
- Fields: site, how identified ("Checked at triage" / "Missed — identified
  retrospectively"), mother name, CR number, gestation source
  (Reliable / Unknown-Unreliable), method, weeks/days, found IUFD.
- **Server clean-up** (`main._normalize_ga_check_payload`): source not Reliable →
  method/weeks/days blanked; IUFD → source/method/weeks/days blanked.
- **Eligible** (`ga_check.classify_eligibility`): Reliable **and** 25–31
  completed weeks; not Reliable → unknown (never eligible); outside → No.
- Eligible → "Continue to Form A" (seeds Form A; `screening_id` linked back
  when Form A is saved, `PATCH /ga-check/{id}/link`). "Eligible, no Form A
  yet" list = `GET /ga-check/gap`.
- **Automatic linking by CR** (`ga_log_link.py`, 2026-10-20): a Form A opened
  from "New screening" (or saved before her log entry) is linked on save to
  the most recent unlinked Gestation Log entry at the same site with the same
  CR; a log entry saved after her Form A is linked to the most recent live
  same-site same-CR Form A that has no log entry yet. A Form A with a linked
  entry is not relinked; a linked entry is never moved. A directly opened new
  Form A shows a reminder to log her.
- Entries can be edited (`PUT /ga-check/{id}`); eligibility is recomputed.

### Live status (PI / trial nurses 2026-10-14)
Computed on every read (`backend/ga_log_status.py`, `main._attach_ga_live_status`),
never stored; the stored `eligible` stays "eligible at the time of the check",
which is what the CONSORT boxes count.
- **Delivered** — a birth of the **same mother's CR** at the same site (Log of
  All Births, or Form B of a live Form A with that CR) whose GA at birth fits
  the GA at the check + days since (±14 days). Born up to 28 days before the
  check also counts if the GA fits (check entered after the birth); an earlier
  pregnancy of the same mother can never fit. The CR is the only match key;
  names (spelling variants allowed) and dates are checks.
- **CR match — check record** — same CR, but the GA does not fit or the name
  clearly differs: a data-entry problem for the nurse.
- Not delivered → current GA = GA at check + days since, shown as "now …":
  **Crossed 32 wk** (eligible at check, now ≥32w0d; "Form A filled · now
  ≥32 wk" if she has a Form A), **Now eligible (reached 25 wk)** (logged
  Reliable before 25w0d, now 25w0d–31w6d, no Form A), **Delivery not
  logged?** (now ≥42w0d, no birth found).
- "Has Form A" = a GA-log link to a Form A that still exists, or a live Form A
  with the same CR at the site.
- `/ga-check/gap` ("Eligible, no Form A yet") = no Form A and either eligible
  at the check and still pregnant within the window, or Now eligible.
- **Before trial start** (PI 2026-10-17) — checked before `TRIAL_START_DATE`
  and would be "CR match — check" or "Delivery not logged?": these women
  delivered before the trial and raise no data query (reason kept in
  `live_note`). "Now eligible" and the "Eligible, no Form A" gap still apply.
- Page: Still pregnant (excludes Delivered and Before trial start) /
  Delivered / All filter; Delivered count; entry # column; search by name, CR
  or entry #; `?entry=N` opens the log at that entry.

## 2. Log of All Births (`birth_log_all_births`)
Page `LogOfAllBirths.jsx`; API `/birth-log/…`; matching `backend/birth_log_matching.py`.
Entry # column; search by name, CR or entry #; `?entry=N` opens the log at that entry.

- Every birth at the site, randomised or not (digital version of the paper CRF).
- **Matching** (`birth_log_matching.match_against`), within the site:
  1. CR number match against `participant_pii` (normalised: spaces/dashes
     removed, upper-case) → **`matched`** — the only way to be "matched".
  2. Otherwise a same full-name Form A → **`possible_match`** ("Possible match
     — check CR"), but **only if the GA fits**: Form A GA + days from Form A
     (`created_at`) to the birth must be within **±14 days** of the GA at
     birth (`ga_consistent`). If either GA is missing it is still offered as
     possible. A same-name woman whose GA cannot fit is not linked at all
     (PI 2026-10-14, after several same-name women were linked to the wrong
     Form A). Staff resolve a possible match by correcting the CR on
     whichever record is wrong.
- **Refreshed on read** (`refresh_birth_log_matches`): the birth-log list,
  `/birth-log/alerts` and the CONSORT endpoint re-match every entry of the
  relevant sites against current Form A / Gestation Log data and save any
  change — a match is no longer frozen at the moment the birth was saved.
- Two independent badges:
  - `match_status` (Form A): `matched` / `possible_match` / `in_range_no_match`
    (GA 25w0d–31w6d, no Form A → **"Not filled Form A"**) / `out_of_range` /
    `ga_unknown`.
  - `ga_log_missing`: no Gestation Log entry for her (**"Never Checked GA log"**)
    — only computed when matched or in range.
- "Reason not approached" (+ Other) captured per birth; the "+ Add reason"
  button shows only for `in_range_no_match`.
- `GET /birth-log/alerts` = entries with either badge, plus possible matches.
- **Births before the trial start** (`trial_dates.TRIAL_START_DATE`, 2026-10-14;
  date of birth, else `created_at`) are marked `pre_trial` in the list, show a
  neutral "Before trial start" badge instead of "Not filled Form A" / "Never
  Checked GA log", have no "+ Add reason", and are left out of
  `/birth-log/alerts` and the alert count. (Pre-trial PGIMER Form A records
  were deleted on 2026-10-14, so those births would otherwise all alert.)
- CONSORT Box 2 "never checked" still counts only `in_range_no_match` +
  `ga_log_missing`; a possible match is treated as screened until staff
  correct it.

### Stillbirths and site enrolment hours (PI 2026-12-01)
- **Birth outcome** (`birth_outcome`): Live birth (blank = live) / Stillbirth. A logged stillbirth is not a
  trial birth: no "Form A missing" badge or `BIRTH_PRETERM_NO_FORM_A` query, left out of the "Eligible births
  to consent" report and the CONSORT never-checked count, and a matched consented woman gets no
  "Delivered, Form B not entered" task. It still closes her Gestation Log entry ("delivered").
- **Site enrolment hours** (`backend/site_hours.py`, `SITE_ENROLMENT_HOURS`): GMCH-A enrols 10:00-17:00 only.
  An eligible birth there with a time of birth outside those hours and no Form A shows the reason
  "Outside site enrolment hours (10:00-17:00)" (computed, not stored), raises no `BIRTH_PRETERM_NO_FORM_A`
  query or alert, and is listed under that reason in "Eligible births to consent". A missing Gestation Log
  entry is still flagged. Other sites enrol all day. Changing the hours = edit `site_hours.py` + note-to-file.

## 3. CR-number rules (both logs, PI 2026-09-28)
- **Optional.** Saved without one → **"CR pending"** badge + count banner
  (`cr_pending`, computed in the list endpoints).
- If typed: PGIMER 12 digits, AMC `serial/year` (`utils/maternalUid.js`).
- **Duplicate** = same site + same normalised CR (Log of All Births: **and same
  date of birth**). Shown under the field; saving needs the tick
  "New contact of the same woman" (Gestation Log) / "This is a genuinely
  separate record" (Log of All Births, edge-case fallback only — see below).
  The server enforces it too (**409**, `cr_duplicates.py`,
  `main._refuse_duplicate_cr`).

### Twin / triplet / quadruplet births (Log of All Births, PI 2026-10-01)
A CR number belongs to the **mother**, so every baby of a multiple birth
genuinely shares it and the same date of birth with its sibling(s) — that is
not a duplicate. Each entry now also records **`multiple_birth_count`**
(1 = singleton, the default) and **`birth_order`** (this baby's position),
chosen via "Birth type" + "This baby is the…" at the top of the Add-a-birth
form — a deliberate, upfront declaration, not a reactive override.
- The duplicate check (`cr_duplicates.find_duplicate`) adds `birth_order` to
  its match key: two entries with the **same** site, CR and date of birth are
  *not* flagged as duplicates when they state a **different** birth order.
  Both sides must state an order for this to apply — a row saved before
  this field existed (`birth_order` NULL) still triggers the old behaviour,
  so an existing genuine duplicate is never silently hidden.
- The generic "This is a genuinely separate record" tick remains as a
  fallback for whatever doesn't fit the structured field (e.g. an unusual
  record-keeping situation), consistent with every other duplicate check
  in the app — never a silent block, always an informed override.
- The table shows the computed label ("Twin — 1st of 2") for a classified
  entry; an *unclassified* entry (`birth_order` NULL) that genuinely shares
  a CR + date of birth with another entry is flagged "Not classified —
  shares CR + DOB" so it's visibly waiting on someone to pick an order.
  An ordinary non-duplicated singleton shows a plain "—", not a warning.
- **4 real twin/triplet pairs (8 rows) existed in the live data before this
  field was added** — left unclassified rather than guessed at (nobody can
  know which twin was born first from the data alone); a nurse fills them
  in via Edit (chapter 09 §9 has the row ids).

- **Twins in the portal (PI 2026-10-29, chapter 01 "Twins"):** a birth-log
  row links to the Form B with the **same birth order as its baby number**
  (`birth_log_matching._pick_baby`); no such Form B yet = no enrollment id.
  A twin's copied identity row is never a match candidate (only rows with a
  screening id are). Dashboard task **"Twin / triplet: Form B not entered for
  every baby"** (`multiple_no_form_b`) when Form B's number of babies, or the
  linked birth-log rows' birth type, exceed her Form B records.

## 4. CONSORT (Trial Monitoring dashboard, Section 1)
Code: `backend/routers/dashboard.py`. **Its module docstring is the full,
authoritative definition of every box** — read it before changing any count.
**Twins (2026-10-29):** Boxes 3–6 count the **mother** once (her first baby's
Form B row, `baby_rank` 1); Boxes 7–8 count **babies**. View Entries /
Dashboard tiles (`participant_counts.py`) likewise: Form A tiles per mother,
Delivered onwards per baby. The record list behind a Delivered-onwards tile shows
one row per baby (`baby_members`, `/screenings/summary` "babies"); before
2026-10-30 it listed the mother once, so Randomised showed 7 while its list
had 6 rows (Diya's twins 01-B-004 / 01-B-005).
Summary:

| Box | Definition (source) |
|---|---|
| 1 Approached for screening | **Women** in the Gestation Log (entries with the same site + CR are one woman: a readmitted woman logged again counts once, PI 2026-10-20; `ga_log_link.ga_box_counts`, which also gives Box 2's log-based sub-reasons from her entry that continued to Form A, else her latest) **+** Form A records with no log entry ("orphans"). A Form A is not an orphan if an in-period entry is linked to it, or an in-period same-site entry with her CR is not linked to another live Form A (each entry covers one Form A, so Box 1 ≥ Box 3; `ga_log_link.orphan_counts`) |
| 2 Not approached / not screened | independent computation: never checked (Log of All Births, with its reasons), missed-retrospective, IUFD at screening, checked ≥ 32 wk, checked unreliable |
| 3 Screened for eligibility | all Form A records |
| 4a Did not meet inclusion criteria | Form A GA out of window (legacy — Form A now refuses these) |
| 4b Met exclusion criteria | Form A A4 exclusions (anomaly, hydrops, forego resuscitation, no time to approach for consent, legacy IUFD); sub-row "Of these, exclusion found after consent was taken": Form A exclusion with consent Yes (#166), or Form B 22 Not done with a decision to forego resuscitation or an Other reason (Other also on its own sub-row, PI 2026-12-28); in both cases only when no baby of hers was randomised (consent invalid, PI 2026-12-27) |
| 5 Eligible (mothers) | Form A in window, no exclusion |
| 6 Refused consent (mothers) | consent No, by refusal reason |
| 7 Consented, not randomised yet | **No Form B yet** (mothers, stillbirths left out) + **Stillbirth** (PI 2026-12-27: Form A outcome with no Form B, mothers + Form B 22 Not done declared stillbirth, babies) + **Form B saved, not randomised** (babies, stillbirths left out): Form B reason, "vigorous, no PPV needed" (`required_resuscitation = False`), "reason not entered". Extra twin / triplet babies shown when any. Babies randomised in error are not here (Box 8 sub-row) |
| 8 Randomised (babies) | Form B randomised = True, with mothers and extra babies from twins / triplets as sub-rows, so Box 6 + 7 + 8 − extra babies = Box 5 (PI 2026-10-31). Sub-row **"Randomised in error (did not need PPV)"** (PI 2026-11-11): `blender_activated` True and `required_resuscitation` False; not in the Box 8 count or Box 7, excluded from analysis, not by arm. With any such baby, Box 6 + 7 + 8 + in error − extra babies = Box 5. Sub-row **"Of these, found ineligible after randomisation"** (PI 2026-12-27): randomised babies whose mother had a Form A exclusion recorded after consent; they stay in Box 8 and their mother stays in Box 5 |
| 9–11 Status at 36 / 40 / 44 wk | From **Form I** (`study_outcomes`, PI 2026-10-31; the old `composite_outcomes` table has no form and was always empty). Died = `death36/40/44`, or a death on Form H / Helper 4 on or before the checkpoint. Assessed = `encounter36/40/44_method`. Lost to follow-up = a reason recorded on Form I (`ltfu36/40/44_reason`, PI 2026-11-06), or 28 days past the expected date with neither; the reasons are sub-rows ("Reason not recorded" when the 28 days ran out with none) |

Every row carries a plain-language "where this number comes from" tooltip
(`_row(..., source=...)`).

**Download PDF** (PI 2026-12-07; `utils/consortPrint.js`): opens the flow as a
printable page in a new tab and brings up the print box ("Save as PDF").
Page 1 is a 16:9 slide with the diagram (arms pooled), page 2 on is every box
and reason by site. Built only from the rows on screen, so it always matches
the panel and follows its site filter; only sites with at least one count get
a column. Shown to everyone who can see the panel (counts only). On the
training site it carries a "TRAINING SITE — practice data" mark.

Invariant the dashboard relies on: **Box 1 ≥ Box 3** (Box 1 − Box 3 = log
entries that never became a Form A).

**Trial start date (PI, 2026-10-14).** The true trial started on
**2026-10-14** (`TRIAL_START_DATE` in `backend/trial_dates.py`,
overridable by the env var of the same name). Box 1 and Box 2 count only
Gestation Log entries with `check_date` (else `created_at`) on/after that
date, and Box 2's "never checked" rows only Log of All Births entries with
`date_of_birth` (else `created_at`) on/after it. The logs themselves keep all
their pre-trial entries; only the CONSORT counting is restricted. A Form A
record kept from before the start (a woman still pregnant on 2026-10-14) has
no in-period log entry, so it is counted in Box 1 as an orphan — which is
what keeps Box 1 ≥ Box 3. On the same day all other pre-trial PGIMER Form A
records and everything linked to them were deleted (25 kept); other sites
were left unchanged.

## 5. Dashboard "Participants" list (`/screenings/stages`)
The dashboard's Participants tab ("Screened Participants") lists every Form A,
with its screening ID and, once randomised, the randomisation number (an
`NN-X-NNN` enrollment ID; NR- placeholders are not shown). The **Stage**
column (`backend/patient_stage.py`, PI 2026-10-20) replaces the old
Active / Failure / Pending badge, which showed refused consent as "Pending":

| Stage | Rule |
|---|---|
| Form A incomplete | no GA yet |
| Consent pending | GA in window, no exclusion, consent not answered |
| Excluded (A4 / GA unknown) | status Screen Failure |
| Not eligible (GA) | GA outside 25w0d–31w6d |
| Consent refused / Not approached for consent | GA in window, consent No / Not approached |
| Consented, awaiting delivery | Eligible, no Form B |
| Delivered, Form B incomplete | Form B exists, PPV / randomisation not answered |
| Delivered, no PPV (A-C only) | Form B PPV required = No |
| PPV, not randomised | PPV Yes, randomised No |
| Randomised | Form B randomised Yes |
| Consent withdrawn / Discharged home undelivered / Readmitted, awaiting delivery / Delivered here, Form B missing / Delivered elsewhere / Lost to follow-up (undelivered) | Consented, no Form B: from Form A A6 pregnancy follow-up (`patient_stage.followup_stage`) |

**Outcome column for a baby still in hospital (PI 2026-12-07, `baby_location.py`):** where the baby is now, from
the latest Helper 4 Location, else the Form E area of admission, with the site's ward name ("In Nursery (AMCC 5A /
5B)"); "In NICU" only when nothing is recorded.

View Entries shows the same Stage column (both read `GET /screenings/stages`).

### Participant tiles — View Entries and Dashboard (PI 2026-10-24)
Both pages show the same tiles with the same numbers, from
`backend/participant_counts.py` (View Entries: `GET /screenings/summary`;
Dashboard: `GET /dashboard/ops-summary` `kpis`). Before this the two pages
counted separately and disagreed (no randomised tile on View Entries, no
delivered tile on the Dashboard, Not Eligible on neither). Counted: every
non-deleted Form A at the sites in scope (DRAFT / blank-site shells left out).

| Tile | Rule |
|---|---|
| Screened | every Form A |
| Eligible / Not eligible / Screen failures / Pending | `compute_screening_status` (these four add up to Screened) |
| Consented | `consent_given` = Yes |
| Consent refused | `consent_given` = No (PI 2026-11-06; these women are also in Not eligible) |
| Drafts (View Entries only) | Form A never saved with the final Save (Save for Later / autosave; `is_complete` written) **and no Form B yet** (PI 2026-11-04: unfinished screenings only). Rows from before `is_complete` was sent are left out. Mobile `GET /screenings/stats` `drafts` uses the same rule |
| Awaiting delivery | Stage Consented awaiting delivery, Discharged home undelivered or Readmitted awaiting delivery |
| Delivered (Form B) | a Form B row exists (any mother status) |
| Needed PPV | Form B PPV required = Yes, or randomised = Yes |
| Randomised | Form B randomised = Yes (the Dashboard's "Enrolled", target 700) |
| PPV, not randomised | PPV Yes, randomised No |
| No PPV (A–C only) | PPV required = No |

No arm is shown: allocation is not in this database (blinded). Clicking a
View Entries tile lists exactly the records counted (`ids` in the summary);
the "Show" filter narrows the table to one tile.

## 6. Readmission of an undelivered woman (PI 2026-10-20)
- **Gestation Log**: log her again with "New contact of the same woman". The
  duplicate-CR note shows her Form A consent (`form_a_consent`): refused → do
  not approach; consented → consent stands, no new Form A, record the
  readmission in Form A A6; not approached → may be approached if GA
  25w0d–31w6d, by editing her existing Form A.
- **Form A**: one per pregnancy (chapter 02 for the consent rules and A6).
- **CONSORT** counts her once (§4, Box 1).

## 7. Dashboard Tasks (`backend/ops_tasks.py`, PI 2026-10-20)
A form is a task only once it is due. Shared by the ops-summary Tasks tab and
the Data quality action list.

| Task | Rule |
|---|---|
| Delivered but Form B not entered | consent Yes, not withdrawn, no Form B, and a **matched** Log of All Births entry or A6 outcome "Delivered here" |
| Consented, now ≥37 wk, no birth logged | as above but no birth logged and no A6 outcome; GA today = Form A GA + days since screening ≥ 37w0d |
| PPV baby, Form C missing | Form B PPV Yes (randomised or not), no Form C |
| Form I due but missing | PPV baby, no Form I, and PMA (Form B GA + age) ≥ 36w0d or stay ended (Form H discharge/death date, or a Helper 4 "did not survive" day) |
| Helper 2 / 4 / 5 days missing | PPV baby; Day 1 to yesterday (stopping at discharge/death), any helper missing ≥ 2 days |
| ROP on Helper 4, no Form G for the date; Form H vs G ROP mismatch | unchanged (SQL / `rop_consistency`) |

KPIs: "pending forms" = first, third and fourth rows; "log gaps" = Helper days missing.
A woman still pregnant is never a task: she shows as "Consented, awaiting delivery" on the Participants list.

## Dry run log (`/dry-run-log`, PI 2026-12-09)
Replaces the sites' dry run Google Sheet: one row per baby in the dry run of the PORTAL blender, pulse oximeter and
stopwatch (table `dry_run_log`, `routers/dry_run_log.py`, page `DryRunLog.jsx`). Not trial data: no enrollment ID.
- **Columns:** S.No (per site, given once, never reused, even after a delete), UHID (required; the site's hospital
  number rule as on the forms; stored encrypted, "[redacted]" in the audit trail), gestation 25+0 to 35+0 weeks
  (days default 0), date of enrollment (required, not in the future), blender / pulse oximeter / stopwatch used
  (Yes / No), outcome (Responded / Exit), blender exit time from birth (minutes 0-1439 and seconds 0-59), remarks.
- **Who sees what (PI 2026-12-09):** each site's staff see, add, edit and delete **their own site's rows only**;
  this includes PGIMER's Site PI and Site Scientist. Only the **Global PI and the Project Scientist** see every site
  (with UHIDs) and choose the site when adding a row (the Project Scientist's writes are the one exception to that
  role being view-only, `deps.OVERSIGHT_ALLOWED_WRITE_PATTERNS`). No other central role (global scientist, PTS3)
  sees the log: no menu link (`utils/roles.canUseDryRunLog`) and the server refuses them.
- **Before go-live:** saves are allowed for sites not yet in `LIVE_SITES` (`deps.WRITE_EXEMPT_PATH_PREFIXES`), since
  the dry run comes first. Delete is a soft delete; every change is in the audit trail.

## Log of All Births from the Gestation Log (PI 2026-12-10)
- **Add birth details** on a Gestation Log row opens the Log of All Births form prefilled (site, name, CR number,
  gestation today). The birth stores the row's id (`birth_log_all_births.ga_check_id`, set once on create, never
  edited) and the row then shows "Birth logged: entry #N", even if the CR number was later corrected on the birth.
  Refused: a row that does not exist (404), a row of another site (422), a second birth with the same birth order
  from the same row (409). Otherwise the same checks as a direct birth entry (`ga_log_link.birth_link_error`).
- **Gestation at birth must match the Gestation Log check** (`ga_birth_check.py`, PI 2026-12-12): the gestation
  at birth must be exactly the gestation recorded at the mother's check plus the days from the check to the birth
  (checked on the day of birth, the two are the same). Any difference, higher or lower, is flagged. This replaces
  the 2026-12-10 rule (only a birth lower than at the check; on trial data, any difference flagged 43% of PGIMER
  births and that rule about 4%) and the 2026-12-11 rule (a check on the day of birth was never flagged). The
  entry used is the one the birth was added from, else her latest entry at the same site with the same CR
  number, checked on or before the birth date, with a gestation, not IUFD, whose check + days since is at most
  44w 6d (an older entry belongs to an earlier pregnancy). **Reason required (PI 2026-12-17):** expected =
  gestation at the Gestation Log entry + one day per calendar day from the entry date to the date of birth. When
  the typed gestation differs (either way) the form shows the check message and a reason box; the save is refused
  (422) until a reason is given (`birth_log_all_births.ga_mismatch_reason`), and the BIRTH_GA_MISMATCH data query
  is raised anyway, quoting the reason, so the scientist can check it is genuine. Prospective (PI 2026-12-17):
  births saved before the rule get no new query (only those whose query was already open keep it). A reason is cleared when the
  gestation agrees. An edit that changes none of gestation, date of birth or CR number saves without a reason
  (entries saved before 2026-12-17); an edit from a client that does not send the reason keeps the saved one.
  `confirm_ga_mismatch` is accepted and ignored (older clients). Tablet: must send `ga_mismatch_reason`.
- **Gestation at birth typed by hand** (PI 2026-12-12, Option B, confirmed 2026-12-17; replaces the 2026-12-11
  auto-fill): on the Log of All Births (web and tablet) the gestation is never filled in, copied from the Gestation
  Log or offered as a button; staff type it, and the check above compares it with the log. Everything else the
  Gestation Log holds (site, CR number, mother's name, number of babies) is carried over by "Add birth details".
