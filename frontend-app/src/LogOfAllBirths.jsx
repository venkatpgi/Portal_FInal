import PortalDateInput from "./components/PortalDateInput";
// src/LogOfAllBirths.jsx — digitized "Log of All Births" (paper CRF v1.5,
// 2025-12-15): completed for EVERY birth at the study hospital, not just
// enrolled ones, so a GA-eligible (25w0d-31w6d) delivery with no matching
// Form A screening can be caught. The match against existing screenings is
// computed automatically by the backend (birth_log_matching.py) on every
// save, replacing the paper form's own hand-ticked "Screening form filled
// (Y/N), If Y, screening ID" column.

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import api from "./api/axios";
import { useAuth } from "./context/AuthContext";
import { isGlobalUser } from "./utils/roles";
import { SITE_ORDER, siteDisplayName } from "./utils/siteNames";
import { formatDateToDDMMYYYY } from "./utils/datetime";
import { findDuplicateCr, maternalUidLiveError, maternalUidPlaceholder, maternalUidSaveError, normalizeCr, sanitizeMaternalUid } from "./utils/maternalUid";
import {
  applyMaternalTemplateToForm,
  findBirthLogMaternalTemplate,
  maternalFieldsFromBirthForm,
} from "./utils/birthLogSibling";
import {
  ClipboardList, Plus, AlertTriangle, CheckCircle2, HelpCircle, Circle, RefreshCw, Search, X,
} from "lucide-react";
import { collapseSearchSpaces, filterLogEntries } from "./utils/gaCheckSearch";
import useEntryFocus from "./hooks/useEntryFocus";
import { takeGaBirthSeed } from "./utils/gaBirthSeed";
import { expectedFromLog, fmtGa, gaMismatch } from "./utils/gaBirthCheck";
import { stripDigits, toPersonNameCase } from "./utils/personName";
import "./LogOfAllBirths.css";

const MODES_OF_DELIVERY = ["Emergency LSCS", "Elective LSCS", "NVD", "Instrumental", "Other"];

// Twin / triplet / quadruplet disambiguation (PI 2026-10-01): a multiple
// birth genuinely shares the mother's CR number and date of birth with its
// sibling(s) -- declaring it up front (not reacting to a duplicate warning
// afterwards) lets the duplicate check itself tell the siblings apart, and
// shows which baby is which directly in the table.
const BIRTH_TYPES = [
  { count: 1, label: "Singleton" },
  { count: 2, label: "Twins" },
  { count: 3, label: "Triplets" },
  { count: 4, label: "Quadruplets" },
];
const ORDINALS = ["1st", "2nd", "3rd", "4th"];
const BIRTH_TYPE_WORD = { 2: "Twin", 3: "Triplet", 4: "Quadruplet" };

/** Table-column label. Distinguishes "Singleton" (explicitly count=1) from a
 *  row saved before this field existed, which is left unclassified rather
 *  than silently assumed to be a singleton. */
function multipleBirthLabel(count, order) {
  if (count == null || order == null) return "— not classified —";
  if (count <= 1) return "Singleton";
  const word = BIRTH_TYPE_WORD[count] || "Multiple";
  return `${word} — ${ORDINALS[order - 1] || order} of ${count}`;
}

// Broad sanity bound (20w0d-46w6d), not the trial's 25w0d-31w6d inclusion
// window -- this log captures every birth regardless of eligibility. PI-set
// 2026-10-05 after a "3w 5d" entry (almost certainly a missing digit) saved
// cleanly with no validation at all. Mirrors the backend's own check
// (main.require_plausible_gestation) so the nurse sees the problem before
// the save round-trip, not just after.
function gestationOutOfRange(weeksStr, daysStr) {
  if (weeksStr === "" || weeksStr == null) return false;
  const w = Number(weeksStr);
  const d = daysStr === "" || daysStr == null ? 0 : Number(daysStr);
  if (Number.isNaN(w) || Number.isNaN(d)) return false;
  const totalDays = w * 7 + d;
  return totalDays < 20 * 7 || totalDays > 46 * 7 + 6;
}

// Same vocabulary as ScreeningForm.jsx's own NOT_APPROACHED_REASONS, plus
// "No time to approach to screen" -- the PI's own reported scenario (a
// birth too fast to even check gestational age on). This is the only
// place that reason can ever be captured for a birth with no Form A at
// all. Named "...to screen" (not "...for consent") to distinguish it in
// the CONSORT flow from Screening.insufficient_time, which is the SAME
// real-world event class at a later stage -- GA already confirmed
// in-window on Form A, but consent itself couldn't be obtained in time
// (see routers/dashboard.py's box4b "No time to approach for consent").
const NOT_APPROACHED_REASONS = ["No time to approach to screen", "Nurse on leave", "Parent not available", "Missed screening", "Other"];

const BLANK_ENTRY = {
  mother_uid: "",
  mother_name: "",
  husband_name: "",
  date_of_birth: "",
  time_of_birth: "",
  gestation_weeks: "",
  gestation_days: "",
  mode_of_delivery: "",
  birth_outcome: "Live birth",   // PI 2026-12-01
  birth_weight_grams: "",
  resuscitation_required: "",
  ppv_required: "",
  multiple_birth_count: 1,
  birth_order: 1,
  reason_not_approached_list: [],
  reason_not_approached_other: "",
};

function yn(v) {
  if (v === "Yes") return true;
  if (v === "No") return false;
  return null;
}
function ynLabel(v) {
  if (v === true) return "Yes";
  if (v === false) return "No";
  return "";
}

// Two independent facts (2026-09-24 PI-directed redesign), each its own
// badge, shown together whenever both apply -- see
// birth_log_matching.py's module docstring. `match_status` is purely
// about Form A; `ga_log_missing` is purely about the Gestation Log and is
// shown regardless of match_status (the PI explicitly wants an orphan
// Form A -- matched, but the Gestation Log was bypassed -- flagged too).
// A birth that needs attention. A stillbirth, or an eligible birth outside the
// site's enrolment hours (backend site_hours.py), is not a missed Form A
// (PI 2026-12-01).
function isBirthAlert(e) {
  if (e.pre_trial) return false;
  const noFormA = e.match_status === "in_range_no_match"
    && e.birth_outcome !== "Stillbirth" && !e.outside_enrolment_hours;
  return noFormA || (e.match_status === "possible_match" && !e.match_checked) || !!e.ga_log_missing;
}

function MatchBadges({ status, screeningId, gaLogMissing, preTrial, checked }) {
  // Born before the trial start (PI 2026-10-14): pre-trial Form A records
  // were deleted, so no Form A / GA-log alerts for these births.
  if (preTrial && status !== "matched") {
    return (
      <div className="lob-badge-stack">
        <span className="lob-badge lob-badge--neutral" title="Born before the trial started on 14 Oct 2026; not part of the trial flow.">
          <Circle size={13} /> Before trial start
        </span>
      </div>
    );
  }
  const badges = [];
  if (status === "matched") {
    badges.push(
      <span key="matched" className="lob-badge lob-badge--matched">
        <CheckCircle2 size={13} /> Matched{screeningId ? ` — ${screeningId}` : ""}
      </span>
    );
  } else if (status === "possible_match" && checked) {
    // The site answered the data query "different woman" (PI 2026-11-26):
    // no longer an alert; the birth counts as having no Form A.
    badges.push(
      <span key="checked" className="lob-badge lob-badge--neutral"
        title="Checked on Data Queries: a different woman with a similar name; the CR numbers are right.">
        <CheckCircle2 size={13} /> Checked: different woman{screeningId ? ` (not ${screeningId})` : ""}
        {checked === "awaiting_signoff" ? ", awaiting sign-off" : ""}
      </span>
    );
  } else if (status === "possible_match") {
    // Same name, CR does not match, GA consistent (PI 2026-10-14): may be
    // her with a mistyped CR, or a different woman -- staff must check and
    // correct the CR on whichever record is wrong.
    badges.push(
      <span key="possible" className="lob-badge lob-badge--alert"
        title="Same name and a consistent GA, but the CR number differs. Check both records and correct the CR.">
        <HelpCircle size={13} /> Possible match{screeningId ? ` — ${screeningId}` : ""} (check CR)
      </span>
    );
  } else if (status === "in_range_no_match") {
    badges.push(
      <span key="no-form-a" className="lob-badge lob-badge--alert">
        <AlertTriangle size={13} /> Not filled Form A
      </span>
    );
  } else if (status === "ga_unknown") {
    badges.push(
      <span key="unknown" className="lob-badge lob-badge--unknown">
        <HelpCircle size={13} /> GA unknown
      </span>
    );
  } else {
    badges.push(
      <span key="out-of-range" className="lob-badge lob-badge--neutral">
        <Circle size={13} /> Out of range
      </span>
    );
  }
  if (gaLogMissing) {
    badges.push(
      <span key="no-ga-log" className="lob-badge lob-badge--danger">
        <AlertTriangle size={13} /> Never Checked GA log
      </span>
    );
  }
  return <div className="lob-badge-stack">{badges}</div>;
}

export default function LogOfAllBirths() {
  const { user } = useAuth();
  const isSiteLocked = !isGlobalUser(user) && !!user?.site;
  const [logSite, setLogSite] = useState(user?.site || "");
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState(BLANK_ENTRY);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [editingId, setEditingId] = useState(null);
  // 2026-09-24: the 5 reason checkboxes are hidden by default and only
  // appear when the user clicks "Add reason" on a row (or when editing
  // an entry that already has a reason saved) -- per the PI's explicit
  // "only show when clicked" decision, not always-visible in the form.
  const [showReasonSection, setShowReasonSection] = useState(false);
  // "Add birth details" from a Gestation Log row (PI 2026-12-10): the row's
  // id, sent as ga_check_id so the birth is linked back to it.
  const [fromGa, setFromGa] = useState(null);
  // Gestation at birth vs the Gestation Log (utils/gaBirthCheck.js, PI 2026-12-10)
  const [gaEntries, setGaEntries] = useState([]);
  const [editLinkedGa, setEditLinkedGa] = useState(null);
  const [serverGaMsg, setServerGaMsg] = useState("");
  // Gestation filled in from the date of birth (PI 2026-12-11): the gestation
  // log check plus the days to the birth, until the user types a gestation.
  const [gaAuto, setGaAuto] = useState(true);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const wanted = new URLSearchParams(location.search).get("from_ga");
    if (!wanted) return;
    const seed = takeGaBirthSeed();
    if (!seed || String(seed.ga_check_id) !== wanted) return;
    const site = isGlobalUser(user) ? (seed.site_name || "") : (user?.site || seed.site_name || "");
    setLogSite(site);
    setEditingId(null);
    setForm({
      ...BLANK_ENTRY,
      mother_uid: sanitizeMaternalUid(site, seed.mother_uid || ""),
      mother_name: toPersonNameCase(seed.mother_name || ""),
      gestation_weeks: seed.gestation_weeks ?? "",
      gestation_days: seed.gestation_days ?? "",
      multiple_birth_count: seed.multiple_birth_count || 1,
      birth_order: seed.birth_order || 1,
    });
    setFromGa(seed.ga_check_id);
    setGaAuto(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  const load = useCallback(() => {
    setLoading(true);
    setLoadError("");
    // the Gestation Log, read only, for the gestation-at-birth check
    api.get("/ga-check/").then((res) => setGaEntries(res.data || [])).catch(() => setGaEntries([]));
    api.get("/birth-log/")
      .then((res) => setEntries(res.data || []))
      .catch((err) => {
        setLoadError(
          err.response?.status === 403
            ? "You don't have access to this log."
            : "Could not load the birth log."
        );
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  // Search by name, CR number or entry # (same rules as the Gestation Log).
  const [searchText, setSearchText] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setAppliedQuery(searchText), 300);
    return () => clearTimeout(t);
  }, [searchText]);
  // Global PI / Project Scientist see every site: a site dropdown narrows
  // the list (PI 2026-11-26). Remembered per browser; site staff only ever
  // get their own site from the API, so they never see the dropdown.
  const isGlobal = isGlobalUser(user);
  const [viewSite, setViewSiteState] = useState(() => {
    try { return (isGlobalUser(user) && window.localStorage.getItem("lob-view-site")) || ""; } catch { return ""; }
  });
  const setViewSite = useCallback((v) => {
    setViewSiteState(v);
    try { window.localStorage.setItem("lob-view-site", v); } catch { /* private window */ }
  }, []);
  const siteCounts = useMemo(() => {
    const m = new Map();
    entries.forEach((e) => m.set(e.site_name, (m.get(e.site_name) || 0) + 1));
    return m;
  }, [entries]);
  const siteEntries = useMemo(
    () => (isGlobal && viewSite ? entries.filter((e) => e.site_name === viewSite) : entries),
    [entries, isGlobal, viewSite]
  );
  const showSiteCol = isGlobal && !viewSite;
  const visibleEntries = useMemo(() => filterLogEntries(siteEntries, appliedQuery), [siteEntries, appliedQuery]);
  const searching = collapseSearchSpaces(appliedQuery).length > 0;

  // /log-of-all-births?entry=64 (from a data query): show and highlight it.
  const revealAll = useCallback(() => {
    setSearchText("");
    setAppliedQuery("");
    setViewSiteState("");
  }, []);
  const { focusedId, missingId } = useEntryFocus({
    entries, loading, reveal: revealAll, rowIdPrefix: "lob-entry",
  });

  useEffect(() => {
    if (isSiteLocked && user?.site) setLogSite(user.site);
  }, [isSiteLocked, user?.site]);

  const alertCount = useMemo(
    () => siteEntries.filter(isBirthAlert).length,
    [siteEntries]
  );
  const crPendingCount = useMemo(() => siteEntries.filter((e) => e.cr_pending).length, [siteEntries]);

  // How many entries at this site share the same CR number + date of birth --
  // a genuine multiple birth (PI 2026-10-01). Used only to flag the rows
  // that actually need a Birth order classification; an ordinary
  // non-duplicated singleton is left to show a plain "—", not a warning.
  const siblingGroupCounts = useMemo(() => {
    const counts = new Map();
    entries.forEach((e) => {
      const cr = normalizeCr(e.mother_uid);
      if (!cr || !e.date_of_birth) return;
      const key = `${e.site_name}|${cr}|${e.date_of_birth}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return counts;
  }, [entries]);

  // PI 2026-09-28: the same CR number + same date of birth already logged at
  // this site is flagged on the form; saving it needs explicit confirmation
  // (twin / multiple birth).
  const [allowDuplicateCr, setAllowDuplicateCr] = useState(false);
  const duplicateCr = useMemo(
    () => findDuplicateCr(entries, {
      site: logSite, uid: form.mother_uid, excludeId: editingId,
      dateOfBirth: form.date_of_birth, matchDob: true, birthOrder: form.birth_order,
    }),
    [entries, logSite, form.mother_uid, form.date_of_birth, form.birth_order, editingId]
  );

  const gaCheck = useMemo(
    () => gaMismatch(gaEntries, {
      site: logSite, motherUid: form.mother_uid, dateOfBirth: form.date_of_birth,
      weeks: form.gestation_weeks, days: form.gestation_days,
      gaCheckId: editingId ? editLinkedGa : fromGa,
    }),
    [gaEntries, logSite, form.mother_uid, form.date_of_birth, form.gestation_weeks, form.gestation_days,
      editingId, editLinkedGa, fromGa]
  );
  // Expected gestation at birth from the gestation log (linked row, else her
  // latest same-CR check), filled in while gaAuto -- new entries only.
  const gaExpected = useMemo(
    () => (editingId ? null : expectedFromLog(gaEntries, {
      site: logSite, motherUid: form.mother_uid, dateOfBirth: form.date_of_birth, gaCheckId: fromGa,
    })),
    [gaEntries, logSite, form.mother_uid, form.date_of_birth, fromGa, editingId]
  );
  useEffect(() => {
    if (!gaAuto || !gaExpected) return;
    const w = String(Math.floor(gaExpected.expectedDays / 7));
    const d = String(gaExpected.expectedDays % 7);
    setForm((p) => (String(p.gestation_weeks) === w && String(p.gestation_days) === d
      ? p : { ...p, gestation_weeks: w, gestation_days: d }));
  }, [gaAuto, gaExpected]);
  const setGestation = (key, value) => {
    setGaAuto(false);
    setField(key, value);
  };
  const gaCheckMsg = gaCheck?.message || "";
  useEffect(() => { setServerGaMsg(""); }, [gaCheckMsg]);
  const gaWarning = gaCheckMsg || serverGaMsg;

  const siblingTemplate = useCallback(
    (order, count, partialForm = form) =>
      findBirthLogMaternalTemplate(entries, {
        site: logSite,
        motherUid: partialForm.mother_uid,
        dateOfBirth: partialForm.date_of_birth,
        multipleBirthCount: count,
        birthOrder: order,
        excludeId: editingId,
        fallbackEntry: duplicateCr,
      }),
    [entries, logSite, form, editingId, duplicateCr],
  );

  const withSiblingMaternal = useCallback(
    (partialForm, order, count) => {
      if (order <= 1 || count <= 1) return partialForm;
      const tmpl = siblingTemplate(order, count, partialForm);
      return tmpl ? applyMaternalTemplateToForm(partialForm, tmpl) : partialForm;
    },
    [siblingTemplate],
  );

  const setField = (key, value) => setForm((p) => {
    let next = { ...p, [key]: value };
    if (key === "birth_order") {
      const order = Number(value);
      next = withSiblingMaternal({ ...next, birth_order: order }, order, next.multiple_birth_count);
    } else if ((key === "mother_uid" || key === "date_of_birth") && next.birth_order > 1) {
      next = withSiblingMaternal(next, next.birth_order, next.multiple_birth_count);
    }
    return next;
  });

  /** Birth type changing to a smaller count can leave a stale, now-invalid
   *  order (e.g. "3rd" after switching Triplets -> Twins) -- clamp back to
   *  1st rather than silently keep an out-of-range value. */
  const setBirthType = (count) => setForm((p) => {
    const order = p.birth_order > count ? 1 : p.birth_order;
    let next = { ...p, multiple_birth_count: count, birth_order: order };
    return withSiblingMaternal(next, order, count);
  });

  const resetForm = () => {
    setFromGa(null);
    setEditLinkedGa(null);
    setServerGaMsg("");
    setGaAuto(true);
    setForm(BLANK_ENTRY);
    setEditingId(null);
    setAllowDuplicateCr(false);
    setSaveError("");
    setShowReasonSection(false);
    if (!isSiteLocked) setLogSite("");
  };

  const startEdit = (entry) => {
    setFromGa(null);
    setEditLinkedGa(entry.ga_check_id ?? null);
    setServerGaMsg("");
    setGaAuto(false);
    setEditingId(entry.id);
    setAllowDuplicateCr(false);
    setLogSite(entry.site_name || (isSiteLocked ? user?.site : "") || "");
    const reasonList = entry.reason_not_approached
      ? entry.reason_not_approached.split(",").map((s) => s.trim()).filter(Boolean) : [];
    setForm({
      mother_uid: entry.mother_uid || "",
      mother_name: toPersonNameCase(entry.mother_name || ""),
      husband_name: toPersonNameCase(entry.husband_name || ""),
      date_of_birth: entry.date_of_birth || "",
      time_of_birth: entry.time_of_birth || "",
      gestation_weeks: entry.gestation_weeks ?? "",
      gestation_days: entry.gestation_days ?? "",
      mode_of_delivery: entry.mode_of_delivery || "",
      birth_outcome: entry.birth_outcome || "Live birth",
      birth_weight_grams: entry.birth_weight_grams ?? "",
      resuscitation_required: ynLabel(entry.resuscitation_required),
      ppv_required: ynLabel(entry.ppv_required),
      // Legacy rows with nothing recorded default to Singleton in the form
      // (something must be selected to save); the table itself shows these
      // as "not classified" rather than assuming Singleton silently.
      multiple_birth_count: entry.multiple_birth_count ?? 1,
      birth_order: entry.birth_order ?? 1,
      reason_not_approached_list: reasonList,
      reason_not_approached_other: reasonList.includes("Other") ? (entry.reason_not_approached_other || "") : "",
    });
    setShowReasonSection(reasonList.length > 0);
    setSaveError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // "Add reason" action button (per-row) -- opens the entry for editing
  // AND forces the reason section open, so a user going straight for the
  // reason doesn't have to separately notice/click a second toggle.
  const startAddReason = (entry) => {
    startEdit(entry);
    setShowReasonSection(true);
  };

  const toggleReason = (opt) => setForm((p) => {
    const list = p.reason_not_approached_list.includes(opt)
      ? p.reason_not_approached_list.filter((x) => x !== opt)
      : [...p.reason_not_approached_list, opt];
    return { ...p, reason_not_approached_list: list };
  });

  const handleSave = async (e) => {
    e.preventDefault();
    if (!logSite) {
      setSaveError("Select a site.");
      return;
    }
    const uidError = maternalUidSaveError(logSite, form.mother_uid);
    if (uidError) {
      setSaveError(uidError);
      return;
    }
    if (!form.mother_uid && !form.mother_name) {
      setSaveError("Enter at least the Mother's UHID/CR Number or Name.");
      return;
    }
    if (!form.date_of_birth) {
      setSaveError("Date of birth is required.");
      return;
    }
    if (gestationOutOfRange(form.gestation_weeks, form.gestation_days)) {
      setSaveError("Gestation must be between 20w0d and 46w6d.");
      return;
    }
    // Gestation lower than at the Gestation Log check: warned above, never
    // blocks the save; a data query follows (PI 2026-12-10).
    if (duplicateCr && !allowDuplicateCr) {
      setSaveError("This CR number is already logged for this date of birth — edit that entry, set the Birth order above for a twin/triplet/quadruplet, or tick 'This is a genuinely separate record'.");
      return;
    }
    setSaving(true);
    setSaveError("");
    const payload = {
      site_name: logSite,
      mother_uid: form.mother_uid || null,
      allow_duplicate_cr: !!(duplicateCr && allowDuplicateCr),
      mother_name: form.mother_name ? toPersonNameCase(form.mother_name.trim()) : null,
      husband_name: form.husband_name ? toPersonNameCase(form.husband_name.trim()) : null,
      date_of_birth: form.date_of_birth,
      time_of_birth: form.time_of_birth || null,
      gestation_weeks: form.gestation_weeks === "" ? null : Number(form.gestation_weeks),
      gestation_days: form.gestation_days === "" ? null : Number(form.gestation_days),
      mode_of_delivery: form.mode_of_delivery || null,
      birth_outcome: form.birth_outcome || "Live birth",
      birth_weight_grams: form.birth_weight_grams === "" ? null : Number(form.birth_weight_grams),
      resuscitation_required: yn(form.resuscitation_required),
      ppv_required: yn(form.ppv_required),
      multiple_birth_count: form.multiple_birth_count,
      birth_order: form.birth_order,
      reason_not_approached: form.reason_not_approached_list.length > 0
        ? form.reason_not_approached_list.join(", ") : null,
      reason_not_approached_other: form.reason_not_approached_list.includes("Other")
        ? (form.reason_not_approached_other || null) : null,
      ...(fromGa && !editingId ? { ga_check_id: fromGa } : {}),
    };
    const wasEdit = !!editingId;
    const linkedGa = editingId ? null : fromGa;
    const savedCount = form.multiple_birth_count;
    const savedOrder = form.birth_order;
    const maternalSnap = maternalFieldsFromBirthForm(form);
    const siteKept = logSite;
    try {
      if (editingId) {
        await api.put(`/birth-log/${editingId}`, payload);
      } else {
        await api.post("/birth-log/", payload);
      }
      if (!wasEdit && savedCount > savedOrder) {
        setEditingId(null);
        setAllowDuplicateCr(false);
        setSaveError("");
        setShowReasonSection(false);
        setForm({
          ...BLANK_ENTRY,
          ...maternalSnap,
          multiple_birth_count: savedCount,
          birth_order: savedOrder + 1,
        });
        if (!isSiteLocked) setLogSite(siteKept);
      } else if (linkedGa) {
        // Back to the Gestation Log row, which now shows "Birth logged".
        resetForm();
        navigate(`/ga-check?entry=${linkedGa}`);
        return;
      } else {
        resetForm();
      }
      load();
    } catch (err) {
      const detail = err.response?.data?.detail;
      if (typeof detail === "string" && detail.startsWith("Gestation at birth")) {
        setServerGaMsg(detail.split(" Correct the gestation")[0]);
      }
      setSaveError(detail || "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="lob-page">
      <div className="lob-header">
        <div className="lob-breadcrumb">
          <ClipboardList size={14} /> Log of All Births
        </div>
        <h1 className="lob-title">Log of All Births</h1>
        <p className="lob-subtitle">
          Completed for every birth at this hospital, not just trial-enrolled ones —
          catches a GA-eligible (25w0d–31w6d) delivery with no matching Form A on file.
        </p>
      </div>

      {crPendingCount > 0 && (
        <div className="lob-alert-banner">
          <AlertTriangle size={16} />
          <span>
            <strong>{crPendingCount}</strong> entr{crPendingCount === 1 ? "y is" : "ies are"} pending a CR number —
            use Edit to add it.
          </span>
        </div>
      )}

      {alertCount > 0 && (
        <div className="lob-alert-banner">
          <AlertTriangle size={16} />
          <span>
            <strong>{alertCount}</strong> entr{alertCount === 1 ? "y needs" : "ies need"} review —
            "Not filled Form A" and/or "Never Checked GA log" below.
          </span>
        </div>
      )}

      <form className="lob-card" onSubmit={handleSave}>
        <div className="lob-card-head">
          <h2>{editingId ? "Edit entry" : fromGa ? "Add birth details" : "Add a birth"}</h2>
          {editingId && (
            <button type="button" className="lob-link-btn" onClick={resetForm}>Cancel edit</button>
          )}
          {!editingId && fromGa && (
            <button
              type="button"
              className="lob-link-btn"
              onClick={() => { const id = fromGa; resetForm(); navigate(`/ga-check?entry=${id}`); }}
            >
              Cancel
            </button>
          )}
        </div>
        {!editingId && fromGa && (
          <p className="lob-from-ga">
            From gestation log entry #{fromGa}. Check the prefilled details, then add the date and time
            of birth: the gestation is worked out from the date of birth. Add the other birth details.
          </p>
        )}
        <div className="lob-form-grid">
          <label className="lob-field">
            <span>Site</span>
            {isSiteLocked ? (
              <input value={logSite} disabled readOnly />
            ) : (
              <select
                value={logSite}
                onChange={(e) => {
                  const site = e.target.value;
                  setLogSite(site);
                  setField("mother_uid", sanitizeMaternalUid(site, form.mother_uid));
                }}
              >
                <option value="">–– Select ––</option>
                {SITE_ORDER.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            )}
          </label>
          <label className="lob-field">
            <span>Birth type</span>
            <select
              value={form.multiple_birth_count}
              onChange={(e) => setBirthType(Number(e.target.value))}
            >
              {BIRTH_TYPES.map((t) => <option key={t.count} value={t.count}>{t.label}</option>)}
            </select>
          </label>
          {form.multiple_birth_count > 1 && (
            <label className="lob-field">
              <span>This baby is the…</span>
              <select value={form.birth_order} onChange={(e) => setField("birth_order", Number(e.target.value))}>
                {Array.from({ length: form.multiple_birth_count }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>{ORDINALS[n - 1] || n} born</option>
                ))}
              </select>
            </label>
          )}
          {form.multiple_birth_count > 1 && form.birth_order > 1 && (
            <p className="lob-field-hint">
              Maternal details are copied from the first sibling logged with the same UHID and date of birth — enter this baby&apos;s weight and outcomes below.
            </p>
          )}
          <label className="lob-field">
            <span>Mother's UHID / CR Number</span>
            <input
              value={form.mother_uid}
              placeholder={maternalUidPlaceholder(logSite)}
              onChange={(e) => { setAllowDuplicateCr(false); setField("mother_uid", sanitizeMaternalUid(logSite, e.target.value)); }}
            />
            {maternalUidLiveError(logSite, form.mother_uid) && (
              <div className="lob-field-error">{maternalUidLiveError(logSite, form.mother_uid)}</div>
            )}
            {!form.mother_uid && (
              <div className="lob-field-hint">Optional — can be added later (entry shows as "CR pending").</div>
            )}
            {duplicateCr && (
              <div className="lob-field-error lob-dup">
                Already logged for this date of birth
                {duplicateCr.mother_name ? ` (${toPersonNameCase(duplicateCr.mother_name)})` : ""}.{" "}
                <button type="button" className="lob-link-btn" onClick={() => startEdit(duplicateCr)}>Edit that entry</button>
                {form.multiple_birth_count === 1 && (
                  <div className="lob-dup-hint">
                    If this is a twin, triplet or quadruplet, set "Birth type" above instead of using the tick below.
                  </div>
                )}
                <span className="lob-dup-allow">
                  <input type="checkbox" checked={allowDuplicateCr} onChange={(ev) => setAllowDuplicateCr(ev.target.checked)} />
                  {" "}This is a genuinely separate record
                </span>
              </div>
            )}
          </label>
          <label className="lob-field">
            <span>Mother's Name</span>
            <input value={form.mother_name} onChange={(e) => setField("mother_name", toPersonNameCase(stripDigits(e.target.value)))} />
          </label>
          <label className="lob-field">
            <span>Husband's Name</span>
            <input value={form.husband_name} onChange={(e) => setField("husband_name", toPersonNameCase(stripDigits(e.target.value)))} />
          </label>
          <label className="lob-field">
            <span>Date of Birth *</span>
            <PortalDateInput value={form.date_of_birth} onChange={(e) => setField("date_of_birth", e.target.value)} required />
          </label>
          <label className="lob-field">
            <span>Time of Birth</span>
            <input type="time" value={form.time_of_birth} onChange={(e) => setField("time_of_birth", e.target.value)} />
          </label>
          <label className="lob-field lob-field--ga">
            <span>Gestation (completed)</span>
            <div className="lob-ga-row">
              <input type="number" min="20" max="46" placeholder="wks" value={form.gestation_weeks} onChange={(e) => setGestation("gestation_weeks", e.target.value)} />
              <input type="number" min="0" max="6" placeholder="days" value={form.gestation_days} onChange={(e) => setGestation("gestation_days", e.target.value)} />
            </div>
            {gaAuto && gaExpected && (
              <span className="lob-ga-auto">
                Worked out: {fmtGa(gaExpected.checkGaDays)} at gestation log entry #{gaExpected.entry} on{" "}
                {formatDateToDDMMYYYY(gaExpected.checkDate)} + {gaExpected.gap} day{gaExpected.gap === 1 ? "" : "s"}.
                You can change it.
              </span>
            )}
          </label>
          <label className="lob-field">
            <span>Birth outcome</span>
            <select value={form.birth_outcome} onChange={(e) => setField("birth_outcome", e.target.value)}>
              <option value="Live birth">Live birth</option>
              <option value="Stillbirth">Stillbirth</option>
            </select>
          </label>
          <label className="lob-field">
            <span>Mode of Delivery</span>
            <select value={form.mode_of_delivery} onChange={(e) => setField("mode_of_delivery", e.target.value)}>
              <option value="">–– Select ––</option>
              {MODES_OF_DELIVERY.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="lob-field">
            <span>Birth Weight (g)</span>
            <input type="number" min="200" max="6000" value={form.birth_weight_grams} onChange={(e) => setField("birth_weight_grams", e.target.value)} />
          </label>
          <label className="lob-field">
            <span>Resuscitation required?</span>
            <select value={form.resuscitation_required} onChange={(e) => setField("resuscitation_required", e.target.value)}>
              <option value="">–– Select ––</option>
              <option value="Yes">Yes</option>
              <option value="No">No</option>
            </select>
          </label>
          <label className="lob-field">
            <span>PPV required?</span>
            <select value={form.ppv_required} onChange={(e) => setField("ppv_required", e.target.value)}>
              <option value="">–– Select ––</option>
              <option value="Yes">Yes</option>
              <option value="No">No</option>
            </select>
          </label>
        </div>
        {gaWarning && (
          <div className="lob-ga-mismatch" role="alert">
            <AlertTriangle size={16} />
            <div>
              <div>{gaWarning}</div>
              <div className="lob-ga-mismatch-actions">
                {gaCheck && (
                  <button
                    type="button"
                    className="lob-link-btn"
                    onClick={() => { setGaAuto(true); setForm((p) => ({
                      ...p,
                      gestation_weeks: String(Math.floor(gaCheck.expectedDays / 7)),
                      gestation_days: String(gaCheck.expectedDays % 7),
                    })); }}
                  >
                    Use {fmtGa(gaCheck.expectedDays)}
                  </button>
                )}
              </div>
              <div className="lob-ga-mismatch-hint">
                Check both records. If the gestation log entry is the one that is wrong, correct it there.
                You can still save; a data query is raised while the birth stays lower than the check.
              </div>
            </div>
          </div>
        )}

        {!showReasonSection && (
          <button type="button" className="lob-link-btn lob-add-reason-toggle" onClick={() => setShowReasonSection(true)}>
            + Add reason
          </button>
        )}

        {showReasonSection && (
          <div className="lob-reason-section">
            <div className="lob-reason-head">
              <span className="lob-reason-label">Reason not approached</span>
              <button type="button" className="lob-link-btn" onClick={() => setShowReasonSection(false)}>Hide</button>
            </div>
            <div className="lob-reason-group">
              {NOT_APPROACHED_REASONS.map((opt) => (
                <label key={opt} className={`lob-reason-item${form.reason_not_approached_list.includes(opt) ? " checked" : ""}`}>
                  <input type="checkbox" checked={form.reason_not_approached_list.includes(opt)} onChange={() => toggleReason(opt)} />
                  <span>{opt}</span>
                </label>
              ))}
            </div>
            {form.reason_not_approached_list.includes("Other") && (
              <input className="lob-reason-other-input" placeholder="Please specify…"
                value={form.reason_not_approached_other}
                onChange={(e) => setField("reason_not_approached_other", e.target.value)} />
            )}
          </div>
        )}

        {saveError && <div className="lob-form-error">{saveError}</div>}
        <div className="lob-form-actions">
          <button type="submit" className="lob-btn lob-btn--primary" disabled={saving}>
            <Plus size={14} /> {saving ? "Saving…" : editingId ? "Save changes" : "Add entry"}
          </button>
        </div>
      </form>

      <div className="lob-card">
        <div className="lob-card-head">
          <h2>
            Entries {user?.site_name ? `— ${user.site_name}` : isGlobal ? `— ${viewSite ? siteDisplayName(viewSite) : "all sites"}` : ""}
            <span className="lob-count"> ({siteEntries.length})</span>
          </h2>
          <button type="button" className="lob-icon-btn" onClick={load} disabled={loading} title="Refresh">
            <RefreshCw size={14} className={loading ? "lob-spin" : ""} />
          </button>
        </div>
        {loadError && <div className="lob-form-error">{loadError}</div>}
        {missingId != null && (
          <div className="lob-form-error">Entry #{missingId} is not in this log (it may have been deleted).</div>
        )}
        {isGlobal && (
          <label className="lob-site-filter">
            <span>Site</span>
            <select value={viewSite} onChange={(e) => setViewSite(e.target.value)} aria-label="Show births from site">
              <option value="">All sites ({entries.length})</option>
              {SITE_ORDER.map((s) => (
                <option key={s} value={s}>{siteDisplayName(s)} ({siteCounts.get(s) || 0})</option>
              ))}
            </select>
          </label>
        )}
        <div className="lob-search">
          <Search size={16} className="lob-search-icon" aria-hidden="true" />
          <input
            type="text"
            value={searchText}
            placeholder="Search by name, CR number or entry #"
            aria-label="Search by name, CR number or entry number"
            onChange={(e) => setSearchText(e.target.value)}
          />
          {searchText && (
            <button type="button" className="lob-search-clear" onClick={() => setSearchText("")} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </div>
        {searching && (
          <p className="lob-search-count">
            {visibleEntries.length === 1 ? "1 result" : `${visibleEntries.length} results`}
          </p>
        )}
        <div className="lob-table-wrap">
          <table className="lob-table">
            <thead>
              <tr>
                <th>#</th>
                {showSiteCol && <th>Site</th>}
                <th>Date / Time</th>
                <th>Birth order</th>
                <th>Mother's UID</th>
                <th>Mother's Name</th>
                <th>GA</th>
                <th>Mode</th>
                <th>Wt (g)</th>
                <th>Resus.</th>
                <th>PPV</th>
                <th>Screening match</th>
                <th>Reason not approached</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {visibleEntries.map((e) => {
                const isAlert = isBirthAlert(e);
                // "Add reason" only makes sense when Form A is genuinely
                // missing -- an orphan Form A (matched, but
                // ga_log_missing=TRUE) has nothing to explain via "reason
                // not approached", since she WAS screened.
                const canAddReason = !e.pre_trial && e.match_status === "in_range_no_match"
                  && e.birth_outcome !== "Stillbirth";
                return (
                  <tr
                    key={e.id}
                    id={`lob-entry-${e.id}`}
                    className={[isAlert ? "lob-row--alert" : "", focusedId === e.id ? "lob-row--focus" : ""].join(" ").trim()}
                  >
                    <td className="lob-entry-no">#{e.id}</td>
                    {showSiteCol && <td className="lob-site-cell">{e.site_name || "—"}</td>}
                    <td>
                      {e.date_of_birth ? formatDateToDDMMYYYY(e.date_of_birth) : "—"}{e.time_of_birth ? ` ${e.time_of_birth}` : ""}
                      {e.birth_outcome === "Stillbirth" && <> <span className="lob-badge">Stillbirth</span></>}
                    </td>
                    <td>
                      {e.multiple_birth_count != null && e.birth_order != null ? (
                        multipleBirthLabel(e.multiple_birth_count, e.birth_order)
                      ) : (() => {
                        const cr = normalizeCr(e.mother_uid);
                        const key = cr && e.date_of_birth ? `${e.site_name}|${cr}|${e.date_of_birth}` : null;
                        const shared = key ? (siblingGroupCounts.get(key) || 0) > 1 : false;
                        return shared ? (
                          <span className="lob-badge lob-badge--alert">Not classified — shares CR + DOB</span>
                        ) : "—";
                      })()}
                    </td>
                    <td>
                      {e.cr_pending ? <span className="lob-badge lob-badge--alert">CR pending</span> : (e.mother_uid || "—")}
                    </td>
                    <td>{toPersonNameCase(e.mother_name || "") || "—"}</td>
                    <td>{e.gestation_weeks != null ? `${e.gestation_weeks}w ${e.gestation_days ?? 0}d` : "—"}</td>
                    <td>{e.mode_of_delivery || "—"}</td>
                    <td>{e.birth_weight_grams ?? "—"}</td>
                    <td>{ynLabel(e.resuscitation_required) || "—"}</td>
                    <td>{ynLabel(e.ppv_required) || "—"}</td>
                    <td><MatchBadges status={e.match_status} screeningId={e.matched_screening_id} gaLogMissing={e.ga_log_missing} preTrial={e.pre_trial} checked={e.match_checked} /></td>
                    <td>
                      {e.reason_not_approached
                        || (e.birth_outcome === "Stillbirth" && e.match_status === "in_range_no_match" ? "Stillbirth (not eligible)" : null)
                        || (e.outside_enrolment_hours && e.match_status === "in_range_no_match"
                          ? <span title="Site enrolment hours (set by the Global PI)">{e.enrolment_hours_reason}</span> : null)
                        || (canAddReason
                          ? <button type="button" className="lob-link-btn" onClick={() => startAddReason(e)}>+ Add reason</button>
                          : "—")}
                    </td>
                    <td>
                      <button type="button" className="lob-link-btn" onClick={() => startEdit(e)}>Edit</button>
                    </td>
                  </tr>
                );
              })}
              {!loading && siteEntries.length === 0 && (
                <tr><td colSpan={showSiteCol ? 14 : 13} className="lob-empty">
                  {isGlobal && viewSite ? `No births logged yet at ${siteDisplayName(viewSite)}.` : "No births logged yet."}
                </td></tr>
              )}
              {!loading && searching && siteEntries.length > 0 && visibleEntries.length === 0 && (
                <tr>
                  <td colSpan={showSiteCol ? 14 : 13} className="lob-empty">
                    No matching births found.{" "}
                    <button type="button" className="lob-link-btn" onClick={() => setSearchText("")}>Clear search</button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
