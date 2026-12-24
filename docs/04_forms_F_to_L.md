# 04 — Forms F to L

## General rules for every "auto-fill" on these forms

1. **Fill-if-blank.** A prefill only fills a field that is empty; it never
   replaces an answer. Auto-filled fields show a small "from daily logs" /
   "auto-filled" badge until edited.
2. **Stale warning.** If the source now disagrees with a saved answer, an
   amber "the source data now disagrees …" warning appears — nothing changes.
   **Form H (PI 2026-12-03):** one "Answers differ" card per answer
   ("Form H: No → Helper 2 · day 3: Yes") with **Change to …** (that one
   answer) or **Keep …**. Keep is saved with Form H in
   `neonatal_morbidities.source_kept` (`{field: {form_h, source}}`); the card
   and the data query `FORM_H_SOURCE_MISMATCH` (one per field,
   `backend/form_h_source_mismatch.py`) stay closed until either answer
   changes. Each section keeps **Refill empty fields** (blanks only). Form H
   re-checks the logs when it opens and when a DMS sheet is saved in the same
   browser; there is no timer. Form F seeds IVH / cPVL blanks only before Form
   H is first saved.
3. **Force refill** (Form H "all domains" after a death; Form I per section and
   "all PMA checkpoints") overwrites existing answers with the current source
   values, after a confirmation. Form H has no per-section Force refill: the
   per-answer cards replace it.
4. **Save-time conflict check.** Form H (`confirmFormHConflicts`, all 10
   domains) and Form I (`confirmBrainInjuryConflicts`) re-fetch the live source
   just before saving and ask for confirmation if a typed answer disagrees.
5. **Apply-only suggestions** (BPD, NEC stage, Form M composites, Form G item 18)
   never fill anything until someone presses Apply — chapter 05.

Consequence for data checks: **a saved field answered before its source data
existed stays as it was** until someone reopens the form and applies the
warning / Force refill. This is by design.

---

## Form F — Cranial ultrasound (`cranial_usg_records`, API `/form-h/…`)

- `scan_entries` = list of scans (date, per-side IVH grade None–IV (IV = PVHI),
  per-side cPVL grade, PHVD etc.). DOL = scan date − DOB + 1.
- Scan schedule (PI 2026-11-13, page `SCHEDULES` = `site_summary.cranial_windows`),
  the same 3 scans for every baby: Day 7 ± 1, Day 28 ± 2, then discharge or
  40 ± 1 wk PMA (term-equivalent age), whichever is earlier. If the stay ends
  after Day 30 and before 39 wk PMA, the final scan is one in the last 2 days of
  the stay (page tick and daily summary alike). The daily summary raises
  "Cranial USG … not done" 2 days after a window closes with no scan from 1 day
  before to 2 days after it; windows starting after the stay ended are skipped.
  (Before 13 Nov: < 28 wk / < 1000 g Day 1–3, 4–7, 10–14, (21), 28, 36 and
  40 wk PMA; 28–31 wk Day 4–7, 10–14, 28, 40 wk PMA.)
- **Helper 2 gate:** if Helper 2 ever flagged IVH or cPVL
  (`GET /form-h/{id}/helper2-neuro-flags`) and Form F has **no scan**, a banner
  asks for a scan and the tick is withheld.
- Feeds: Form H IVH/PVL/PVHI/PHH/ventriculomegaly (below), brain-injury
  suggestion (ch. 05), AE advisory for severe findings not yet in Form H
  (`ae_reference.detect_pending_cranial_usg_findings`).

## Form G — ROP screening (`rop_screening`)

- Visits in `screenings` JSON (date, method, stage/zone per eye, plus status).
  **DOL** = screening date − DOB + 1 (birth day = DOL 1, PI 2026-09-27);
  **PMA** = GA at birth + (date − DOB) (`rop_form_g_linkage.calculate_dol_and_pma`
  = page `calculateDOLandPMA`).
- **Auto-suggested visits:** a Helper 4 day with ROP detected creates a dated
  visit row with no detail (`rop_form_g_linkage.sync_rop_screening_from_metab_log`);
  it raises a **review alert** until filled or removed
  (`compute_rop_review_alerts`) — this blocks the tick.
- Worst stage / zone / plus / A-ROP / treatment per eye; outcome; final
  screening date; **item 18 "ROP requiring treatment" = Yes automatically when
  treatment required in either eye**, otherwise manual (suggestion — ch. 05).
- Feeds **Form H ROP per eye** (`rop_consistency.derive_form_h_rop_from_form_g`:
  worst stage/zone/plus/A-ROP/treatment per eye) and a Form G ↔ Form H
  mismatch report (`build_rop_consistency_report`; reviewed items stored in
  `neonatal_morbidities.rop_flags_reviewed`).

## Form H — Neonatal morbidities (`neonatal_morbidities`)

**H5.4 Miscellaneous (PI 2026-11-06; not numbered on the CRF yet).**
Miscellaneous Yes/No (`cv_misc`). If Yes: Tachycardia Yes/No (`tachycardia`)
→ type, select all that apply (`tachycardia_type`: Sinus tachycardia, PSVT,
Ventricular tachycardia, Others + `tachycardia_other`); Bradycardia Yes/No
(`bradycardia`) → type (`bradycardia_type`: Sinus bradycardia, Heart block)
→ heart block degree (`heart_block_degree`: First / Second / Third degree
(complete)). All strings; details are saved only under their Yes. Manual
(no prefill). Not part of the Form H tick (outcome, discharge, sign-off).

**Outcome Died (PI 2026-10-31):** H12.4 asks Date of death (stored in `discharge_date`, prefilled from Helper 4) and Time of death (`death_time`); the Discharge Date box is hidden. Both are needed for the Form H tick. Form I's in-hospital mortality takes them.

**H12 Hospital Course from the daily logs (PI 2026-11-24, `backend/hospital_course.py`, `GET /neonatal-morbidities/hospital-course-prefill/{id}`):** only once Form H has a discharge date (or date of death), blank H12 boxes are filled and marked "from daily logs"; typed values are never overwritten. 253 Total LOS = discharge date − date of birth (days, not +1); 254 NICU days = Helper 4 days whose Location includes NICU; 255 / 256 / 257 O₂ / Vent / CPAP days = the H2 counts (Helper 2 supp_o2, intubated, CPAP mode); 258 PN days = the H3 count (Helper 3 PN); 259 age at full feeds = first Helper 3 day with feed volume ≥ 150 ml/kg/day, as age (day 1 = 0); 260 discharge weight = last DMS weight in the 7 days up to the discharge date ("from DMS <date>"). 261 Discharge HC is typed (not in the logs).

**Outcome without a date:** H12.4 has "Clear outcome (baby still admitted)" (the outcome buttons cannot be un-ticked). Data query `FORM_H_OUTCOME_NO_DATE` when Form H has an outcome but no discharge date / date of death, with the last DMS date and Helper 4 day (01-B-003, 24 Nov 2026).

**Follow-up calendar H12.6 (PI 2026-11-19):** when the outcome is one where the baby leaves alive, the nurse books a date (Clinic visit / Telephone) for the **next** Form I checkpoint still to come (PI 2026-12-05: 36 wk at discharge, 40 wk at the 36 wk assessment, 44 wk at the 40 wk assessment; later ones may be booked early), inside its window, or records why not; Submit waits for it (Save does not). The calendar is on Form H12 – Hospital Course. Babies not randomised, or born before the trial start, have no calendar: the card shows why and Submit is not held. Rules, emails, data queries and the parent slip: README "Follow-up calendar on Form H".

Sign-off (form completed by, designation, date) is at the end of H12 Hospital Course; the separate Review & Submit tab held nothing else and was removed (PI 2026-10-31). Completed by is a drop-down.

One record per baby, filled across the admission. Required for completion:
outcome + discharge date + sign-off + all infection windows reviewed + no
field error (chapter 06). **Discharge date here is the "discharge date"
everywhere** (helper cut-off, death/alive checks, suggestions).

### Saving one module at a time (PI 2026-12-05)
Each module (H1 Neurological ... H12 Hospital Course) has its own **Save <module>** button under it. It sends only that module's fields (`components/formh/formHSectionFields.js`, generated from FormH.jsx by `node scripts/formh-section-map.js`; a test fails when it is stale) plus any field no module claims that changed since the last load or save. The other modules keep their saved values, so a value refused in one module (for example a range rule) does not block saving another. The "Answers differ" confirm only lists that module's fields. The bottom **Save** still saves the whole form; **Submit** keeps all its checks. The follow-up calendar saves H12 only before booking.

### The 10 auto-fill domains (each = one `GET /neonatal-morbidities/<x>-prefill`)

| Domain (CRF) | Source | What is derived | Deliberately manual |
|---|---|---|---|
| Vascular access (H10, #206–216) | Helper 4 | line Yes/No + day counts (PICC/UVC/UAC/PV/PA, extravasation) | line complication type |
| Metabolic (H4.1, #95–115) | Helper 4 + DMS 5.3.A/5.3.B | hypo/hyperglycaemia (Helper 4 values and DMS readings both counted only if < 45 / > 125 mg/dL; a normal value typed in Helper 4 is ignored), acidosis, dyselectrolytaemia split by Na < 135/> 142, K < 3.5/> 6, iCa < 0.9/> 1.2; ALP peak, lowest Ca/P | symptoms/status; osteopenia Yes/No |
| Renal (H7.1, #173–178) | Helper 4 | AKI, KDIGO stage (current then legacy column), peak creatinine, dialysis, AKI date (via Form E Day 1 Date) | oliguria (needs weight) |
| Haematology (H6, #147–172) | Helper 3 + DMS | jaundice intervention, phototherapy, exchange (count = days), PRBC/platelets/FFP (+counts), peak TSB, lowest Hb; max direct bilirubin from DMS 5.4.B | anaemia Yes/No, jaundice type/aetiology, BIND |
| Neurological (H1, #1–34) | Helper 2 + DMS 5.5 | seizures (+date), ventriculomegaly Yes/No, VI/AHW/TOD/RI maxima | IVH/PVL grades (come from Form F), seizure type/EEG/AEDs |
| Cranial USG → IVH/PVL | **Form F** | per-side max IVH/PVL grade, its date and age, side; PVHI (IVH IV); PHH (≈ Form F PHVD); ventriculomegaly Yes (second source) | PVHI/PHH free text |
| GI (H3, #68–94) | Helper 3 + DMS 5.4.B | feed intolerance, PN, probiotic, cholestasis (Yes if any helper day is Yes, or if a direct bilirubin is recorded), NEC (= any day **suspected**) + date/age, first-feed age, PDHM/EBM/FM day counts, max direct bilirubin | NEC **stage** (suggestion, ch. 05), surgery detail, full-feed age |
| ROP / thermoregulation (H8/H9) | Helper 4 (+ Form G per eye) | ROP screened / ROP Yes + dates; hypo/hyperthermia **from the temperature value** (< 36.5 / > 37.5), min/max temp | thermal severity/location/aetiology |
| Cardiovascular (H5, #117–146) | Helper 2 + DMS | HS-PDA, shock, inotropes + drug ticks, PDA medical Rx, fluid bolus (+count from DMS 5.1.C / `cv_b`), lowest SBP/DBP/MAP from DMS 5.1.A | echo detail, VIS, hydrocortisone; H5.4 Miscellaneous (manual, below) |
| Respiratory (H2, #38–67) | Helper 2 | O₂ days, NC/CPAP/NIPPV/HFNC (+days), invasive ventilation (+days, from the intubation flag), steroids, pulmonary haemorrhage, pneumothorax, chest drain, PH, extubation failure, caffeine, apnoea + onset | **BPD** (suggestion, ch. 05) |

Plus:
- **Infection (H11)** — `get_infection_detect` never fills a field. It lists
  candidate windows by the PI's rule, in priority order: culture-positive >
  sepsis-screen-positive > antibiotics > 5 continuous days > meningitis > CLABSI >
  VAP. Each must be marked reviewed (`infection_flags_reviewed`) or turned into
  an episode ("Add infection for this").
- **Survival check** — a Helper 4 "did not survive" day shows a banner offering
  Force refill of all domains at once (`get_survival_check`).

### Form H save rules and new suggestions (audit 2026-12-05 / 07)
- **Dates** (`discharge_rules.py`, `main.apply_form_h_changes`): discharge / death date not in the future and not
  before the date of birth; time of death HH:MM, not in the future, not before the time of birth. Checked only when
  outcome, date or time changes. Changing the outcome away from Died clears the time of death.
- **Suggestions from the logs:** IVH / cPVL "Diagnosed" = **No** when Form F has a dated scan and every grade is
  None (a later graded scan turns it Yes and shows "Answers differ"); hypoglycaemia episodes = Helper 4's count for
  each saved day, else the DMS glucose readings < 45 on that sheet; Q211 line complications "None" = no day logged
  one; ages (NEC onset, apnoea onset, age at death) never below 0.
- **Columns:** four Yes/No columns made BOOLEAN by an old migration (`nec_resection`, `nec_stoma`, `aki_dialysis`,
  `aki_oliguria`) are turned back into text keeping each answer (`FORM_H_YES_NO_TEXT_PATCHES`); already text on
  trial (7 Dec), the fix was for training.

### Q49 Integrated Oxygen Exposure, both ways (#162 2026-12-17; PI 2026-12-21)
Read-only, set by the server on every Form H save from the Form J FiO₂ sheets (`fio2_auc_rules.oxygen_exposure_parts`
= `utils/oxygenExposure.js` `oxygenExposureParts`), every row of every day, 08:00 to 08:00, no day cap:
- **Q49 `oxygen_exposure`** = Σ (FiO₂ % × hours), **21 % included** (PI: room air is the minimum exposure; the difference is
  taken in analysis). 40 % for 7 days = 6720.
- **49a `oxygen_exposure_hours`** = hours logged on the sheets.
- **49b `oxygen_exposure_above_air`** = Σ ((FiO₂ % − 21) × hours), a FiO₂ at or below 21 % adds 0 (= Q49 − 21 × hours when every
  row has a FiO₂). Published cumulative-oxygen measures use either form, so both are kept.
A page value for any of the three is ignored; with no FiO₂ hours logged an older hand-typed Q49 is kept.

## Form I — Study outcomes (`study_outcomes`)

**Reason for loss to follow-up (PI 2026-11-06; not on the paper CRF).** At
36, 40 and 44 wk, when no Method of Encounter is entered, "If not assessed:
reason for loss to follow-up" (`ltfu{wk}_reason`: could not be contacted,
family relocated, family declined the visit, consent withdrawn, seen at
another hospital without records, Other + `ltfu{wk}_reason_other`). Choosing
a method clears it on save. A recorded reason counts the baby as lost to
follow-up at that checkpoint at once (CONSORT Boxes 9-11, At a glance);
without one, lost to follow-up still starts 28 days after the expected date.
Reminders before each checkpoint (window = date ± 2 days, emails for babies
at home): README "Follow-up due" (`followup_due.py`, PI 2026-11-17).

**One death, one entry (PI 2026-10-31):** cause, date and time of death entered at any place carry to every other mortality place answered Yes (`utils/deathDetails.js`). A place changed by hand keeps its own text. Age at death uses date and time of birth and of death (hours rounded, days completed); if either time is missing, the dates alone.

| Section | Source | Rule |
|---|---|---|
| I.1 Resuscitation | Form B | PPV → ventilation required; chest compressions; intubation; time to spontaneous breathing (seconds). "Switched to 100% O₂" and HIE manual (the page says so; HIE feeds the AE scan, docs/07). |
| I.2 Post-resuscitation (`get_post_resus_prefill`) | Helpers 2/4/5, Form H | #7 resp support 0.5–72 h: "No" only when days 1–3 all have a Helper 2 log with the item answered; #8 EOS / #9 LOS from infection windows (onset ≤ day 3 / after); **"No" only once the period is observed** (EOS: days 1–3 logged; LOS/culture: stay ended); mortality ≤ 7 / ≤ 28 d "No" only if known alive past that age |
| I.3–I.5 at 36 / 40 / 44 wk PMA (`get_pma_assessment_prefill`) | Form H, Form F, Form G, Form K, Helpers | death (incremental windows), BPD (36 wk), NEC ≥ IIA, brain injury, ROP — **chapter 05**. Needs Form E Day 1 Date and gestation. |
| I.6 Overall | Form H prefills | MV/CPAP/HFNC/NIPPV days, sepsis overall (any infection window), in-hospital death + date: Yes from Helper 4 or Form H outcome Died; **No only once the stay has ended** (PI 2026-10-31; a baby still admitted stays blank) |

### Form I and J save rules (audit 2026-12-07)
- **Form I dates** (`study_outcome_rules.py`): every death date, BPD / NEC / IVH / cPVL / ROP date of diagnosis
  and the completion date: not in the future, not before birth; times of death HH:MM, not before the time of birth;
  mortality ≤ 7 / ≤ 28 days must fall within 7 / 28 days of birth. Only changed fields are checked. The page now
  shows the server's reason instead of "see console".
- **Form I hidden sub-answers** (`utils/formIVisibleAnswers.js`): a sub-answer whose parent no longer shows it
  (death No -> its cause/date/time; ROP No -> treated/date; Telephonic only -> "other" method ...) is sent empty.
- **Form J (FiO2 AUC)** (`fio2_auc_rules.py`): the server works out `total_auc`, `mean_daily_fio2`, `excess_o2_auc`
  from the saved windows (AUC = Σ FiO2/100 × hours; mean = AUC/hours × 100; excess = AUC − 0.21 × hours); the
  client's totals are ignored, so a save without them no longer wipes them. A new or changed window is refused if
  the block is not 0-12h / 12-24h, the day is < 1 or has not come yet, a duration is ≤ 0 or > 12 h, or the rows add
  up to more than 12 h.

## Form K — External hospital / follow-up (`external_hospital_assessments`)
- One row per visit week (36 / 40 / 44…; unique per `assessment_weeks`).
- Death, respiratory support (BPD), NEC, IVH/cPVL per side, ROP per eye +
  treatment, sepsis, MRI done. **Read by** the BPD, ROP, NEC, brain-injury and
  composite suggestions (a visit is dated at its PMA week).

### Form K save rules (audit 2026-12-07)
- Only the answers sent change an existing visit (a partial save used to empty the others).
- A new visit's week must be 22–60 weeks PMA and not before the gestation at birth.
- Dates (death, respiratory support, NEC, IVH / cPVL, ROP treatment, completion) not in the future and not before
  birth; time of death HH:MM and not before the time of birth (`external_visit_rules.py`). FiO2 and flow rate
  ranges: chapter 10.

## Form L — MRI brain (`mri_brain_assessments`)
- Item 1 "Selected for MRI subset" is **set by the portal, never typed**
  (PI 2026-12-22; protocol amendment draft v1.4, `mri_allocation.py`):
  - who: every randomised baby (not randomised in error) alive on the day they
    reach 34+0 weeks PMA (date of birth + 34 weeks − gestation at birth, as the
    Form I checkpoints). A death on or before that day: not allocated. A baby at
    home with no death reported: allocated;
  - how: stratified by site; permuted blocks of 4 or 8 (size random), one in four
    selected per block; a block is drawn (`secrets.SystemRandom`) only when the
    site's previous one is used up, so no future allocation exists; blocks
    (`mri_allocation_blocks`) are never shown by any API, report or export. The
    arm is not known to the portal and not used;
  - when: in the data checks run (after saves and hourly); babies due the same day
    in order of birth date, then ID; babies already past 34 weeks when it started
    in the order they reached 34 weeks;
  - record: `mri_allocations` (one row per baby, never edited), Form L item 1 set
    (row created if none), audit action `MRI_ALLOCATION`. A save of Form L never
    changes item 1 (before allocation it stays empty). `GET /mri-allocation/{id}`
    gives what Form L shows (allocated YES / NO with date and PMA, or the date it
    will be allocated, or why not);
  - a YES is emailed once to the site's Site PI and Site Scientists (IDs only,
    08:00–20:00 IST) to book the MRI between 40+0 and 44+0 weeks PMA.
- If Yes: MRI date + domain findings + overall Normal / Abnormal. Feeds Form I
  "abnormal MRI at TEA" (40 wk) and Form M 12b.

## Form M — Blender data & summary (`blender_study_summaries`)
- L.2 initial / exit / max first-hour FiO₂ + per-minute FiO₂ (filled after
  unblinding — the delivery-room FiO₂ is blinded during the trial).
- L.3 composite outcome 1, composite outcome 2, MRI abnormality — stored
  `"yes"/"no"/"na"`; **suggestions with Apply** (chapter 05).
