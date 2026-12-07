/* The module -> fields map must match FormH.jsx; if this fails, run
   node scripts/formh-section-map.js and commit the new file. */
const fs = require("fs");
const { computeMap, render, SRC, OUT } = require("../../../scripts/formh-section-map");

test("formHSectionFields.js is up to date with FormH.jsx", () => {
  const want = render(computeMap(fs.readFileSync(SRC, "utf8")));
  // A Windows checkout has CRLF line ends: compare the text, not the ends.
  const lf = (t) => t.replace(/\r\n/g, "\n");
  expect(lf(fs.readFileSync(OUT, "utf8"))).toBe(lf(want));
});

test("every Form H module has fields and discharge weight sits only in H12", () => {
  const map = computeMap(fs.readFileSync(SRC, "utf8"));
  ["neuro", "resp", "gi", "metabolic", "cvs", "heme", "renal", "eye", "thermo",
    "vascular", "infection", "summary"].forEach((k) => expect(map[k].length).toBeGreaterThan(0));
  const owners = Object.keys(map).filter((k) => map[k].includes("discharge_weight"));
  expect(owners).toEqual(["summary"]);
});
