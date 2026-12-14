import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import DownloadPdfModal from "./DownloadPdfModal";
import api from "../api/axios";
import { downloadFormPdf } from "../pdf/downloadFormPdf";

jest.mock("../api/axios", () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock("../pdf/downloadFormPdf", () => ({ downloadFormPdf: jest.fn(() => Promise.resolve()) }));

const notFound = Object.assign(new Error("nf"), { response: { status: 404 } });

beforeEach(() => {
  api.get.mockReset();
  downloadFormPdf.mockClear();
  api.get.mockImplementation(async (url) => {
    if (url.startsWith("/screenings/by-screening-id/")) return { data: { screening_id: "01-0901", gestation_method: "LMP" } };
    if (url.startsWith("/pii/")) return { data: {} };
    if (url.startsWith("/birth-resuscitation/")) return { data: { enrollment_id: "01-D-901", baby_uid: "01-D-901-B1", birth_weight: 1120, delivery_mode: "Vaginal" } };
    if (url.startsWith("/postnatal-day1/")) return { data: { enrollment_id: "01-D-901", plastic_wrap: "Yes" } };
    throw notFound;
  });
});

const entry = { screening_id: "01-0901", enrollment_id: "01-D-901", site_name: "PGIMER" };

test("lists only filled forms and downloads the one picked", async () => {
  const onClose = jest.fn();
  render(<DownloadPdfModal entry={entry} onClose={onClose} />);
  expect(screen.getByText(/Checking which forms are filled/)).toBeTruthy();

  await screen.findByText("All filled forms");
  expect(screen.getByText("Form A — Screening")).toBeTruthy();
  expect(screen.getByText("Form B — Birth and resuscitation")).toBeTruthy();
  expect(screen.getByText("Form D — Postnatal day 1")).toBeTruthy();
  expect(screen.queryByText("Form C — Maternal details")).toBeNull();
  expect(screen.getByText("3 forms in one file")).toBeTruthy();

  fireEvent.click(screen.getByLabelText(/Form D — Postnatal day 1/));
  fireEvent.click(screen.getByRole("button", { name: /Download PDF/ }));
  await waitFor(() => expect(downloadFormPdf).toHaveBeenCalledTimes(1));
  const [meta, forms] = downloadFormPdf.mock.calls[0];
  expect(forms.map((f) => f.key)).toEqual(["form_d"]);
  expect(meta).toMatchObject({ enrollmentId: "01-D-901", babyUid: "01-D-901-B1", screeningId: "01-0901" });
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

test("all filled forms is the default", async () => {
  render(<DownloadPdfModal entry={entry} onClose={() => {}} />);
  await screen.findByText("All filled forms");
  fireEvent.click(screen.getByRole("button", { name: /Download PDF/ }));
  await waitFor(() => expect(downloadFormPdf).toHaveBeenCalledTimes(1));
  expect(downloadFormPdf.mock.calls[0][1].map((f) => f.key)).toEqual(["form_a", "form_b", "form_d"]);
});

test("nothing filled: says so and download is off", async () => {
  api.get.mockImplementation(async () => { throw notFound; });
  render(<DownloadPdfModal entry={entry} onClose={() => {}} />);
  await screen.findByText(/No form has saved answers yet/);
  expect(screen.getByRole("button", { name: /Download PDF/ }).disabled).toBe(true);
});
