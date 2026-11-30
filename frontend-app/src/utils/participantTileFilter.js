/** Client-side participant tiles — mirrors backend participant_counts.tile_keys for Form A. */

export function isFormADraftEntry(entry) {
  if (!entry) return false;
  if (entry.explicitly_saved === true) return false;
  const consent = String(entry.consent_given || "").trim();
  if (consent === "No" || consent === "Yes" || consent === "Not approached") return false;
  return entry.is_complete != null;
}

export function matchesParticipantTile(key, entry) {
  if (!entry?.screening_id) return false;
  const status = entry.screening_status || "";
  const consent = String(entry.consent_given || "").trim();
  switch (key) {
    case "screened":
      return true;
    case "eligible":
      return status === "Eligible";
    case "not_eligible":
      return status === "Not Eligible";
    case "screen_failures":
      return status === "Screen Failure";
    case "pending":
      return !status || status === "Pending";
    case "consented":
      return consent === "Yes";
    case "consent_refused":
      return consent === "No";
    case "drafts":
      return isFormADraftEntry(entry);
    default:
      return false;
  }
}

export function entryMatchesParticipantTile(tileKey, entry, serverIds) {
  if (!tileKey) return true;
  if (serverIds?.has?.(entry.screening_id)) return true;
  return matchesParticipantTile(tileKey, entry);
}