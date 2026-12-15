/* Form K sends back the saved copy it loaded; with a failed load it sends
   "none", so the server refuses to overwrite a saved Form K (row_version.py). */
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import FormK from "./FormK";
import api from "./api/axios";

jest.mock("./api/axios", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));
jest.mock("react-router-dom", () => ({
  useParams: () => ({ enrollmentId: "01-B-001" }),
  useNavigate: () => jest.fn(),
  useLocation: () => ({ state: null }),
}), { virtual: true });
jest.mock("./context/PatientContext", () => ({ usePatient: () => ({ patientData: null }) }));
jest.mock("./context/FormProgressContext", () => ({
  useFormProgress: () => ({ markFormCompleted: jest.fn(), unmarkFormCompleted: jest.fn() }),
}));
jest.mock("./components/FormNavBar", () => ({
  __esModule: true,
  default: ({ onSave }) => <button type="button" onClick={() => onSave()}>Save Form K</button>,
}));

function serve(formK) {
  api.get.mockImplementation((url) => {
    if (url === "/form-k/01-B-001") return formK();
    return Promise.reject({ response: { status: 404 } });
  });
  api.post.mockReset().mockResolvedValue({ data: { enrollment_id: "01-B-001", row_version: "v2" } });
}

const sentVersion = () => api.post.mock.calls[0][2].headers["X-Row-Version"];

test("loaded Form K: save carries the loaded version", async () => {
  serve(() => Promise.resolve({ data: { enrollment_id: "01-B-001", row_version: "v1" } }));
  render(<FormK />);
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/form-k/01-B-001"));
  await new Promise((r) => setTimeout(r, 0));
  fireEvent.click(screen.getByRole("button", { name: "Save Form K" }));
  await waitFor(() => expect(api.post).toHaveBeenCalled());
  expect(sentVersion()).toBe("v1");
});

test("Form K failed to load: save says it holds no saved form", async () => {
  serve(() => Promise.reject({ response: { status: 500 } }));
  render(<FormK />);
  await waitFor(() => expect(api.get).toHaveBeenCalledWith("/form-k/01-B-001"));
  fireEvent.click(screen.getByRole("button", { name: "Save Form K" }));
  await waitFor(() => expect(api.post).toHaveBeenCalled());
  expect(sentVersion()).toBe("none");
});
