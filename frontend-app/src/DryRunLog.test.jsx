import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import DryRunLog from "./DryRunLog";
import api from "./api/axios";

jest.mock("./api/axios", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));
jest.mock("./components/PortalDateInput", () => ({
  __esModule: true,
  default: ({ value, onChange, ...rest }) => (
    <input aria-label={rest["aria-label"]} value={value}
           onChange={(e) => onChange({ target: { value: e.target.value } })} />
  ),
}));

const ROW = {
  id: 4, site_name: "IOG", serial_no: 1, uhid: "20260001", uhid_hidden: false, gestation_weeks: 28, gestation_days: 3,
  enrollment_date: "2026-12-01", blender_used: "Yes", pulse_oximeter_used: "No", stopwatch_used: null,
  outcome: "Responded", blender_exit_seconds: 450, remarks: "Blender alarm", can_edit: true,
};

function serve(data) {
  api.get.mockReset();
  api.get.mockResolvedValue({ data });
  api.post.mockReset().mockResolvedValue({ data: {} });
  api.put.mockReset().mockResolvedValue({ data: {} });
  api.delete.mockReset().mockResolvedValue({ data: {} });
}

test("a site sees its own sheet and adds a row", async () => {
  serve({ rows: [ROW], all_sites: false, sites: ["IOG"], own_site: "IOG", can_edit_sites: ["IOG"], chooses_site: false });
  render(<DryRunLog />);
  expect(await screen.findByText("20260001")).toBeTruthy();
  expect(screen.getByText("28 weeks 3 days")).toBeTruthy();
  expect(screen.getByText("01/12/2026")).toBeTruthy();
  expect(screen.getByText("7:30")).toBeTruthy();
  expect(screen.queryByRole("combobox", { name: "Site for this entry" })).toBeNull();   // no site picker for site staff

  fireEvent.click(screen.getByText("Add row"));
  expect(screen.getByTitle("Filled from your login").textContent).toBe("IOG");   // site from the login
  fireEvent.click(screen.getByText("Save"));
  expect(await screen.findByText("Enter the UHID.")).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("UHID"), { target: { value: "TEST-20260002" } });
  expect(screen.getByLabelText("UHID").value).toBe("-20260002");   // letters cannot be typed (IOG: numbers only)
  expect(screen.getByText("Numbers only")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("UHID"), { target: { value: "20260002" } });
  fireEvent.change(screen.getByLabelText("Date of enrollment"), { target: { value: "2026-12-02" } });
  fireEvent.change(screen.getByLabelText("Gestation weeks"), { target: { value: "29" } });
  fireEvent.change(screen.getByLabelText("PORTAL blender used"), { target: { value: "Yes" } });
  expect([...screen.getByLabelText("Outcome").options].map((o) => o.textContent)).toEqual(["Select", "Responded", "Exit"]);
  fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "Exit" } });
  fireEvent.change(screen.getByLabelText("Blender exit minutes"), { target: { value: "5" } });
  fireEvent.change(screen.getByLabelText("Blender exit seconds"), { target: { value: "75" } });
  expect(screen.getByText("Seconds must be 0 to 59.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Blender exit seconds"), { target: { value: "0a5" } });
  expect(screen.getByLabelText("Blender exit seconds").value).toBe("05");   // digits only
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() => expect(api.post).toHaveBeenCalled());
  const [url, body] = api.post.mock.calls[0];
  expect(url).toBe("/dry-run-log/");
  expect(body).toMatchObject({ uhid: "20260002", gestation_weeks: 29, gestation_days: 0, blender_used: "Yes",
                               blender_exit_seconds: 305, enrollment_date: "2026-12-02",
                               outcome: "Exit" });
  expect(body.site_name).toBeUndefined();
});

test("edit and delete a row", async () => {
  serve({ rows: [ROW], all_sites: false, sites: ["IOG"], own_site: "IOG", can_edit_sites: ["IOG"], chooses_site: false });
  window.confirm = jest.fn(() => true);
  render(<DryRunLog />);
  fireEvent.click(await screen.findByLabelText("Edit S.No 1"));
  fireEvent.change(screen.getByLabelText("Remarks"), { target: { value: "Probe fell off" } });
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() => expect(api.put).toHaveBeenCalled());
  expect(api.put.mock.calls[0][0]).toBe("/dry-run-log/4");
  expect(api.put.mock.calls[0][1]).toMatchObject({ remarks: "Probe fell off", uhid: "20260001", blender_exit_seconds: 450 });

  fireEvent.click(await screen.findByLabelText("Delete S.No 1"));
  await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/dry-run-log/4"));
});

test("PGIMER sees every site, filters by site, and cannot edit other sites", async () => {
  serve({
    rows: [{ ...ROW, uhid: null, uhid_hidden: true, can_edit: false },
           { ...ROW, id: 9, site_name: "PGIMER", uhid: "201612345678", can_edit: true }],
    all_sites: true, sites: ["PGIMER", "IOG"], own_site: "PGIMER", can_edit_sites: ["PGIMER"], chooses_site: false,
  });
  render(<DryRunLog />);
  await screen.findByText("IOG", { selector: "td" });
  const iogRow = screen.getAllByRole("row").find((r) => within(r).queryByText("IOG", { selector: "td" }));
  expect(within(iogRow).getByText("Hidden")).toBeTruthy();
  expect(within(iogRow).queryByText("Edit")).toBeNull();
  expect(screen.getByLabelText("Edit S.No 1")).toBeTruthy();   // the PGIMER row only
  expect(screen.getByText("IOG: 1")).toBeTruthy();

  fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "IOG" } });
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith("/dry-run-log/", { params: { site: "IOG" } }));
});

test("view-only account has no add button", async () => {
  serve({ rows: [], all_sites: true, sites: [], own_site: null, can_edit_sites: [] });
  render(<DryRunLog />);
  expect(await screen.findByText("No dry run entries yet.")).toBeTruthy();
  expect(screen.queryByText("Add row")).toBeNull();
});

test("Global PI or Project Scientist picks the site, and the UHID rule follows it", async () => {
  serve({ rows: [], all_sites: true, sites: [], own_site: null, chooses_site: true,
          can_edit_sites: ["PGIMER", "GMCH", "IOG", "AFMC", "GMCH-A", "AMC"] });
  render(<DryRunLog />);
  fireEvent.click(await screen.findByText("Add row"));
  const site = screen.getByRole("combobox", { name: "Site for this entry" });
  expect(screen.getByLabelText("UHID").placeholder).toBe("Choose the site first");
  fireEvent.change(site, { target: { value: "PGIMER" } });
  expect(screen.getByLabelText("UHID").placeholder).toBe("12-digit UHID");
  fireEvent.change(screen.getByLabelText("UHID"), { target: { value: "2016abc12345" } });
  expect(screen.getByLabelText("UHID").value).toBe("201612345");
  expect(screen.getByText("Must be exactly 12 digits")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Date of enrollment"), { target: { value: "2026-12-02" } });
  fireEvent.click(screen.getByText("Save"));
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(site, { target: { value: "AMC" } });
  fireEvent.change(screen.getByLabelText("UHID"), { target: { value: "45/2026" } });
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() => expect(api.post).toHaveBeenCalled());
  expect(api.post.mock.calls[0][1]).toMatchObject({ site_name: "AMC", uhid: "45/2026" });
});
