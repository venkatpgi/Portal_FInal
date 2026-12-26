/** Mirror backend/deps.py role sets for UI gating (not authoritative; the
 * server enforces). Access hierarchy SOP 1 Oct 2026 + PI 2026-10-15. */
const GLOBAL_ROLES = new Set(["superadmin", "project_scientist", "global_scientist", "tech_support"]);
// Project Scientist left the view-only list 2026-12-26 (PI: every Global PI right).
const READ_ONLY_ROLES = new Set(["global_scientist", "tech_support"]);
const GLOBAL_PI_ROLES = new Set(["superadmin", "project_scientist"]);

/** Global PI rights (Manage Staff, restore SAE report, ...): the Global PI and
 *  the Project Scientist (PI 2026-12-26). Mirrors deps.GLOBAL_PI_ROLES. */
export function hasGlobalPiRights(user) {
  return GLOBAL_PI_ROLES.has((user?.role || "").toLowerCase());
}
const CENTRAL_ANALYTICS_ROLES = new Set(["superadmin", "project_scientist", "global_scientist"]);

const CENTRAL_REVIEWER_ROLES = new Set(["superadmin", "project_scientist", "global_scientist"]);
const SITE_QUERY_ROLES = new Set(["site_pi", "site_scientist"]);

/** Data queries inbox: Global PI, Project Scientist, Site PI, Site Scientist. */
export function canSeeDataQueries(user) {
  const r = (user?.role || "").toLowerCase();
  return CENTRAL_REVIEWER_ROLES.has(r) || SITE_QUERY_ROLES.has(r);
}

/** Report builder (PI 2026-10-24): same people as data queries; site roles get own site. */
export function canUseReports(user) {
  return canSeeDataQueries(user);
}

/** Twice-daily report: all site staff and central reviewers; not PTS3 (no reports). */
export function canUseShiftReport(user) {
  return isCentralReviewer(user) || (!!user?.site_name && (user?.role || "").toLowerCase() !== "tech_support");
}

/** Dry run log (PI 2026-12-09): site staff for their own site; the Global PI
 *  and the Project Scientist for every site. No other central role. The
 *  server enforces the same (backend/routers/dry_run_log.py). */
/** The trial portal (portaltrial.in), as opposed to training / local development. */
export function isTrialPortal(hostname = (typeof window !== "undefined" ? window.location.hostname : "")) {
  return /^(www\.)?portaltrial\.in$/i.test(hostname || "");
}

export function canUseDryRunLog(user, hostname) {
  // Training only (PI 2026-12-09/10, 2026-12-17): never offered on the trial portal.
  if (isTrialPortal(hostname)) return false;
  const role = (user?.role || "").toLowerCase();
  if (role === "superadmin" || role === "project_scientist") return true;
  return !!user?.site_name && !["tech_support", "global_scientist"].includes(role);
}

/** All-site query reviewer who gives the second sign-off. */
export function isCentralReviewer(user) {
  return CENTRAL_REVIEWER_ROLES.has((user?.role || "").toLowerCase());
}

/** Project Scientist oversight (PI 2026-11-26): Override & Unlock,
 * "Not an AE", withdraw an SAE report, follow-up clinic details, at every
 * site, while still not entering forms. Mirrors deps.OVERSIGHT_ROLES. */
const OVERSIGHT_ROLES = new Set(["project_scientist", "global_scientist"]);
export function isOversightUser(user) {
  return OVERSIGHT_ROLES.has((user?.role || "").toLowerCase());
}

/** View-only account: cannot create, change or delete entries. */
export function isReadOnlyUser(user) {
  return READ_ONLY_ROLES.has((user?.role || "").toLowerCase());
}

/** Trial Monitoring, AI Insights, CSV export: Global PI + Project Scientist. */
export function canSeeAnalytics(user) {
  return CENTRAL_ANALYTICS_ROLES.has((user?.role || "").toLowerCase());
}

export function isGlobalUser(user) {
  return GLOBAL_ROLES.has((user?.role || "").toLowerCase());
}

export function canViewAudit(user) {
  const r = (user?.role || "").toLowerCase();
  return isGlobalUser(user) || r === "site_pi";
}

export function roleDisplayLabel(role) {
  const r = (role || "").toLowerCase();
  const map = {
    superadmin: "Global PI (Superadmin)",
    global_scientist: "Global Scientist",
    project_scientist: "Project Scientist",
    tech_support: "Technical Support (PTS3)",
    site_pi: "Site PI",
    site_scientist: "Site Scientist",
    nurse: "Project Nurse",
    pii_officer: "PII Officer",
    admin: "Admin",
    pi: "Principal Investigator",
    scientist: "Scientist",
    deo: "Data Entry Operator",
    monitor: "Trial Monitor",
  };
  return map[r] || role || "User";
}
