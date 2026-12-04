// {dob, end, died, today} as YYYY-MM-DD for the safety forms' date rules
// (utils/safetyDates.js), from GET /enrollment/{id}/date-limits.
import { useEffect, useState } from "react";
import api from "../api/axios";

export default function useDateLimits(enrollmentId) {
  const [lim, setLim] = useState(null);
  useEffect(() => {
    if (!enrollmentId) return undefined;
    let cancelled = false;
    api.get(`/enrollment/${encodeURIComponent(enrollmentId)}/date-limits`)
      .then((res) => { if (!cancelled) setLim(res.data || null); })
      .catch(() => { if (!cancelled) setLim(null); });
    return () => { cancelled = true; };
  }, [enrollmentId]);
  return lim;
}
