# 02 — Forms A to E

Frontend pages: `ScreeningForm.jsx` (A), `BirthResuscitationForm.jsx` (B),
`FormC.jsx`, `FormD.jsx`, `FormE.jsx`. Backend: `main.py`. Forms A and B are
**frozen** (PI, 2026-09-19): wording changes only by explicit decision.

---

## Form A — Screening (`screenings`)

**Where it starts.** Normally from the Gestation Log: a Reliable, in-window
gestation check → "Continue to Form A" stores a seed in the browser
(`localStorage.ga_check_seed`) → Form A pre-fills Best-estimate GA + Method
and, once saved, links back to the log entry (`PATCH /ga-check/{id}/link`).

**Server rules**
- **No screening id / no save unless GA is 25w0d–31w6d**
  (`main.require_ga_in_inclusion_window` → 422). Window constants
  `GA_MIN_TOTAL_DAYS = 175`, `GA_MAX_TOTAL_DAYS = 223`.
- `screening_status` is recomputed on every save and re-healed on every read
  (`main.compute_screening_status`, `heal_screening_status`):
  | Condition (in order) | Status |
  |---|---|
  | GA "Neither" (legacy path) | Screen Failure |
  | no GA | Pending |
  | GA outside window | Not Eligible |
  | any exclusion Yes | Screen Failure |
  | consent Yes | Eligible ("Trial run" retired 2026-10-18: refused on save, no longer counts) |
  | consent No / Not approached | Not Eligible |
  | otherwise | Pending |
- Identity fields go to `participant_pii` (chapter 01 §4).

**Page rules (`ScreeningForm.jsx`)**
- Best-estimate GA is item 1 (the old "Gestation known?" item was removed
  23-09-2026). GA outside the window shows "Not eligible" and **locks Forms B+**.
- **LMP cross-check** (`lmpMismatch`): if Method = LMP, the LMP-implied GA
  (as of the screening date) is compared with Best-estimate GA; > 3 days apart
  → amber warning (does not block).
- CR number / admission number format per site (`idFieldRule`):
  PGIMER CR 12 digits (**required** on Form A); AMC CR `serial/year`
  (required); admission numbers optional with per-site digit counts.
- Mobiles: 10 digits starting 6–9.
- Exclusions (A4): structural anomaly, hydrops, decision to forego
  resuscitation, insufficient time, IUFD — each Yes needs its detail.
- Consent (A5): relationship + nurse required for Yes / No;
  **signature pad only for Yes** (a refusal saves without one);
  refusal reasons required for No, not-approached reasons for Not approached.
- `is_complete` sent on every save = `validate()` found nothing missing.
- **Consent after Form A is saved** (`pregnancy_followup.consent_change_error`,
  server 422 on `PUT /screenings/{id}`, PI 2026-10-20; only once
  `explicitly_saved`; Site PI / Global PI may correct a data-entry mistake):
  - **Yes stands** for every admission of the pregnancy; it is not changed to
    No. If the woman herself withdraws, record it in A6.
  - **No (refused) is final**: she is not approached again.
  - **Not approached → Yes** is allowed on a later admission while her GA
    today (Form A GA + days since screening) is 25w0d–31w6d. Edit the same
    Form A; never a second one (same CR is refused anyway).
- **A6 Pregnancy follow-up** (consent Yes only; `components/PregnancyFollowUp.jsx`,
  `PATCH /screenings/{id}/pregnancy-follow-up`, saved without unlocking Form A):
  discharges home undelivered + readmission dates (in order, only the last may
  lack a readmission), pregnancy outcome (Delivered here / Delivered elsewhere / Stillbirth (PI 2026-12-01: no Form B; Form B refuses to save, a draft Form B must be removed first; stage "Stillbirth"; CONSORT Box 7 "No Form B yet" sub-line; ends her Gestation Log entry) /
  Lost to follow-up + date; not "elsewhere/lost" once Form B exists) and
  **consent withdrawn by the woman** + date (not once Form B exists; Form B is
  then refused). Columns `screenings.pregnancy_episodes` (JSON),
  `pregnancy_outcome`, `pregnancy_outcome_date`, `consent_withdrawn`,
  `consent_withdrawn_date`. CONSORT boxes do not yet show withdrawals separately.

---

### Form A from the Gestation Log (PI 2026-12-08)
- The log asks for the mother's **first name (required) and surname** separately (`mother_first_name`,
  `mother_surname`, encrypted; `mother_name` stays the two joined, for search, matching and older entries;
  `ga_check.ga_check_name_parts`). Form A takes the parts as logged instead of splitting `mother_name`. An older
  client that sends only `mother_name` still works (parts left empty). Hidden like the other identity fields from
  users without identity access.
- The log entry's **site** carries over to Form A: shown, not asked again.
- Ticks and unlocked forms on the sidebar belong to the baby the page is on: a late status for the previous baby
  is ignored (`FormProgressContext`), so a new Form A starts with fresh ticks.

### Exclusion found after consent (PI 2026-12-27; `exclusion_after_consent.py`)
- Only **structural anomaly, fetal hydrops, decision to forego resuscitation** can be recorded after consent. IUFD after consent is a stillbirth (pregnancy outcome / Form B 22 Not done); "no time to approach for consent" cannot happen once consent is taken. The server refuses both (422) and Form A shows why.
- Structural anomaly recorded once the baby is born (a Form B exists): Form A asks "known before birth?" (`anomaly_known_before_birth`). Only Yes makes it an exclusion; an anomaly first found after birth is not an exclusion (record it in the outcome forms).
- **No baby randomised:** consent invalid (kept on record), mother under Box 4b "Of these, exclusion found after consent was taken", not consented; Form B onwards closed (entered data kept). Data query EXCLUSION_AFTER_CONSENT.
- **A baby already randomised:** the baby stays in the trial (intention to treat): Form B and all later forms stay open, follow-up and SAE reporting continue; CONSORT Box 8 sub-row "Of these, found ineligible after randomisation"; data query EXCLUSION_AFTER_RANDOMISATION (second sign-off: Global PI or Project Scientist confirms). Analysis of these babies = analysis plan / DSMB.
- The consent answers (A5) are locked while such an exclusion stands.

### Form A save rules (audit 2026-12-07)
- **Gestation days 0–6** on the server too (`schemas.ScreeningCreate`); "30w 7d" was refused only on the web.
- **Consent and signature times** are the IST wall clock, like every other time on the form and the tablet
  (they were saved as UTC, 5.5 h early).
- **Signatures are not removed by the system.** The audit proposed dropping the ICF signature whenever consent
  is not "Yes"; the PI has **not** decided this (2026-12-07), so it was taken out: a refused Form A keeps any
  signature it already has (13 trial records on 7 Dec). Changing the answer on a saved Form A still clears the
  old answer's details on screen, as before.

## Form B — Birth & resuscitation (`birth_resuscitation`)

**Key derived values**
- **Strata**: from GA at randomisation — `< 28 weeks` if < 196 days, else
  `≥ 28 – 31 weeks` (auto, page `computedStrata`).
- **Blender letter** = the letter in the enrollment id (`01-B-123` → B)
  (`blenderLetterFromEnrollmentId`).
- **Cord clamp**: elapsed seconds from time of birth ↔ clamp clock time,
  wrapping past midnight (`cordClampElapsedSeconds`).
- IOG: baby admission no. = baby UID (auto).
- **Effective gestation** for every later form: Form B GA, **replaced by Form D
  "NBS" GA when that differs by more than 14 days** (backend
  `get_birth_resuscitation` returns it as `gestation_weeks/days` with
  `gestation_source = "Form D NBS"`; frontend `utils/gestation.resolveEffectiveGestation`).
  → A wrong Form D NBS entry shifts **every PMA checkpoint date** downstream.

**Pregnancy (single / twins / triplets / quadruplets, PI 2026-10-29)** is
recorded on the Gestation Log entry (`ga_check_log.number_of_fetuses`),
carried into Form A on "Continue to Form A" (`screenings.number_of_fetuses`,
editable there) and starts Form B's "Number of babies" when no baby of that
mother has a Form B yet. The Log of All Births birth type wins over it
(`GET /screenings/{id}/babies` returns `log_of_births_babies` and
`pregnancy_babies`); Form B warns when its number differs from the Log of
All Births. The Gestation Log entry itself is never changed afterwards (it
records what was known at the triage check): when Form A is corrected later,
the log list shows a note "Twins (from Form A)" (`form_a_babies`, display only).

**Twins / triplets (PI 2026-10-29)** — B1 "Number of babies born to this
mother" and, for 2 or more, a switcher "Baby 1 / Baby 2 …" (dashed = Form B
not entered yet; click to add it). One Form B per baby; each baby is
randomised independently with its own envelope. Chapter 01 "Twins" has the
ID and save rules. Form C for a second baby offers "Copy its answers to this
baby" from a co-twin's saved Form C (a new record; check every answer).
The sidebar shows the same switcher on every form of a twin.

**Enrollment decision**
- "Does baby require ventilation (PPV)?" = No → **not randomised, locked**
  (`applyInitialStepsNotRequired`, `lockEnrollmentNoPpv`); server assigns
  `NR-<screening id>`.
  **Enrolment ends after Form C** (maternal details): sidebar `no_ppv` lock keeps
  Forms D and later closed; Forms A–C are filled. A baby who needed PPV but was not
  randomised keeps all forms (followed for major outcomes).
- **Randomised in error** (PI 2026-11-11, `randomised_in_error.py`): with PPV
  not required, Form B asks "Was the PORTAL blender activated (allocation
  used)?" (default No = the `NR-` path above). Yes needs the enrollment ID the
  blender showed (`01-B-007`), time activated (HH:MM), reason (activated in
  error / wrong baby or twin / baby breathing, PPV not needed / other) and who
  activated it; columns `blender_activated`, `blender_activation_time`,
  `blender_activation_reason`(`_other`), `blender_activated_by`. Only an
  explicit Save sends the flag (autosave leaves it). The server
  (`apply_rules`, create and update) stores `randomised = False` and the
  blender letter, refuses an `NR-` or incomplete ID, refuses changing the ID
  or answering No once saved (the Global PI corrects a wrong entry), and lets
  only the site PI or Global PI (`site_pi`, `superadmin`) reclassify to PPV
  Yes (a baby who needed PPV at activation, then breathed, is not an error).
  Enrolment ends at Form C (sidebar `no_ppv` lock; Forms D+ locked). Data query
  `RANDOMISED_IN_ERROR` (site confirms, Global PI / Project Scientist signs
  off; resolves itself on reclassification) and one email per baby to the site
  and all-site recipients (run from `data_checks.run_checks`). Analysis plan:
  excluded from all analyses, reported in CONSORT (Box 8 sub-row), protocol
  deviation to the IEC and DSMB. Stage / tile "Randomised in error".
- Randomised = Yes needs enrollment id (`01-A-001` format on Save), randomisation
  date, strata. Randomised = No needs "Reason not randomised" (feeds CONSORT
  Box 7, chapter 08).

**Checks on Save (page `validate`)**: birth weight 300–6000 g; DOB not in
future; **birth not before the Form A screening time**; centile 0–100; time to
spontaneous breathing ≤ total resuscitation time (APGAR timer); SpO₂ > 80%
time as MM:SS; per-device PPV fields; chest compressions / epinephrine /
fluid bolus details when Yes.

**Server checks (`main.create_birth_resuscitation` / `update_birth_resuscitation`)**:
enrollment id and baby UID must not belong to another patient (409);
**enrollment id must be a complete `<site>-<A-D>-<number>` id or an `NR-`
placeholder** (`require_valid_enrollment_id_format`, 422 otherwise — added
30-09-2026 after `01-` and `01-B-` each became their own permanent record);
**the linked Form A screening must be Eligible** — GA in window, no
exclusion, consent Yes / Trial run (`require_eligible_screening_for_form_b`,
422 otherwise, applies to the `NR-` "no PPV needed" path too — added
30-09-2026 after a consent-"No" screening still ended up with two randomised
Form B rows and helper-form data, chapter 09 §1/§2). Both guards run on
every create *and* update, so they apply to any caller (web, mobile app, a
direct API call), not just the browser's own sidebar lock.

---

### Form B checks added 2026-12-08 (PI)
- **Enrollment ID sequence** (`baby_uid_duplicate.enrollment_sequence_check`, `GET /birth-resuscitation/
  check-enrollment-id`, `GET /birth-resuscitation/next-enrollment-id`): a series is site + blender letter
  ("01-D-"); the expected ID is the highest serial already saved in that series by any other baby + 1 (a twin
  counts; this baby's own saved ID never asks again; serials **900+ are test babies**, never asked about and not
  counted). The next ID is shown as soon as the letter is typed. A number that is not next is **asked once, not
  blocked** (OK = save with this ID): the blender shows the real number and gaps can be genuine.
- **35. Cord clamping time (sec)** is worked out from **11. Time of birth** and **34. Cord clamped at**; it is not
  typed. Clearing 34 clears 35 (only when 11 or 34 is edited, never on opening the form).
- **36. Time to spontaneous respiratory efforts must be MORE than 28. Duration of PPV, never equal** (user 2026-12-18, was the other way round; PI 2026-12-27: a warning, Save asks once, data query FORMB_TIME_CONFLICT, never a refusal; PI 2026-12-28, delivery room time keeping SOP: equal also warns, Harsh #181).
- **34. Cord clamped at must be at least 1 sec after 11. Time of Birth**: the same time is refused on Save (PI 2026-12-28, #181); older saves get the data query FORMB_TIME_CONFLICT.
- **45. Total time for resuscitation ≥ 36. Time to spontaneous respiratory efforts** (equal allowed): less is refused on Save, with a message under 45 too; older saves get FORMB_TIME_CONFLICT (PI 2026-12-28, #181).
- **21. HR < 100** has a third choice **Not known** (`hr_not_known`; `hr_above_100` stays empty) (PI 2026-12-28, #183).
- **Resuscitation failure = Yes is not offered** when 36 (spontaneous efforts) has a time: the baby responded; clear
  36 first if it is wrong.
- **Times** (time of birth, cord clamp, MM:SS timers): clock-face picker or typed HH:MM[:SS]. A picked time is kept
  as picked; a time after now comes back to now; a time before the Form A screening time is kept with a message and
  Save refuses it (server: chapter "Form B save rules" below).
- Options are shown in sentence case with full words; the stored values are unchanged (short codes stay stored).

### Form B 22. Initial steps: Not required / Not done (PI 2026-12-27; `initial_steps_not_done.py`)
- **Not required** is for a vigorous baby; it opens **22 (b) Reason initial steps were not required** (free text, asked on Save; `initial_steps_not_required_reason`, PI 2026-12-28, #183). **Not done** has three 22 (a) reasons: *Declared stillbirth by obstetrician*, *Decision to forego resuscitation*, and **Other** with a free-text reason (`initial_steps_not_done_other`; PI 2026-12-28: a chance to write down an unforeseen reason that is neither). The server refuses any other reason. Not done is stored as `initial_steps` False + `initial_steps_not_done` True and follows the not-randomised (NR-) path.
- **Other** makes the consent **invalid**, exactly as a forego does (PI 2026-12-28), but the CONSORT shows it on its own Box 4b line "Initial steps not done for another reason (Form B 22 (a) Other)", never as a forego or a stillbirth; with a randomised twin the consent stays valid and the baby is a Box 7 sub-row "Initial steps not done, other reason (twin of a randomised baby)". Form B shows a note saying so.
- **Decision to forego resuscitation** = like the Form A exclusion, decided after Form A: the consent becomes **invalid**. It is kept on record (never erased); Form A shows "Consent invalid" with the consent; the CONSORT counts the mother under Box 4b "Of these, exclusion found after consent was taken" (and "forego resuscitation"), not as consented (Box 5/7), and the TSC report leaves her babies out of "born to consented mothers". If a twin of hers was randomised, the consent stays valid and the forego baby is a Box 7 sub-row.
- **Declared stillbirth**: mother stays consented; never "Vigorous, no PPV needed".
- **Two stillbirth routes that agree (PI 2026-12-27):** (1) recognised before the team opens Form B -> Form A pregnancy outcome "Stillbirth", no Form B (PI 2026-12-01); (2) recognised at birth with Form B open -> Form B 22 Not done, Declared stillbirth by obstetrician. When every baby of hers is a declared stillbirth, Form A's pregnancy outcome is set to Stillbirth (date = date of birth; audit row; only from empty or "Delivered here") and Form A accepts Stillbirth with that Form B (otherwise it refuses). A Form B for a woman whose Form A says Stillbirth is accepted only as a declared stillbirth. Both routes count on one CONSORT Box 7 line "Stillbirth" (sub-rows: recorded on Form A / declared at delivery); the TSC report shows Form A stillbirths apart from "awaiting delivery". Data query STILLBIRTH_FORMS_DISAGREE when the forms disagree (twins with one baby alive: outcome Delivered here, no query). A baby resuscitated with the blender was randomised: a randomised baby who died, not a stillbirth.
- 19/20/21 not normal but 22 Not required: warning, Save asks once, data query FORMB_INITIAL_STEPS_CONFLICT — **prospective**: only Form B first saved on or after 2026-12-27.

### Form B save rules (audit 2026-12-07)
- **Date / time of birth** (`birth_time_rules.py`): refused (422) if in the future (5 min clock grace) or
  before the Form A screening date-time, **only when it changes**, so an older record still saves.
- **Removing an answer** (`cleared_fields`, `utils/formBClearedFields.js` = `main.FORM_B_NEVER_CLEAR`): the
  server skips empty values (a tablet half-save keeps the other half), so the web form lists the fields it holds
  a saved value for and now sends empty, and the server empties them. Never cleared this way: IDs, twin
  numbering, completion flags, the randomised-in-error answer and the mother's identity fields. Caution: a saved
  number outside the form's own range (e.g. an SpO2 of 0) is sent empty and so would be removed on the next save;
  none existed on trial on 7 Dec and the server refuses new ones.
- **Reading a record never applies the input checks** (`BirthResuscitationOut.check_input_rules = False`): a
  stored value that breaks a later rule used to make Form B fail to open (500).

## Form C — Maternal details (`maternal_details`)

- **GPAL consistency** (`computeGpalErrors`): gravida ≥ 1; parity ≤ G−1;
  abortions ≤ G−1; **parity + abortions = G−1**; live ≤ parity; still ≤ parity;
  live + still ≤ parity.
- **Antenatal steroids** (`computeSteroidCourse`): doses per course —
  Betamethasone 2, Dexamethasone 4 (caps 8 / 12 doses). Course "Complete"
  only when doses fill whole courses exactly. Per-drug last-dose-to-delivery
  interval (LDDI) captured separately.
- **Triple I** (`computeTripleI`, auto): maternal fever No → No; fever Yes and
  ≥ 2 of {fetal tachycardia, high TLC, maternal tachycardia, uterine
  tenderness} → Yes; all four answered with < 2 Yes → No; otherwise blank.
- "No known medical disorder" clears all disorder ticks.
- Isoimmunization Yes → Type (Rh / ABO / Minor blood group).

---

**Hidden sub-answers (audit 2026-12-07).** A sub-question is saved only while its parent answer shows it
(HDP type only with HDP Yes, MgSO4 date/GA only with MgSO4 Yes, LDDI hours only with "Known", assisted-conception
method only with Artificial, etc.); otherwise it is sent empty, so a stale answer goes on the next save.

### Form C checks added 2026-12-08 (PI)
Asked once at Save ("check"), never blocking:
- **30. pPROM = No** while Form B's indication for delivery includes pPROM.
- **33. Baseline fetal tachycardia vs 47. Fetal tachycardia**: one Yes and the other No ("Not known" is not a
  conflict).
- **14. Multiple pregnancy = Yes is not offered** when the Gestation Log entry, Form A and Form B all say one baby
  (`GET /screenings/{id}/babies` `gestation_log_babies`); correct the source record if it is wrong.
- **24 (a) FGR centile**: once FGR = Yes, a centile 1–100 **or** "Not known" ticked (stored as the text
  "Not known" in `fgr_centile`).
- Every error names its field; Yes / No answers are coloured (Yes green, No red); long option lists wrap.

## Form D — Day-1 postnatal (`postnatal_day1`)

- **GA method NBS**: if the NBS GA differs from Form B GA by > 14 days, a
  confirmation popup appears (`checkGaDiffOnBlur`) and the NBS GA becomes the
  effective gestation for all later forms (see Form B above).
- **Growth status** from INTERGROWTH-21st very-preterm centile of birth
  weight/GA/sex (`growthFromIntergrowth`, 24+0–32+6 wk only):
  < 3rd → SGA "<3rd"; < 10th → SGA "<10th"; > 90th → LGA; else AGA.

---

**Surfactant details (audit 2026-12-07).** Saved only while Surfactant = Yes, and each sub-detail only while its
own answer shows it (InSurE premedication, LISA device, adverse effects); "remained intubated" only with ET
intubation Yes. A typed LISA device that is not in the list reopens as Other + its name.

### Form D checks added 2026-12-08 (PI)
- **11 (a)(i) LUS score 1–18** (`postnatal_day1.lus_score`), asked only when the surfactant indication is
  "LUS based" or "Both"; saved only then (server refuses outside 1–18).
- **9. ET intubation for resuscitation vs Form B 29 (intubation)**: both answered and different -> asked once at Save.
- **9 (a) Remained intubated vs 11 (g) surfactant method**: remained intubated with LISA or InSurE, or "Remained
  intubated" as the method without 9 (a) = Yes -> asked once at Save.
- **15 follows 9 (a)**: remained intubated = Yes sets 15 (intubation after resuscitation) to Yes and locks it; when
  that stops being true, 15 is asked again.
- LISA device names shown in full; stored codes unchanged.

## Form E — NICU admission (`nicu_admission`)

- **Age at admission** = admission time − (DOB + time of birth), in minutes
  (`calcAgeAtAdmission`); stored as `age_at_admission_minutes`.
- **Server: admission cannot be before birth** (`main._validate_admission_after_birth`, 422).
- **Respiratory mode greys out / clears fields** that don't apply
  (`computeModeClearFields`): Room air clears everything; CPAP clears
  PIP/PEEP/MAP/HFOV; SIB clears all but FiO₂; NIPPV/IMV/SIMV clear CPAP;
  HFOV clears CPAP/PIP/PEEP and shows Amplitude (2–80) / Frequency (5–20 Hz).
  Applies to both "During transport" and "In NICU".
- Mode of transport (one selector) is stored in the legacy
  `transport_incubator` + `transport_mode` columns (`deriveTransportModeFields`).
- **Day 1 Date** (`PUT /nicu-admission/{id}/day1-date`): should equal DOB.
  Nurses may set only today, or yesterday before 08:00; **locked once any
  Helper 2/4/5 day log exists** (`_day1_date_is_locked`) except for superadmin.
  **Form I's 36/40/44-week section needs it** — if blank, Form I shows
  "no data" for every checkpoint (chapter 04).
- `finalized` is set by the explicit Save; `is_complete` from `collectFormEErrors()`.

### Form E save rule (audit 2026-12-07)
Admission date/time in the future (5 min grace, IST) is refused (422) on the server too, only when it changes.

### Form E changes 2026-12-09 (PI)
- **Temperatures** (delivery room, skin, axillary on admission): the on-screen caution outside 35–38 °C stays, but a
  saved value **no longer raises a data query** (`range_rules` `query=False`); still refused outside 25–42 °C.
- **Area of admission** auto-filled from Form D shows just that area, not every option.
- Form order follows the CRF: Form E -> Helper 1 Daily Monitoring Sheet -> Helper 2 (Next / Back buttons).
