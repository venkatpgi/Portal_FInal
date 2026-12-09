# 03 — Daily Monitoring Sheet (DMS) and Helpers 2–5

The **DMS** is the bedside scratchpad: nurses log readings as they happen.
The four **Helper** forms are the once-a-day CRF logs. The DMS feeds the
helpers (and, separately, Form H — chapter 04).

## 1. Days and dates

| Concept | Rule | Code |
|---|---|---|
| NICU day (sheet day) | Follows the paper flow sheet, **08:00 to 08:00**, named by its start date (PI 2026-11-30). Day 1 = the **first sheet**: the date of birth, or, for a birth **before 08:00**, the night sheet dated the **day before birth** (option B). The first sheet starts at the time of birth. Day N = first sheet + (N − 1). Form E **Day 1 date** = the first sheet (system-set values follow Form B's date and time of birth; a value set by a person sticks). Helper and DMS tabs are named by sheet date ("29 Nov", "from 03:00" / "08:00–08:00"). **Ages** (day of life, PMA, length of stay, age at onset, mortality by Day 7 / 28, age at full feeds) count from the date and time of birth: age in days from Helper day N = N − 1, or N − 2 when the first sheet is the night before birth (`main._sheet_age_shift`) | `sheet_day.py` = `utils/sheetDay.js`, `mml_resp_a_autofill.calendar_date_for_nicu_day_from_birth`, `dms_day_window.window_start` |
| Working day | before **08:00 IST** = previous day | `clinical_time.py`, `form_completion.nicu_day_today`, frontend `nicuDayNumberFromDay1` |
| DMS sheet date | new readings: the **current sheet** (today's from 08:00, yesterday's before 08:00; always open, PI 2026-11-03) **and the 5 sheets before it** (PI 2026-12-01, `dms_sheets.OPEN_PAST_SHEETS`), each unless that day's Helper 2 / 4 / 5 is locked or it is before the first sheet / after the end of stay. Older sheets, from the first sheet to the end of stay, open for **corrections only** (edit or remove a saved reading; a save that adds one is refused, 422) until any of that day's Helper 2 / 4 / 5 days is locked (then view only, 403; an active Override & Unlock reopens it) (PI 2026-11-03) | `main._mml_sheet_date`, `dms_sheets.py` (`GET /minimal-monitoring/{id}/sheet-dates`: open / correction / closed + reason) |
| Day of life | from Form B date **and time** of birth: birth to < 24 h = Day 1 of life. Display only: the DMS shows it under the sheet date with a divider row in the hourly tables where it changes; Helpers 2–5 show DOL and **PMA** (effective GA at birth + DOL, Form F formula) under the active Helper day via `DayOfLifeNote` (PI 2026-11-03) | `utils/dayOfLife.js`, `utils/pma.js`, `components/helper/DayOfLifeNote.jsx` |
| Helper "today" | the working day; future days are not editable; past days stay editable until someone presses Lock (any site staff, day 100% filled) | helper pages (`useNicuWorkingDay`) |
| End-of-stay lock | DMS and Helpers 2, 4, 5 take **nothing after the end of stay**: the earliest of the Form H discharge date and the first Helper 4 "did not survive" day (PI 2026-10-31). That day itself stays open. Enforced on the server (422), so an old tablet app cannot get round it; helper pages and the DMS go read-only. `GET /birth-resuscitation/{id}` returns the end as `discharge_date`, plus `died`. Form H outcome Died with no date locks nothing | `stay_end.py`, `get_birth_resuscitation`, helper `setDischargeDay`, DMS `stayClosed` |

**Recording the end of stay (PI 2026-10-31).** "Survived the day" comes late in the day's work, so the DMS has **Record death or discharge** at the top (`POST /enrollment/{id}/end-of-stay`, any site staff): outcome, date, and time for a death. It saves to Form H at once, creating the record if needed, and the logs close. A wrong entry is corrected on Form H. On the day of death the DMS refuses new readings timed after the time of death, and Helper 4 shows "Survived the day" as No until saved. Helper days stay open on the day of death. Entries that got in first raise the data query `LOG_AFTER_STAY_END`; saving "did not survive" warns about later days. A Helper day with nothing entered is refused (422), so no blank row is created.

> **Two different "Day 1" anchors exist.** The DMS read-time overlays use the
> **date of birth** (Form B). The DMS transfusion write-through (§3) and Form I's
> PMA section use **Form E's Day 1 Date** (`nicu_admission.day1_date`). They
> must be the same date; if they differ, readings land on the wrong helper day.

## 2. DMS blocks (`MinimalMonitoringLog.jsx` `BLOCK_META`)

| Block | Content | Feeds |
|---|---|---|
| 5.1.A Blood pressure | SBP, DBP, MAP (hourly flowsheet; stored `cv_a`) | Form H lowest SBP/DBP/MAP |
| 5.1.B Temperature | skin/axillary temp (same cadence / ranges / before-birth as 5.1.A; still `cv_a.axillary_temp`) | Helper 4 temperature (#15) |
| 5.1.C Fluid bolus | volume (`cv_b`) | Helper 2 fluid bolus given; Form H fluid bolus count |
| 5.1.D Vasoactive drugs | agent, dose (`cv_c`) | Helper 2 vasoactive support + drug names (Epinephrine→Adrenaline, Norepinephrine→Noradrenaline, `VASOACTIVE_DRUG_NAME_ALIASES`) |
| 5.1.E PDA medical Rx | agent, dose (`cv_d`) | Helper 2 PDA medical Rx; Form H HS-PDA Yes, medical Rx, agents, courses, cumulative dose |
| 5.2.A Respiratory support | time range, modes, max MAP/CPAP, max FiO₂ | Helper 2 #1–5 |
| 5.2.A Hourly max FiO₂ | 1-hour flowsheet (`resp_a_hourly`: slot + max FiO₂) | **Form J FiO₂ AUC** write-through on DMS save + manual prefill (prefers hourly over time-range 5.2.A) |
| 5.2.B Blood gas | pH, PaO₂, PaCO₂ | Helper 2 #8–10 (day's range); **pH → Helper 4 #6** (ph_readings + metabolic acidosis) |
| 5.2.C Apnea / desaturation | episode counts | Helper 2 #13–15 (day totals) |
| 5.2.D Postnatal steroids | agent, dose | Helper 2 postnatal steroids |
| 5.3.A Glucose | spot glucose (flowsheet) | Helper 4 #1/#4 lowest/highest; Form H hypo/hyperglycaemia |
| 5.3.B ALP, total Ca, P | lab values | Form H osteopenia labs (ALP peak, lowest Ca/P) |
| 5.4.A Feed volume | EF/NPO, milk type, volume (hourly flowsheet) | Helper 3 NPO, enteral feeds, feed type, cumulative volume, ml/kg/day |
| 5.4.B Direct bilirubin | value | Form H |
| 5.5 Neurological | ventriculomegaly, Doppler | Form H |
| 5.6.A Transfusion | products, count, PRBC volume | Helper 3 PRBC / platelet / FFP-cryo (#28–30) |
| 5.7.A Weight | grams, 12- or 24-hourly | Helper 3 ml/kg/day; **day-on-day weight-change warning** (§5) |

(5.3.C electrolyte block was retired 19-09-2026 — Helper 4's own Na/K/Ca
readings feed Form H.)

**Not required today** (PI 2026-10-20): every block with no reading that day
counts as one open item until it has a reading or the nurse marks it "Not
required today" (test not done / treatment not given). Stored per sheet in
`minimal_monitoring_day_logs.not_required_blocks` (JSON list of block keys,
5.5 = `neuro_a` + `neuro_b`); a block that gets a reading drops out of the
list on the next save. Display only: nothing downstream reads it.

**Tablet readings in flowsheets** (2026-10-21): the app saves a reading with
a time but no `slot_time`; the web files it under the slot its time falls in
(`buildFlowsheetRows`), so it no longer shows as an extra row with its slot
still flagged missing.

**Helper 4 reading times** (pH / Na / K / iCa readings JSON): the tablet's
time was free text until 2026-10-21 (now a 24 h picker); the web normalises
"7:30", "7.30", "7:30 pm" to HH:MM on load (`normalizeReadingTime`), since a
time input shows anything else as blank.

Flowsheets 5.1.A / 5.3.A / 5.4.A: "Log every" 1, 2, 3, 6, 8 or 12 h
(6/8/12 added 2026-10-20); 5.7.A Weight: 12 or 24 h. The cadence only
changes which empty slots are shown, never stored readings. Sheet **display**
uses the same **08:00–08:00** window as Helpers (slots from 08:00 through
the night to 07:xx next calendar morning); legacy readings stay on their saved
rows and are merged into the correct window on load.

DMS saves: entries are merged by id, explicit deletes honoured
(`concurrent_writes.merge_mml_entries_json`, chapter 01 §5).

## 3. How the DMS reaches the helpers

There are **three different mechanisms** — knowing which one applies explains
most "why is this value here / not here" questions.

### (a) Read-time overlay — computed on every read, never saved
The server fills the helper day **as it is returned** (`GET` day, `/summary`,
`/records`), in memory only (`db.no_autoflush`, never committed). So the
database row may show blank while the page shows a value.

- **Helper 2** (`main._overlay_resp_cv_from_mml`, module `mml_resp_a_autofill.py`):
  - 5.2.A → support modes (union of the day), respiratory support = Yes,
    endotracheal intubation = Yes if any invasive mode (SIMV/AC/PSV/HFOV),
    **No** when 5.2.A has modes but none are invasive (CPAP/HFNC/NC only);
    max FiO₂, max MAP / CPAP (both when both used),
    supplemental O₂ >21% = Yes when any 5.2.A or hourly max FiO₂ > 21%.
    **DMS wins** unless the field's "Not Recorded / Not Done" status is set.
  - 5.2.B → pH / PaO₂ / PaCO₂ low–high; 5.2.C → apnea / desaturation /
    severe desaturation totals.
  - 5.1.C / 5.1.D / 5.2.D → the Yes/No presence fields (**No** and empty
    lists when DMS rows are removed — same revert rule as respiratory).
  - When DMS has **no** qualifying 5.2.A rows for the day, respiratory
    support / modes / intubation / supplemental O₂ mirror **off**. When 5.2.B
    or 5.2.C have no data, blood gas and episode totals mirror **cleared**
    (unless Not Recorded / Not Done).
- **Helper 4** (`main._overlay_helper5_from_mml`, module `mml_helper5_autofill.py`):
  - lowest glucose = min of readings **< 45 mg/dL**; highest = max of
    readings **> 125 mg/dL**; axillary temperature = min of readings
    < 36.5 °C, else max of readings > 37.5 °C.
  - 5.2.B pH → `ph_readings_json` (one row per gas entry) and derived
    `metabolic_acidosis` (Yes if any pH **< 7.2**), **fill-if-blank** unless
    metabolic acidosis is **Not recorded / Not done**.
  - **Fill-if-blank only** — a typed value is never replaced.
- Both use the DMS sheet dated that calendar day **plus** today's still-open
  sheet (readings logged before the 08:00 rollover).

### (b) Page-side autofill — the page fills its own fields, then saves
- **Helper 3** (`InfectGIHemaLog.jsx`):
  - `applyFeedVolumeFromMml`: cumulative volume = sum of EF-row volumes;
    feeds with no NPO hour set **NPO = No** and **Enteral feeds = Yes**; NPO hours and no feed set **NPO = Yes**; a sheet with both is left blank (fill-if-blank).
  - `applyFeedTypeFromMml`: feed types = distinct EF milk types (FM/EBM/PDHM).
  - `applyFeedVolumeCalcFromWeight`: **feed volume (ml/kg/day) =
    cumulative volume ÷ weight**, where weight = the latest DMS weight on or
    before that day **if it has regained birth weight, else birth weight**;
    rounded to 0.1. "Force refill" overwrites a stale value.
  - `applyTransfusionFlagsFromMml`: 5.6.A products → #28–30 Yes. A nurse's
    own Yes/No stays; the DMS only clears a Yes it set **in this page session**
    (the marker isn't saved — see PR #49 comment).
- **Helper 4** `applyGlucoseAutofill` mirrors the server overlay on the page.
- **FiO₂ AUC**: DMS hourly `resp_a_hourly` (else 5.2.A time ranges) → Form J
  (FiO₂, hours) at the 12 h boundary (`mmlRespASync.buildFio2AucRowsFromMmlPayload`).
  Fill-if-blank only. Window **start times** (each Helper day): Form B **TOB** and
  TOB+12 h when still blank; `00:00` / `12:00` only if TOB missing (`fio2StartTimes.js`).
  If the nurse typed one window's start, a blank other window starts 12 h from it
  (windows never overlap), on the web and in the DMS sync (`mml_fio2_auc_sync.py`).
  Auto on Form J load, after DMS save (`portal-mml-saved` / write-through), and
  via **Prefill from DMS**. No assumed room air for empty hours.

### (c) Write-through on DMS save — actually saved into the helper
- `main._sync_helper3_transfusions_from_minimal_monitoring`: after a DMS save,
  sets Helper 3 transfusion fields to **True** for products in 5.6.A (never
  False; skips locked days unless an override is active). Uses **Form E Day 1
  Date** to find the helper day (none if Day 1 Date is blank).
- `mml_fio2_auc_sync.sync_fio2_auc_from_minimal_monitoring`: after a DMS save,
  merges hourly `resp_a_hourly` (or else 5.2.A time ranges) into Form J
  `fio2_logs` for the NICU day keyed off **Form B date of birth** (day 1 =
  DOB calendar day). Fill-if-blank; refreshes windows that are blank or only
  tagged `source: "dms"`; never overwrites nurse-entered Form J values.

## 4. Completion % (the day badges and ticks)

Server functions — the pages use the same rules, and page % must equal
server % (fixed 26-09-2026):

| Helper | Function | Notes |
|---|---|---|
| 2 | `main._compute_completion_pct` | respiratory 22 items (+4b when both CPAP and MAP used; weight 2.1 retired 29-09-2026), CV, neuro (cranial-USG items only when USG done) |
| 4 | `main._infect_completion_pct` | GI items conditional on NPO / enteral answers |
| 5 | `main._metab_completion_pct` | AKI and ROP sub-items not counted. #23 ROP screening due and #24 ROP screened are both always asked (#24 no longer hidden when not due, PI 2026-10-20); #25 ROP detected only if screened |

Helpers 2 and 5 are scored **after** the DMS overlay (§3a), so a day can reach
100% from DMS data alone.

## 5. Weight
- Recorded **only** in DMS 5.7.A (Helper 2's 2.1 Weight retired 29-09-2026;
  old values stay in `resp_cv_neuro_day_logs.weight_kg`).
- `GET /minimal-monitoring/{id}/latest-weight-kg/{date}`: most recent DMS
  weight on or before that date (grams ÷ 1000).
- **Weight-change warning** (DMS, advisory): day's last weight vs yesterday's
  last — age < 14 d: > 2% either way; age ≥ 14 d: any loss, or gain ≥ 2%
  (`MinimalMonitoringLog.jsx weightChangeWarning`).


**Urine output, Helper 4 item 13 (PI 2026-11-11).** Nurses type the **ml** passed in each window (8am–2pm 6 h, 2pm–8pm 6 h, 8pm–8am 12 h). The screen shows each window as ml/kg/hr using the latest DMS weight on or before that day, or the birth weight while the DMS weight is still below it. The total is ml/kg/hr over the windows that have a value, and the server works it out again on every save (`value_ranges.check_urine_save`). Until 11 Nov the screen labelled the windows ml/kg/hr and the total was their sum; the stored values were millilitres all along (median 2.5 ml/kg/hr when read as ml).
- Above **15 ml/kg/hr**: refused on save (422) when that window's value is being typed or changed. A value saved earlier never blocks saving the rest of the day.
- Above **6** or below **0.5 ml/kg/hr**: saved, with a warning under the box; data query `URINE_OUT_OF_RANGE` (one per window; facts carry the ml, so a later weight does not reopen a confirmed value).
- A window left blank without "Not Recorded / Not Done": data query `URINE_WINDOW_MISSING` (one per baby, listing the days), raised 24 h after the day's last window ends.

**DMS Edit (PI 2026-11-03).** Each saved reading in a block's Readings table has **Edit**: it opens in the form above ("Editing reading of …", **Done editing**) and saves automatically; the audit trail keeps the old value. The hourly tables (vitals, glucose, feeds, weight) were already editable in place. On an earlier sheet the blank "new reading" form, **Log another reading** and "tap to add" on empty slots are hidden. A sheet remembered from an earlier visit reopens only if it still takes new readings.

## 6. Locking, override, concurrent edits
- **Lock** = `PATCH …/{day}/submit` → `submission_status = submitted`.
  A past day stays editable ("Past day — still editable") until it is locked. Locked days reject edits (403) unless an
  override is active.
- **Override & Unlock** (Global PI, the Project Scientist at any site — PI 2026-11-26, or the site PI for own-site babies — PI 2026-11-12; not site scientists, nurses or tech support. The window reopens the day for whoever edits it; a Project Scientist unlocks for the site staff and stays read-only; `deps.can_override_helper_day`, `main._override_unlock_day`):
  reason ≥ 5 chars, 1–24 h window, recorded on the row
  (`override_unlocked_until`, `override_reason`, `override_by`) and in
  `audit_log`. The page shows "Day N reopened by override …" only while the
  window is active. Re-locking clears the override.
- **Stale write**: Helpers 2/4/5 return 409 if the day changed since it was
  loaded (`concurrent_writes.assert_fresh_write`).

## Location / area of the baby (PI 2026-11-04)

Helper 4 "4.6 Location", Form E "Area of admission" and Form D "Transferred
out on 1st day: Location" use one list (`utils/helperLocation.js`): **DR,
NICU, HDU, Nursery, Transitional nursery, KMC nursery**. Form D has no DR.
Every site stores the same generic area so sites compare like with like. A
site that sends its ward names sees them on the buttons only (PGIMER: DR =
AMCC 1A, NICU = AMCC 4A / 4B, Nursery = AMCC 5A / 5B, Transitional nursery =
AMCC 1C LR nursery, KMC nursery = AMCC 5C); other sites see the area alone
until they send theirs. Earlier labels (Step-down/Nursery, KMC-N, AMCC-…)
are shown as the matching area and saved that way on the next save; any
other saved value (e.g. "Other") stays as an extra button.

## Saved Helper days open in view mode (Harsh 86b5ded; PI 2026-11-04)

A saved Helper 2 / 4 / 5 day that is not locked opens in view mode with
"Edit Day N"; a locked day with a live Override & Unlock opens in edit mode.
DMS values that fill in on their own (Helper 2 fluid bolus and blood gases;
Helper 3 NPO / feeds / feed type / volumes / transfusions; Helper 4 glucose)
are saved quietly when they change on such a day, so the stored day matches
the screen. Locked days are never changed. A day without DMS feed readings
is not filled (a blank DMS volume is no reading, not 0 ml).

## DMS drugs: one drug per row (PI 2026-11-06)

5.1.C vasoactive drugs, 5.1.D PDA agent, 5.2.D postnatal steroids (and 5.6.A
transfusion products) take one choice per reading; two drugs running at
once are two rows. A dose change is a new row of the same drug at the time of
the change; "Stopped at this time" records the end (no dose needed). In the
readings table the latest row of each drug has **Change dose** (new row,
same drug and unit, time now; only the dose to type) and **Stop** (saves a
stopped row). Above the table one line per drug shows the doses over time,
e.g. "Dopamine: 10 → 15 → 20 mcg/kg/min (10:18 · 10:23 · 10:24)". A drug row
with no dose is marked "Dose not entered" (warning only). Vitals (5.1.A blood pressure, 5.1.B temperature) is
its own module on the page (stored block `cv_a` unchanged; 5.1.B is a UI split).
Old readings with more than one choice were split by `backend/dms_split_drugs.py`
(one row each, same date / time / stamps; a dose on a multi-drug reading
stays on the first drug only).

## Save checks on the DMS and Helpers (Harsh audit, 2026-12-06/07)
All times IST (`clinical_time.clinical_now`). A reading or value already saved, unchanged, never blocks a save.
- **DMS readings not yet happened** (`dms_sheets.future_readings`): a new or changed reading timed after now
  (+5 min clock grace) is refused (422). A clock time belongs to the sheet: 08:00–23:59 on the sheet date,
  00:00–07:59 the next morning. The old "Same as previous hour" copy button, which filled hours still to come,
  was removed (PI 2026-12-05); a saved future reading is shown in red with a note.
- **DMS readings that cannot belong to the sheet** (`dms_sheets.misplaced_readings`): no valid HH:MM time, a
  date other than the sheet date or the next morning, or a time before birth -> 422. On a first sheet that starts
  after 08:00, its 00:00–07:00 rows are the next morning, not "before birth" (`dmsDayWindow.flowsheetSlotIsBeforeBirth`).
- **Corrections on older sheets** compare against the sheet's own record **and** the next date's record (older
  builds stored the 00:00–07:59 readings under the next calendar date), so editing a saved reading is no longer
  refused as a "new reading" (`dms_sheets.combine_stored`).
- **Helper day not started yet** (`stay_end.future_day_refusal`): Helper 2/4/5 Day N is refused until its sheet
  starts (first sheet + N − 1, 08:00).
- **Locked days** (`main.refuse_locked_helper_day`): the create (POST) routes now refuse a submitted day without
  an active Override & Unlock, like the PUT routes (403). A correction saved during an override keeps the day
  locked: the client's submission status is ignored (`main.helper_day_changes`).
- Tablet app: these refusals are new; its offline queue must show them rather than retry for ever.

## Ward names (2026-12-07/08)
Helper 4 Location and the View Entries Outcome show the site's ward names for **GMCH Chandigarh and AMC** as well as
PGIMER (`utils/helperLocation.js` `SITE_WARDS` = `baby_location.SITE_WARDS`).
