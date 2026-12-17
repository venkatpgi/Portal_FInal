import React, { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import AeTermPicker from "./AeTermPicker";

const options = [
  { key: "hyponatremia", label: "Hyponatremia (sodium below 135)", group: "values" },
  { key: "hypoglycemia", label: "Hypoglycaemia (glucose below 40)", group: "values" },
  { key: "ivh", label: "Neonatal Intraventricular Hemorrhage (IVH)", group: "scan" },
  { key: "nec", label: "Necrotizing Enterocolitis (NEC)", group: "scan" },
  { key: "other", label: "AEs not on the AE scale (free text): date checks only", group: "other" },
];

let last;
function Harness({ start = options.map(o => o.key) }) {
  const [picked, setPicked] = useState(new Set(start));
  last = picked;
  return <AeTermPicker options={options} picked={picked} onChange={setPicked} />;
}

test("closed by default, shows how many are ticked, opens on click", () => {
  render(<Harness />);
  expect(screen.getByRole("button", { name: /AEs to check: All 5/ })).toBeTruthy();
  expect(screen.queryByText("Necrotizing Enterocolitis (NEC)")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /AEs to check/ }));
  expect(screen.getByText("Checked against the AE scan of the forms and logs")).toBeTruthy();
  expect(screen.getByText("Necrotizing Enterocolitis (NEC)")).toBeTruthy();
});

test("search, group None / All, Clear and All", () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: /AEs to check/ }));
  fireEvent.change(screen.getByLabelText("Find an AE"), { target: { value: "nec" } });
  expect(screen.queryByText("Hyponatremia (sodium below 135)")).toBeNull();
  expect(screen.getByText("Necrotizing Enterocolitis (NEC)")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Find an AE"), { target: { value: "" } });
  const [valuesNone] = screen.getAllByRole("button", { name: "None" });
  fireEvent.click(valuesNone);                                       // the value terms off
  expect([...last].sort()).toEqual(["ivh", "nec", "other"]);
  expect(screen.getByRole("button", { name: /AEs to check: 3 of 5/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(last.size).toBe(0);
  fireEvent.click(screen.getByLabelText("All"));
  expect(last.size).toBe(5);
});

test("closed panel lists the ticked AEs when only some are ticked", () => {
  render(<Harness start={["ivh", "hypoglycemia"]} />);
  expect(screen.getByText("Hypoglycaemia, Neonatal Intraventricular Hemorrhage")).toBeTruthy();
});
