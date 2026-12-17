import React, { useState } from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import api from "../api/axios";
import { DecisionTable } from "./ReadyReports";
import { decisionKey } from "./SpuriousDecision";

jest.mock("../api/axios", () => ({ get: jest.fn(), post: jest.fn() }));
jest.mock("./PortalDateInput", () => () => null);

const sec = {
  columns: ["Enrollment ID", "AE term", "Flags", "Status", "Site decision"],
  rows: [
    ["01-A-001", "Hypoglycaemia", "Unreported AE?", "Open", ""],
    ["01-A-002", "Hyperkalemia", "Match", "", ""],
    ["01-A-003", "Hypothermia", "Possibly spurious", "Closed", "Not an AE: probe off"],
  ],
  decide: [
    { enrollment_id: "01-A-001", key: "k1", flagged: true, decision: null },
    { enrollment_id: "01-A-002", key: "k2", flagged: false, decision: null },
    { enrollment_id: "01-A-003", key: "k3", flagged: true, decision: { decision: "not_ae", reason: "probe off", by: "Dr A", at: "2026-12-14" } },
  ],
};

function Harness({ canDecide = true }) {
  const [decided, setDecided] = useState({});
  const [openOnly, setOpenOnly] = useState(false);
  return <DecisionTable sec={sec} canDecide={canDecide} decided={decided} openOnly={openOnly} setOpenOnly={setOpenOnly}
    onSaved={(item, d) => setDecided(m => ({ ...m, [decisionKey(item)]: d }))} />;
}

test("open-only filter and a closed row with its decision", () => {
  render(<Harness />);
  expect(screen.getByText("Open flags only (1)")).toBeTruthy();
  expect(screen.getByText("Dr A, 14/12/2026")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.queryByText("01-A-002")).toBeNull();
  expect(screen.queryByText("01-A-003")).toBeNull();
  expect(screen.getByText("01-A-001")).toBeTruthy();
});

test("saving a decision closes the row; reopening opens it", async () => {
  api.post.mockResolvedValueOnce({ data: { decision: { decision: "real_ae", reason: "added to AE form", by: "Dr PI", at: "2026-12-14" } } });
  render(<Harness />);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();   // folded until asked for
  fireEvent.click(screen.getByRole("button", { name: "Record decision" }));
  const save = screen.getByRole("button", { name: "Save" });
  expect(save.disabled).toBe(true);                                // needs a decision and a reason
  expect(screen.getByText("Pick a decision")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Real AE, kept on the AE form"));
  expect(screen.getByText("Add a reason")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "added to AE form" } });
  fireEvent.click(save);
  await waitFor(() => expect(screen.getByText("Open flags only (0)")).toBeTruthy());
  expect(api.post).toHaveBeenCalledWith("/spurious-ae/decisions",
    { enrollment_id: "01-A-001", key: "k1", decision: "real_ae", reason: "added to AE form" });
  expect(screen.getByText("Real AE, kept on the AE form: added to AE form")).toBeTruthy();   // the Site decision cell
  expect(screen.getByText("Dr PI, 14/12/2026")).toBeTruthy();                                 // the control
  api.post.mockResolvedValueOnce({ data: { decision: null } });
  fireEvent.click(screen.getAllByRole("button", { name: "Reopen" })[0]);
  await waitFor(() => expect(screen.getByText("Open flags only (1)")).toBeTruthy());
});

test("cancel folds the form away without saving", () => {
  api.post.mockClear();
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Record decision" }));
  fireEvent.click(screen.getByLabelText("Not an AE"));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

test("view-only roles see the status but no controls", () => {
  render(<Harness canDecide={false} />);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Reopen" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Record decision" })).toBeNull();
  expect(screen.getAllByText("Open").length).toBeGreaterThan(0);
});
