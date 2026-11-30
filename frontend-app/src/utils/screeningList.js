import api from "../api/axios";

const PAGE = 500;

/** All screenings the caller can access (paginate past the API page cap). */
export async function fetchAllScreenings() {
  const out = [];
  let skip = 0;
  for (;;) {
    const res = await api.get("/screenings/", { params: { limit: PAGE, skip } });
    const page = Array.isArray(res.data) ? res.data : [];
    out.push(...page);
    if (page.length < PAGE) break;
    skip += page.length;
  }
  return out;
}

/** POST /pii/batch allows at most 500 ids per request — chunk larger lists. */
export async function fetchPiiBatch(screeningIds) {
  const ids = (screeningIds || []).map((s) => String(s || "").trim()).filter(Boolean);
  if (!ids.length) return {};
  const items = {};
  for (let i = 0; i < ids.length; i += PAGE) {
    const slice = ids.slice(i, i + PAGE);
    try {
      const piiRes = await api.post("/pii/batch", { screening_ids: slice });
      Object.assign(items, piiRes.data?.items || {});
    } catch {
      /* partial PII is better than none */
    }
  }
  return items;
}