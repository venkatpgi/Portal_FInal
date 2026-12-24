import React from "react";
import { render, screen } from "@testing-library/react";

test("Form L item 1 shows the portal's MRI allocation, read only", () => {
  const MriAllocationNote = require("./MriAllocationNote").default;
  const { rerender, container } = render(<MriAllocationNote alloc={{ status: "allocated", selected: true,
    allocated_text: "22/12/2026", pma_at_allocation: "36+2", mri_window_text: "02/01/2027 to 30/01/2027" }} />);
  expect(screen.getByText("YES")).toBeTruthy();
  expect(screen.getByText(/Allocated by the portal on 22\/12\/2026 at 36\+2 wk PMA/)).toBeTruthy();
  expect(screen.getByText(/02\/01\/2027 to 30\/01\/2027/)).toBeTruthy();
  expect(container.querySelector("input, button")).toBeNull();          // nothing to change
  rerender(<MriAllocationNote alloc={{ status: "allocated", selected: false, allocated_text: "22/12/2026",
    pma_at_allocation: "34+0" }} />);
  expect(screen.getByText("NO")).toBeTruthy();
  expect(screen.getByText(/nothing else to fill/)).toBeTruthy();
  rerender(<MriAllocationNote alloc={{ status: "pending", due_text: "05/01/2027" }} />);
  expect(screen.getByText(/allocates on 05\/01\/2027 \(34 wk PMA\)/)).toBeTruthy();
  rerender(<MriAllocationNote alloc={{ status: "not_applicable", reason: "randomised in error" }} />);
  expect(screen.getByText(/Not allocated: randomised in error/)).toBeTruthy();
});
