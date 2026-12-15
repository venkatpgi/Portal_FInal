/* Form F scans lost / blank for 01-B-001 and 01-B-006 (2026-12-15).
   Every save sends the page's whole scan list, which replaces the saved one.
   A page without the saved scans must not save; scans are saved as soon as
   they are entered; each save carries the version the page loaded. */
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import FormF from "./FormF";
import api from "./api/axios";

jest.mock("./api/axios", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));
const mockNavigate = jest.fn();
jest.mock("react-router-dom", () => ({
  useParams: () => ({ enrollmentId: "01-B-001" }),
  useNavigate: () => mockNavigate,
}), { virtual: true });
jest.mock("./context/FormProgressContext", () => ({
  useFormProgress: () => ({ markFormCompleted: jest.fn(), unmarkFormCompleted: jest.fn() }),
}));
jest.mock("./context/AuthContext", () => ({ useAuth: () => ({ user: { name: "Site Scientist" } }) }));
jest.mock("./components/PortalDateInput", () => ({
  __esModule: true,
  default: ({ value, onChange }) => (
    <input aria-label="scan date" value={value || ""} onChange={(e) => onChange({ target: { value: e.target.value } })} />
  ),
}));

const SAVED = {
  enrollment_id: "01-B-001", submission_status: "draft", updated_at: "2026-12-01T10:00:00.123456",
  scan_entries: [
    { _id: 1, scanNumber: 1, scanDate: "2026-10-24", ivhGradeRight: "II", ivhGradeLeft: "I", cpvlGradeRight: "None", cpvlGradeLeft: "None" },
    { _id: 2, scanNumber: 2, scanDate: "2026-11-14", ivhGradeRight: "I", ivhGradeLeft: "None", cpvlGradeRight: "I", cpvlGradeLeft: "I" },
  ],
};
const BIRTH = { date_of_birth: "2026-10-17", gestation_weeks: 29, gestation_days: 3, birth_weight: 1020 };

function serve({ formH }) {
  api.get.mockImplementation((url) => {
    if (url.startsWith("/birth-resuscitation/")) return Promise.resolve({ data: BIRTH });
    if (url.endsWith("/helper2-neuro-flags")) return Promise.resolve({ data: { ivh_flagged: "Yes", cpvl_flagged: "Yes" } });
    if (url === "/form-h/01-B-001") return formH();
    return Promise.reject({ response: { status: 404 } });
  });
  api.post.mockReset().mockResolvedValue({ data: { updated_at: "2026-12-15T10:00:00" } });
  api.put.mockReset().mockResolvedValue({ data: { updated_at: "2026-12-15T10:00:00" } });
  mockNavigate.mockReset();
}

const renderF = () => render(<FormF />);

const saves = () => [...api.post.mock.calls, ...api.put.mock.calls].map(([, p]) => p);

async function addScan(date) {
  fireEvent.click((await screen.findAllByRole("button", { name: /Record First Scan|Add Scan/ }))[0]);
  fireEvent.change(screen.getAllByLabelText("scan date").at(-1), { target: { value: date } });
  fireEvent.click(screen.getByRole("button", { name: /Save Scan/ }));
}

test("load fails: no scan list shown as 'none recorded', nothing saves, Back leaves without saving, Retry reloads", async () => {
  let fail = true;
  serve({ formH: () => (fail ? Promise.reject({ response: { status: 500 } }) : Promise.resolve({ data: SAVED })) });
  renderF();
  await screen.findByText(/Saved scans could not be loaded/);
  expect(screen.queryByText(/No cranial ultrasound scans recorded yet/)).toBeNull();
  expect(screen.queryByRole("button", { name: /Record First Scan/ })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
  fireEvent.click(screen.getByRole("button", { name: /Metab/ }));
  await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  expect(saves()).toEqual([]);

  fail = false;
  fireEvent.click(screen.getByRole("button", { name: /Retry/ }));
  expect((await screen.findAllByText("24/10/2026")).length).toBeGreaterThan(0);
});

test("Save pressed while the scans are still loading does not save", async () => {
  let release;
  serve({ formH: () => new Promise((r) => { release = r; }) });
  renderF();
  fireEvent.click(await screen.findByRole("button", { name: /^Save$/ }));
  await screen.findByText(/still loading/);
  expect(saves()).toEqual([]);
  release({ data: SAVED });
  expect((await screen.findAllByText("24/10/2026")).length).toBeGreaterThan(0);
});

test("Back / Form G with nothing changed do not save", async () => {
  serve({ formH: () => Promise.resolve({ data: SAVED }) });
  renderF();
  await screen.findAllByText("24/10/2026");
  fireEvent.click(screen.getByRole("button", { name: /Form G/ }));
  await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/form-g/01-B-001"));
  expect(saves()).toEqual([]);
});

test("'Save Scan' saves straight away, with the loaded version; the next save uses the new one", async () => {
  serve({ formH: () => Promise.reject({ response: { status: 404 } }) });
  renderF();
  await addScan("2026-10-24");
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  expect(api.post.mock.calls[0][1].scan_entries).toHaveLength(1);
  expect(api.post.mock.calls[0][1].base_updated_at).toBeNull();

  await addScan("2026-11-14");
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
  expect(api.put.mock.calls[0][1].scan_entries).toHaveLength(2);
  expect(api.put.mock.calls[0][1].base_updated_at).toBe("2026-12-15T10:00:00");
});

test("server refuses (409, changed elsewhere): page says the scan is not saved and Back stays", async () => {
  serve({ formH: () => Promise.resolve({ data: { ...SAVED, scan_entries: [] } }) });
  api.put.mockRejectedValue({ response: { status: 409, data: { detail: "Form F was changed on another screen. Reload the page." } } });
  renderF();
  await addScan("2026-12-10");
  await screen.findByText(/not saved/);
  expect(api.put.mock.calls[0][1].base_updated_at).toBe(SAVED.updated_at);
  fireEvent.click(screen.getByRole("button", { name: /Metab/ }));
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
  expect(mockNavigate).not.toHaveBeenCalled();
});
