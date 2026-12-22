import { babyOf, groupQueries, groupQueriesBySite } from "./dataQueryGroups";

const q = (id, kw = {}) => ({
  id, record_type: "enrollment", record_key: "01-D-901", area: "Form C", title: `Problem ${id}`,
  site_name: "PGIMER", due_at: `2026-12-${String(10 + id).padStart(2, "0")}T00:00:00`, ...kw,
});

test("baby of a query", () => {
  expect(babyOf(q(1, { record_key: "01-D-901/e_temp_skin", record_type: "range" })).key).toBe("01-D-901");
  expect(babyOf(q(1, { record_type: "ga_check", record_key: "7" })).label).toBe("Gestation log entry #7");
});

test("grouped by baby, oldest problem first", () => {
  const g = groupQueries([q(3, { record_key: "02-D-5" }), q(2), q(1, { record_key: "02-D-5" })], "baby");
  expect(g.map(([k, , qs]) => [k, qs.map((x) => x.id)])).toEqual([["02-D-5", [1, 3]], ["01-D-901", [2]]]);
});

test("by site first, in the trial's site order, then by baby or type within", () => {
  const rows = [
    q(1, { site_name: "AMC", record_key: "06-D-1" }),
    q(2, { site_name: "PGIMER" }),
    q(3, { site_name: "GMCH", area: "Form D" }),
    q(4, { site_name: "PGIMER", area: "Form D" }),
    q(5, { site_name: null }),
  ];
  const s = groupQueriesBySite(rows, "type", { allSites: false });
  expect(s.map(([site, n]) => [site, n])).toEqual([["PGIMER", 2], ["GMCH", 1], ["AMC", 1], ["", 1]]);
  // every trial site is listed by default, those with none too
  expect(groupQueriesBySite(rows, "type").map(([site, n]) => [site, n])).toEqual([
    ["PGIMER", 2], ["GMCH", 1], ["IOG", 0], ["AFMC", 0], ["GMCH-A", 0], ["AMC", 1], ["", 1],
  ]);
  expect(s[0][2].map(([k, , qs]) => [k, qs.length])).toEqual([["Form C", 1], ["Form D", 1]]);
  expect(groupQueriesBySite(rows, "baby")[0][2].map(([k]) => k)).toEqual(["01-D-901"]);
  expect(groupQueriesBySite([], "baby", { allSites: false })).toEqual([]);
  expect(groupQueriesBySite([], "baby")).toHaveLength(6);
});
