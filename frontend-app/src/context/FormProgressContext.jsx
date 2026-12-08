// FormProgressContext.jsx — PORTAL Trial
// Sidebar completion must follow the *current* patient and backend truth.
// Never keep a previous enrolment's ticks (core OR helpers) after opening another.
import { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import api from "../api/axios";
import { isUsableEnrollmentId, pageEnrollmentId, pageScreeningId, urlEnrollmentId } from "../utils/enrollmentId";
import { filterFormsForPathway, pathwayAllowedForms } from "../utils/enrollmentPath";

const FormProgressContext = createContext();

/** Forms whose completion is authoritative from GET /enrollment-status */
const BACKEND_TRACKED = new Set(["form_a", "form_b", "form_c", "form_d", "form_e"]);

/** Downstream forms whose green tick the server now also computes from the
 *  saved records (backend form_completion.py), so ticks survive a reload or
 *  a baby switch. The open page still marks/unmarks live as it is edited. */
const SERVER_TICKED = [
  "form_f", "form_g", "form_h", "form_i", "form_j", "form_k", "form_l",
  "adverse_events", "sae_list", "form_y_sae",
  "vs6_1", "fio2_auc", "infect_gi_hema", "metab_renal_vasc_eye",
];

function progressStorageKey(enrollmentId, screeningId) {
  if (enrollmentId) return `completedForms_${enrollmentId}`;
  if (screeningId) return `completedForms_screening_${screeningId}`;
  return null;
}

function readCompletedCache(enrollmentId) {
  try {
    const raw = localStorage.getItem(`completedForms_${enrollmentId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((f) => typeof f === "string") : [];
  } catch {
    return [];
  }
}

export function FormProgressProvider({ children }) {
  const [completedForms, setCompletedForms] = useState([]);
  // Forms that UNLOCK their dependants (PREREQS in Sidebar). Kept separate
  // from the green tick since 2026-09-26: the tick now means "complete"
  // (mandatory fields + validation), but a started Form A/B must still open
  // the DMS/helpers/C-L exactly as before.
  const [unlockedForms, setUnlockedForms] = useState([]);
  const [isProgressLoaded, setIsProgressLoaded] = useState(false);
  const [progress, setProgress] = useState({
    form_a: false, form_b: false, form_c: false, form_d: false, form_e: false,
  });
  const [activeKey, setActiveKey] = useState(null);
  const fetchSeq = useRef(0);
  const inFlightEid = useRef(null);
  const skipNextPersist = useRef(false);
  // Enrollment we last trusted for local helper ticks — ignore cache written
  // under a different baby's id (cross-patient leak).
  const helpersTrustedFor = useRef(null);

  const fetchProgressRef = useRef(null);

  const loadFromStorage = useCallback(() => {
    const enrollmentId = pageEnrollmentId();
    const screeningId = pageScreeningId();
    const key = progressStorageKey(enrollmentId, screeningId);

    setActiveKey(key);

    if (!enrollmentId && !screeningId) {
      skipNextPersist.current = true;
      helpersTrustedFor.current = null;
      setCompletedForms([]);
      setUnlockedForms([]);
      setProgress({ form_a: false, form_b: false, form_c: false, form_d: false, form_e: false });
      setIsProgressLoaded(true);
      return;
    }

    if (!enrollmentId) {
      // Pre-enrolment: only Form A. Never show helpers/C/D/E from a polluted cache.
      // Form A unlocks Form B once a screening exists; its tick is set by
      // ScreeningForm from its own validation.
      skipNextPersist.current = true;
      helpersTrustedFor.current = null;
      setCompletedForms([]);
      setUnlockedForms(["form_a"]);
      setProgress({ form_a: true, form_b: false, form_c: false, form_d: false, form_e: false });
      setIsProgressLoaded(true);
      return;
    }

    // Same enrollment: keep current ticks while we refresh. Wiping to [] on every
    // Form A reload (storage event with unchanged eid) left the sidebar at 0/20
    // because fetchProgress did not re-run when enrollmentId was unchanged.
    skipNextPersist.current = true;
    if (helpersTrustedFor.current !== enrollmentId) {
      // Instant sidebar from this baby's own cache (View Entries → form).
      // Never read another baby's key — that was the old cross-patient leak.
      const cached = readCompletedCache(enrollmentId);
      helpersTrustedFor.current = enrollmentId;
      setCompletedForms(cached);
      setUnlockedForms([...new Set(["form_a", ...cached])]);
      setProgress({
        form_a: true,
        form_b: cached.includes("form_b"),
        form_c: cached.includes("form_c"),
        form_d: cached.includes("form_d"),
        form_e: cached.includes("form_e"),
      });
    }
    setIsProgressLoaded(true);
    if (localStorage.getItem("token")) {
      queueMicrotask(() => fetchProgressRef.current?.(enrollmentId));
    }
  }, []);

  useEffect(() => {
    loadFromStorage();
  }, [loadFromStorage]);

  useEffect(() => {
    // A same-tab nudge (dispatchEvent(new Event("storage"))) has no key. A
    // real storage event is another tab's write: follow it only when this
    // tab's address names no baby, and never for its progress cache, or two
    // tabs refetch and rewrite each other without end (2026-11-03).
    const onStorage = (e) => {
      if (!e.key) {
        loadFromStorage();
        return;
      }
      if ((e.key === "current_enrollment_id" || e.key === "current_screening_id") && !urlEnrollmentId()) {
        loadFromStorage();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [loadFromStorage]);

  useEffect(() => {
    if (!isProgressLoaded || !activeKey) return;
    if (skipNextPersist.current) {
      skipNextPersist.current = false;
      return;
    }
    // Never write ticks onto a key that no longer matches the session patient.
    const enrollmentId = pageEnrollmentId();
    const screeningId = pageScreeningId();
    const expected = progressStorageKey(enrollmentId, screeningId);
    if (!expected || expected !== activeKey) return;
    localStorage.setItem(activeKey, JSON.stringify(completedForms));
  }, [completedForms, isProgressLoaded, activeKey]);

  // A save that reaches mark/unmark means the form has a record — enough to
  // unlock its dependants, whether or not it is complete.
  const markFormUnlocked = useCallback((formId) => {
    setUnlockedForms((prev) => (prev.includes(formId) ? prev : [...prev, formId]));
  }, []);

  const markFormCompleted = useCallback((formId) => {
    markFormUnlocked(formId);
    setCompletedForms((prev) => {
      if (prev.includes(formId)) return prev;
      const updated = [...prev, formId];
      const enrollmentId = pageEnrollmentId();
      const screeningId = pageScreeningId();
      const key = progressStorageKey(enrollmentId, screeningId);
      if (key) {
        localStorage.setItem(key, JSON.stringify(updated));
        setActiveKey(key);
        skipNextPersist.current = true;
        if (enrollmentId) helpersTrustedFor.current = enrollmentId;
      }
      // Do not dispatch storage here — that re-ran loadFromStorage and wiped
      // the tick we just added before fetchProgress could re-merge it.
      return updated;
    });
  }, [markFormUnlocked]);

  // Counterpart to markFormCompleted for forms whose "done" state can go
  // backwards — e.g. a helper log where the user adds a reading (ticks it),
  // then deletes that reading before saving again. Without this, the tick
  // is permanently stuck true once counts.done crosses 0 a single time,
  // because markFormCompleted only ever appends and never removes.
  const unmarkFormCompleted = useCallback((formId) => {
    markFormUnlocked(formId);
    setCompletedForms((prev) => {
      if (!prev.includes(formId)) return prev;
      const updated = prev.filter((f) => f !== formId);
      const enrollmentId = pageEnrollmentId();
      const screeningId = pageScreeningId();
      const key = progressStorageKey(enrollmentId, screeningId);
      if (key) {
        localStorage.setItem(key, JSON.stringify(updated));
        setActiveKey(key);
        skipNextPersist.current = true;
      }
      return updated;
    });
  }, [markFormUnlocked]);

  const resetProgress = useCallback(() => {
    const enrollmentId = pageEnrollmentId();
    const screeningId = pageScreeningId();
    const key = progressStorageKey(enrollmentId, screeningId);
    if (key) localStorage.removeItem(key);

    skipNextPersist.current = true;
    helpersTrustedFor.current = null;
    setCompletedForms([]);
    setUnlockedForms([]);
    setProgress({ form_a: false, form_b: false, form_c: false, form_d: false, form_e: false });
    setActiveKey(null);
    setIsProgressLoaded(true);
  }, []);

  const applyEnrollmentStatus = useCallback((enrollmentId, data) => {
    if (!isUsableEnrollmentId(enrollmentId) || !data) return;
    // Only the baby this page is on. A status that arrives after the page
    // left that baby (a new Form A from the Gestation Log clears it) must
    // not put the old baby's ticks and unlocks back (PI 2026-12-08).
    if (pageEnrollmentId() !== enrollmentId) return;

    // Tick = strict completeness (form_x_complete); unlock = the long-
    // standing loose flag (form_x). An older backend without *_complete
    // falls back to the loose flag for both.
    let fromBackend = [];
    let unlocked = [];
    ["form_a", "form_b", "form_c", "form_d", "form_e"].forEach((f) => {
      const strict = data[`${f}_complete`];
      if (strict === undefined ? data[f] : strict) fromBackend.push(f);
      if (data[f]) unlocked.push(f);
    });
    const pathway = pathwayAllowedForms(data);
    if (pathway) {
      fromBackend = filterFormsForPathway(fromBackend, data);
      unlocked = unlocked.filter((f) => pathway.has(f));
    }
    setUnlockedForms((prev) => {
      const keepExtra = prev.filter((f) => !BACKEND_TRACKED.has(f));
      const extra = pathway ? keepExtra.filter((f) => pathway.has(f)) : keepExtra;
      return [...new Set([...unlocked, ...extra])];
    });

    const key = `completedForms_${enrollmentId}`;
    const serverKnows = SERVER_TICKED.filter((f) => data[`${f}_complete`] !== undefined);
    SERVER_TICKED.forEach((f) => { if (data[`${f}_complete`] === true) fromBackend.push(f); });
    if (pathway) {
      fromBackend = filterFormsForPathway(fromBackend, data);
    }
    setCompletedForms((prev) => {
      let prevExtras = (helpersTrustedFor.current === enrollmentId)
        ? prev.filter((f) => !BACKEND_TRACKED.has(f) && !serverKnows.includes(f))
        : [];
      if (pathway) {
        prevExtras = filterFormsForPathway(prevExtras, data);
      }
      helpersTrustedFor.current = enrollmentId;
      const merged = filterFormsForPathway(
        [...new Set([...fromBackend, ...prevExtras])],
        data,
      );
      skipNextPersist.current = true;
      setActiveKey(key);
      localStorage.setItem(key, JSON.stringify(merged));
      return merged;
    });

    setProgress({
      form_a: !!data.form_a,
      form_b: !!data.form_b,
      form_c: !!data.form_c,
      form_d: !!data.form_d,
      form_e: !!data.form_e,
      no_ppv: !!data.no_ppv,
      resus_failure: !!data.resus_failure,
      next_form: data.next_form,
    });
    setIsProgressLoaded(true);
  }, []);

  const fetchProgress = useCallback(async (enrollmentId) => {
    if (!isUsableEnrollmentId(enrollmentId)) return;
    if (!localStorage.getItem("token")) return;
    if (inFlightEid.current === enrollmentId) return;
    inFlightEid.current = enrollmentId;
    const seq = ++fetchSeq.current;
    try {
      const res = await api.get(`/enrollment-status/${enrollmentId}`);
      if (seq !== fetchSeq.current) return;
      applyEnrollmentStatus(enrollmentId, res.data);
    } catch (err) {
      console.error("Failed to fetch progress", err);
    } finally {
      if (inFlightEid.current === enrollmentId) inFlightEid.current = null;
    }
  }, [applyEnrollmentStatus]);
  fetchProgressRef.current = fetchProgress;

  return (
    <FormProgressContext.Provider value={{
      completedForms,
      unlockedForms,
      markFormCompleted,
      unmarkFormCompleted,
      resetProgress,
      progress,
      fetchProgress,
      applyEnrollmentStatus,
      isProgressLoaded,
      reloadProgress: loadFromStorage,
    }}>
      {children}
    </FormProgressContext.Provider>
  );
}

export const useFormProgress = () => useContext(FormProgressContext);
