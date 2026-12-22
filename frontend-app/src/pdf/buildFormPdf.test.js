import {
  buildFormPdfDefinition, filledByOf, formatScalar, pdfFileName, pdfText,
  fieldLabel, labelText, sectionsForRecord, splitQuestion, valueNode, weekGrid,
  tickChoices, formBadge, readingsText, rangeFlag, lastSavedOf, weekWidths,
} from "./buildFormPdf";
import { dayOfLife, pmaText } from "./formPdfManual";
import { hasAnswers, loadFilledForms, patientDetails, PDF_FORMS } from "./formPdfCatalog";

const text = (node) => JSON.stringify(node);
// every block, including those kept together in an unbreakable stack
const allBlocks = (content) => content.flatMap((n) => (n.stack ? [n, ...allBlocks(n.stack)] : [n]));

describe("splitQuestion", () => {
  test.each([
    ["5 (a) Weeks", "5 (a)", "Weeks"],
    ["11 (a)(i) LUS score (1–18)", "11 (a)(i)", "LUS score (1–18)"],
    ["12. Early / DR-CPAP", "12", "Early / DR-CPAP"],
    ["1 (b). Days", "1 (b)", "Days"],
    ["Completed by", "", "Completed by"],
  ])("%s", (label, q, rest) => {
    expect(splitQuestion(label)).toEqual({ q, label: rest });
  });
});

describe("formatScalar", () => {
  test("booleans, dates and wall-clock date-times", () => {
    expect(formatScalar(true)).toBe("Yes");
    expect(formatScalar(false)).toBe("No");
    expect(formatScalar("2026-12-02")).toBe("02/12/2026");
    expect(formatScalar("2026-12-02T10:35:00")).toBe("02/12/2026 10:35");
  });
  test("coded options print in words", () => {
    expect(formatScalar("AGA")).toBe("Appropriate for gestational age");
    expect(formatScalar("OD")).toBe("Once a day");
  });
  test("pdfText drops subscripts and icon glyphs", () => {
    expect(pdfText("FiO₂ ")).toBe("FiO2");
  });
});

describe("sectionsForRecord (Form D)", () => {
  const data = {
    id: 7,
    enrollment_id: "01-D-901",
    plastic_wrap: "Yes",
    et_intubation: "No",
    surfactant_required: "Yes",
    surfactant_method: "LISA",
    lus_score: "",            // not answered: left out
    caffeine: null,           // not answered: left out
    created_at: "2026-12-02T10:00:00",
    mystery_new_field: "kept",
  };
  const sections = sectionsForRecord("form_d", data);
  const rows = sections.flatMap((s) => s.rows);

  test("answered questions keep their CRF number, in screen order", () => {
    const qs = rows.map((r) => r.q).filter(Boolean);
    expect(qs).toEqual(["1", "8", "9", "11", "11 (g)"]);
    expect(rows.find((r) => r.q === "8").label).toBe("Plastic wrap / bag at birth");
  });

  test("empty answers and empty sections are left out", () => {
    expect(rows.some((r) => /LUS score/.test(r.label))).toBe(false);
    expect(sections.map((s) => s.title)).not.toContain("D4 · Early Respiratory Support");
  });

  test("numbers print with the screen's unit; question 2 keeps its number", () => {
    const r = sectionsForRecord("form_d", { cpap_cm: 6, annual_number: "2026/0901" }).flatMap((s) => s.rows);
    expect(r.find((x) => x.q === "11 (b)").node.text).toBe("6 cmH2O");
    expect(r.find((x) => x.q === "2")).toMatchObject({ label: "Annual number" });
  });

  test("caffeine doses per kg are worked out as on screen, in order", () => {
    const r = sectionsForRecord("form_d", {
      birth_weight: 1120, date_of_birth: "2026-12-01", caffeine: "Yes",
      caffeine_loading_abs: 22.4, caffeine_date: "2026-12-01", caffeine_maint_abs: 5.6,
      completed_by: "Dr Test", completion_date: "2026-12-02",
    });
    const rows = r.flatMap((s) => s.rows);
    expect(rows.find((x) => x.q === "16 (c)").text).toBe("20.00 mg/kg");
    expect(rows.find((x) => x.q === "16 (f)").text).toBe("5.00 mg/kg");
    const qs = rows.map((x) => x.q);
    expect(qs.indexOf("16 (c)")).toBeLessThan(qs.indexOf("16 (d)"));
    expect(r.map((s) => s.title)).not.toContain("Form completion");
  });

  test("unknown saved fields still print, bookkeeping does not", () => {
    const other = sections.find((s) => s.title === "Other recorded answers");
    expect(other.rows.map((r) => r.label)).toEqual(["Mystery new field"]);
  });

  test("choice questions name the chosen option, in bold black (prints in black and white)", () => {
    const method = rows.find((r) => r.q === "11 (g)");
    expect(method.node).toEqual({ text: "LISA", bold: true, color: "#111827" });
    expect(text(method.node)).not.toContain("InSurE");
    expect(method.text).toBe("LISA");
  });
});

describe("whole document", () => {
  const meta = { siteName: "Site 01", enrollmentId: "01-D-901", babyUid: "01-D-901-B1", screeningId: "01-0901", printedOn: "08/12/2026" };
  const formD = PDF_FORMS.find((f) => f.key === "form_d");
  const formB = PDF_FORMS.find((f) => f.key === "form_b");

  // pdfmake marks where it placed a node; tests stand in for that
  const placeMarkers = (doc, pages) => {
    const found = [];
    const walk = (n) => {
      if (!n || typeof n !== "object") return;
      if (n.text === "PORTAL Trial · Case record form") found.push(n);
      Object.values(n).forEach(walk);
    };
    walk(doc.content);
    found.forEach((m, i) => { m.positions = [{ pageNumber: pages[i] }]; });
    return found.length;
  };

  test("each form starts on a new page with its full header and framed sections", () => {
    const doc = buildFormPdfDefinition(meta, [
      { ...formB, records: [{ data: { birth_weight: 1120 } }] },
      { ...formD, records: [{ heading: "Postnatal day 1", data: { plastic_wrap: "Yes", completed_by: "Dr Test", designation: "Resident", date: "2026-12-02" } }] },
    ]);
    // a file of more than one form opens with a cover; each form then starts on a new page
    expect(text(doc.content.slice(0, 6))).toContain("Forms in this file");
    const headers = doc.content.filter((n) => n.stack && text(n).includes("PORTAL Trial"));
    expect(headers).toHaveLength(2);
    expect(headers.map((h) => h.pageBreak)).toEqual(["before", "before"]);
    expect(text(headers[1])).toContain("Postnatal day 1");
    expect(text(headers[1])).toContain("01-D-901-B1");
    const titles = allBlocks(doc.content).filter((n) => n.headlineLevel === 1).map((n) => n.columns[1].text);
    expect(titles).toContain("D2 · Golden hour");
    // six columns: two short questions can share a row
    const qa = allBlocks(doc.content).find((n) => n.table && n.table.widths && n.table.widths.length === 6);
    expect(qa.table.widths).toHaveLength(6);
    expect(doc.pageSize).toBe("A4");
    expect(text(doc.content)).toContain("Dr Test (Resident)");
  });

  test("a form's later pages get one slim header line; its first page none", () => {
    const doc = buildFormPdfDefinition(meta, [
      { ...formB, records: [{ data: { birth_weight: 1120 } }] },
      { ...formD, records: [{ heading: "Postnatal day 1", data: { plastic_wrap: "Yes" } }] },
    ]);
    // cover on page 1, Form B from page 2, Form D from page 4
    expect(placeMarkers(doc, [1, 2, 4])).toBe(3);
    expect(doc.header(1)).toEqual({ text: "" });
    expect(doc.header(2)).toEqual({ text: "" });
    expect(doc.header(4)).toEqual({ text: "" });
    const slim = text(doc.header(3));
    expect(slim).toContain("01-D-901 · 01-D-901-B1");
    expect(slim).toContain(`${formB.name} · continued`);
    expect(text(doc.header(5))).toContain("Postnatal day 1");
    expect(doc.footer(5, 6).stack[1].columns[0].text).toContain("01-D-901 · Form D");
    expect(doc.footer(3, 6).stack[1].columns[1].text).toBe("Confidential — contains patient details");
    expect(doc.footer(3, 6).stack[1].columns[2].text).toBe("Page 3 of 6");
    // the cover's page numbers, once the pages are laid out
    expect(doc.formStartPages()).toEqual([2, 4]);
  });

  test("file names", () => {
    expect(pdfFileName(meta, [formD])).toBe("01-D-901 Form D.pdf");
    expect(pdfFileName(meta, [PDF_FORMS.find((f) => f.key === "vs6_1")])).toBe("01-D-901 Helper 2.pdf");
    expect(pdfFileName(meta, [formB, formD])).toBe("01-D-901 all forms.pdf");
  });

  test("filled by falls back across forms' own field names", () => {
    expect(filledByOf({ screened_by: "Nurse A", screening_datetime: "2026-12-01T09:00" })).toEqual({ who: "Nurse A", role: "", when: "01/12/2026" });
  });
});

describe("which forms are filled", () => {
  test("an autosave shell with only identifiers is not filled", () => {
    expect(hasAnswers({ enrollment_id: "01-D-901", baby_uid: "X", created_at: "2026-12-01" })).toBe(false);
    expect(hasAnswers({ enrollment_id: "01-D-901", plastic_wrap: "No" })).toBe(true);
    expect(hasAnswers({ enrollment_id: "01-D-901", surfactant_required: false })).toBe(true);
  });

  test("loadFilledForms lists only forms with answers and only uses GET", async () => {
    const notFound = Object.assign(new Error("nf"), { response: { status: 404 } });
    const api = {
      get: jest.fn(async (url) => {
        if (url.startsWith("/screenings/by-screening-id/")) return { data: { screening_id: "01-0901", gestation_method: "LMP" } };
        if (url.startsWith("/pii/")) return { data: {} };
        if (url.startsWith("/postnatal-day1/")) return { data: { enrollment_id: "01-D-901", plastic_wrap: "Yes" } };
        if (url.startsWith("/nicu-admission/")) return { data: { enrollment_id: "01-D-901", baby_uid: "X" } }; // shell
        if (url.startsWith("/resp-cv-neuro/") && url.endsWith("/summary")) return { data: [{ nicu_day: 2 }, { nicu_day: 1 }] };
        if (url.startsWith("/resp-cv-neuro/")) return { data: { nicu_day: Number(url.split("/").pop()), supp_o2: "Yes" } };
        if (url.startsWith("/fio2-auc/") || url.startsWith("/sae-report/") || url.startsWith("/external-hospital-assessment/")) return { data: [] };
        throw notFound;
      }),
    };
    const res = await loadFilledForms(api, { screeningId: "01-0901", enrollmentId: "01-D-901" });
    expect(res.failed).toEqual([]);
    expect(res.filled.map((f) => f.key)).toEqual(["form_a", "form_d", "vs6_1"]);
    expect(res.filled[2].records.map((r) => r.heading)).toEqual(["NICU day 1", "NICU day 2"]);
    expect(Object.keys(api).filter((k) => k !== "get")).toEqual([]);
  });

  test("a baby not yet enrolled only offers Form A", async () => {
    const api = { get: jest.fn(async () => ({ data: { screening_id: "01-0902", gestation_method: "LMP" } })) };
    const res = await loadFilledForms(api, { screeningId: "01-0902", enrollmentId: null });
    expect(res.filled.map((f) => f.key)).toEqual(["form_a"]);
  });
});

describe("plain labels", () => {
  test("sentence case, shortened words spelled out, acronyms and names kept", () => {
    expect(labelText("Method Of Admn")).toBe("Method of administration");
    expect(labelText("ANC Visits")).toBe("Antenatal care visits");
    expect(labelText("NEC Suspected")).toBe("NEC suspected");
    expect(labelText("C2 Cont. · Antenatal Treatment")).toBe("C2 Cont. · Antenatal treatment");
    expect(labelText("Max PMA At Discharge")).toBe("Maximum postmenstrual age at discharge");
    expect(labelText("No. of episodes")).toBe("Number of episodes");
    expect(labelText("Apgar Score At 5 min")).toBe("Apgar score at 5 min");
    expect(labelText("FiO2 From Form D")).toBe("FiO2 from Form D");
    expect(labelText("Duration (hrs)")).toBe("Duration (hours)");
  });
});

describe("hand-written lists", () => {
  test("day of life and age count the day of birth as day 1", () => {
    expect(dayOfLife("2026-12-03", "2026-12-01")).toBe(3);
    expect(pmaText(28, 5, 3)).toBe("29+0 weeks");
  });

  test("Form F works out the worst grade with its date, day of life and age", () => {
    const data = {
      scan_entries: [
        { scanDate: "2026-12-07", ivhGradeRight: "I", ivhGradeLeft: "None", sonographer: "Dr Scan" },
        { scanDate: "2026-12-03", ivhGradeRight: "II", ivhGradeLeft: "None", sonographer: "Dr Scan" },
      ],
      phvd: "No",
    };
    const ctx = { birth: { date_of_birth: "2026-12-01", gestation_weeks: 28, gestation_days: 5 } };
    const secs = sectionsForRecord("form_f", data, { ctx });
    const grid = secs.flatMap((s) => s.rows).find((r) => r.grid).grid;
    expect(grid.rows.map((r) => r[1])).toEqual(["03/12/2026", "07/12/2026"]);
    expect(grid.header).toContain("Day of life");
    const rows = secs.flatMap((s) => s.rows).filter((r) => !r.grid);
    const byQ = Object.fromEntries(rows.map((r) => [r.q, r]));
    expect(byQ["1 (a)"].node.text).toBe("03/12/2026");
    expect(byQ["1 (b)"].node.text).toBe("Day 3");
    expect(byQ["1 (c)"].node.text).toBe("29+0 weeks");
    expect(byQ["2"]).toBeTruthy(); // left: "None" is still an answer
    expect(byQ["2 (a)"]).toBeUndefined();
    expect(secs.find((s) => s.title === "Other recorded answers")).toBeUndefined();
  });

  test("daily monitoring readings print as tables, the repeated day columns do not", () => {
    const data = {
      enrollment_id: "01-D-901", record_date: "2026-12-02", nicu_day: 2,
      sbp: 50, max_fio2: 30,
      entries_json: JSON.stringify({
        cv_a: [{ id: "a", slot_time: "08:00", sbp: 50, dbp: 30, map_value: 37 }],
        resp_a: [{ id: "b", time_range: "08:00–12:00", respiratory_modes: ["CPAP"], max_fio2: 30, odd_extra: "x" }],
      }),
    };
    const secs = sectionsForRecord("minimal_monitoring", data);
    const grids = secs.flatMap((s) => s.rows).filter((r) => r.grid).map((r) => r.grid);
    expect(grids.map((g) => g.caption)).toEqual(["5.1.A Blood pressure", "5.2.A Respiratory support"]);
    expect(grids[0].rows[0]).toEqual(["08:00", "50 mm Hg", "30 mm Hg", "37 mm Hg"]);
    expect(grids[1].header).toContain("Odd extra");
    expect(secs.flatMap((s) => s.rows).some((r) => r.label === "Systolic blood pressure")).toBe(false);
  });

  test("a whole document with a table of entries still builds", () => {
    const doc = buildFormPdfDefinition({ enrollmentId: "01-D-901" }, [
      { key: "sae_list", letter: "SAE", name: "Serious adverse events list", records: [{ data: { rows: [{ sae: "Sepsis", start_date: "2026-12-04" }], completed_by: "Dr Test" } }] },
    ]);
    const entries = allBlocks(doc.content).find((n) => n.table && n.table.body.flat().some((c) => c.text === "Sepsis"));
    expect(entries).toBeTruthy();
    // the short completion table and the sign-off are kept on one page
    const last = doc.content[doc.content.length - 1];
    expect(last.unbreakable).toBe(true);
    expect(text(last)).toContain("Dr Test");
    expect(text(last)).toContain("Site PI (signature and name)");
  });
});

describe("helper forms as a week grid", () => {
  const helper = PDF_FORMS.find((f) => f.key === "vs6_1");
  const day = (n, extra = {}) => ({ day: n, data: { nicu_day: n, respiratory_support: "Yes", max_fio2: 30 + n, ...extra } });

  test("days become columns, questions rows, missing answers a dash", () => {
    const grid = weekGrid("vs6_1", [day(1), day(2, { caffeine: "Yes" })], { birthDate: "2026-12-01" }, { extraSkip: ["nicu_day", "day_date"] });
    expect(grid.days.map((d) => d.date)).toEqual(["01/12", "02/12"]);
    const fio2 = grid.rows.find((r) => /FiO2/.test(r.label));
    expect(fio2.label).toMatch(/\(%\)$/);
    expect(fio2.cells).toEqual(["31", "32"]);
    const caffeine = grid.rows.find((r) => /Caffeine/i.test(r.label));
    expect(caffeine.cells).toEqual(["", "Yes"]); // drawn as "—"
    expect(grid.rows.map((r) => r.section)[0]).toBe("Respiratory");
  });

  test("the grid fits the page whatever the answers: day columns have fixed widths", () => {
    const PAGE = 595.28 - 72;
    for (const n of [1, 3, 7]) {
      const w = weekWidths(n);
      expect(w).toHaveLength(n + 2);
      expect(w.every((x) => typeof x === "number" && x > 0)).toBe(true);
      expect(w.reduce((a, b) => a + b, 0) + (n + 2) * 2 * 5).toBeCloseTo(PAGE, 6);
    }
    const long = "potassium_readings_json_potassium_readings_json";
    const days = Array.from({ length: 7 }, (_, i) => day(i + 1, { remarks: long }));
    const doc = buildFormPdfDefinition({ enrollmentId: "01-D-901", birthDate: "2026-12-01" }, [{ ...helper, records: days }]);
    const grid = allBlocks(doc.content).find((n) => n.table && n.table.headerRows === 1 && n.table.widths.length === 9);
    expect(grid.table.widths).toEqual(weekWidths(7));
    expect(text(grid)).toContain(long);
  });

  test("seven days to a page, the rest continue on a new page", () => {
    const days = Array.from({ length: 9 }, (_, i) => day(i + 1));
    const doc = buildFormPdfDefinition({ enrollmentId: "01-D-901", birthDate: "2026-12-01" }, [{ ...helper, records: days }]);
    const headers = doc.content.filter((n) => text(n).includes("PORTAL Trial"));
    expect(headers).toHaveLength(2);
    expect(text(headers[0])).toContain("NICU days 1 to 7 of 9");
    expect(text(headers[1])).toContain("NICU days 8 to 9 of 9");
    expect(headers[1].pageBreak).toBe("before");
  });
});

describe("daily monitoring sheet in the catalog", () => {
  test("reads every sheet date with GET only, oldest first, empty days left out", async () => {
    const api = {
      get: jest.fn(async (url) => {
        if (url.endsWith("/sheet-dates")) return { data: { dates: [{ date: "2026-12-03" }, { date: "2026-12-02" }, { date: "2026-12-04" }] } };
        const date = url.split("/").pop();
        if (date === "2026-12-04") return { data: { enrollment_id: "01-D-901", record_date: date, entries_json: null, submission_status: "empty" } };
        return { data: { enrollment_id: "01-D-901", record_date: date, nicu_day: Number(date.slice(-1)) - 1, entries_json: JSON.stringify({ met_a: [{ glucose: 80 }] }) } };
      }),
    };
    const dms = PDF_FORMS.find((f) => f.key === "minimal_monitoring");
    const recs = (await dms.load(api, { enrollmentId: "01-D-901" })).filter((r) => hasAnswers(r.data));
    expect(recs.map((r) => r.heading)).toEqual(["02/12/2026 (NICU day 1)", "03/12/2026 (NICU day 2)"]);
    expect(api.get.mock.calls.every(([u]) => u.startsWith("/minimal-monitoring/01-D-901/"))).toBe(true);
  });
});

describe("patient banner", () => {
  test("birth details come from Form B", () => {
    const p = patientDetails([{ key: "form_b", records: [{ data: {
      baby_uid: "01-D-901-B1", date_of_birth: "2026-12-01", time_of_birth: "10:40:00",
      gestation_weeks: 28, gestation_days: 3, birth_weight: 1120, gender: "Female",
    } }] }]);
    expect(p).toMatchObject({ babyUid: "01-D-901-B1", birthDate: "2026-12-01", born: "01/12/2026 10:40", gestation: "28+3 weeks", birthWeight: "1,120 g", sex: "Female" });
  });
  test("nothing filled leaves the banner blank", () => {
    expect(patientDetails([])).toMatchObject({ born: "", gestation: "", birthWeight: "", sex: "" });
  });
});

describe("answers no question list names (seen on test baby 01-D-901)", () => {
  const sig = pngOf(300, 100);

  test("a signature saved as bare base64 prints as a picture", () => {
    expect(valueNode(sig).image).toMatch(/^data:image\/png;base64,iVBOR/);
  });

  test("saved field names print in words", () => {
    expect(fieldLabel("hiv")).toBe("HIV");
    expect(fieldLabel("edd")).toBe("Expected delivery date");
    expect(fieldLabel("maternal_tlc_high")).toBe("Maternal total leucocyte count high");
    expect(fieldLabel("nec_confirmed_stage")).toBe("NEC confirmed stage");
  });

  test("bookkeeping is left out", () => {
    const rows = sectionsForRecord("form_e", { override_reason: "Audit test", day1_date_set_by: "portal_admin", day1_date_set_at: "2026-12-07T04:50" })
      .flatMap((s) => s.rows);
    expect(rows).toHaveLength(0);
  });

  test("headings in capitals, lists without spaces, title-case options", () => {
    expect(labelText("H12 HOSPITAL COURSE SUMMARY")).toBe("H12 Hospital course summary");
    expect(labelText("INFECTION / GI / HEMATOLOGY")).toBe("Infection / GI / hematology");
    expect(formatScalar("NICU,Nursery")).toBe("NICU, Nursery");
    expect(formatScalar("1:10,000")).toBe("1:10,000");
    expect(formatScalar("Result Awaited")).toBe("Result awaited");
  });
});

describe("Form A names", () => {
  test("say whose name each part is", () => {
    const rows = sectionsForRecord("form_a", { mother_first_name: "Test", husband_first_name: "Test" }).flatMap((s) => s.rows);
    expect(rows.map((r) => [r.q, r.label])).toEqual([["9 (a)", "Mother's first name"], ["10 (a)", "Husband's first name"]]);
  });
});

describe("Form A signature, as View Entries shows it", () => {
  const sig = pngOf(300, 100);
  test("the older mobile field prints once, as the ICF signature, with its time", () => {
    const rows = sectionsForRecord("form_a", { consent_obtained_by_signature: sig, consent_datetime: "2026-12-07T09:47" }).flatMap((s) => s.rows);
    expect(rows.map((r) => r.label).slice(0, 2)).toEqual(["ICF signature (signed on tablet)", "Signed at"]);
    expect(rows.filter((r) => r.node.image)).toHaveLength(1);
    expect(rows[0].node.image).toBe(`data:image/png;base64,${sig}`);
    expect(rows[1].text).toBe("07/12/2026 09:47");
  });
  test("both fields saved: still one signature; a PI signature prints too", () => {
    const rows = sectionsForRecord("form_a", {
      consent_signature_image: `data:image/png;base64,${sig}`, consent_obtained_by_signature: sig, pi_signature_image: sig,
    }).flatMap((s) => s.rows);
    expect(rows.filter((r) => r.node.image)).toHaveLength(2);
    expect(rows.map((r) => r.label)).toContain("PI signature");
  });
});

describe("signature image", () => {
  const onePixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  test("every saved signature prints as a picture, in the box View Entries uses", () => {
    expect(valueNode(onePixel)).toEqual({ image: `data:image/png;base64,${onePixel}`, fit: [200, 70] });
    expect(valueNode(pngOf(300, 100)).fit).toEqual([200, 70]);
  });
});

describe("question numbers as the web forms show them", () => {
  const rowsOf = (key, data) => sectionsForRecord(key, data).flatMap((s) => s.rows);
  const numberOf = (rows, label) => (rows.find((r) => r.label.startsWith(label)) || {}).q;

  test("Form A: saved names go back to the screen's questions", () => {
    const rows = rowsOf("form_a", {
      gestation_weeks: 30, gestation_days: 2, expected_delivery_date: "2027-02-16",
      mother_contact: "9876500011", exclusion_present: false, exclusion_reasons: "Structural anomaly",
      major_structural_anomalies_if_yes: "Spina bifida", gestation_known: "Yes",
    });
    expect(numberOf(rows, "Weeks")).toBe("1 (a)");
    expect(numberOf(rows, "Days")).toBe("1 (b)");
    expect(numberOf(rows, "EDD")).toBe("2 (b)");
    expect(numberOf(rows, "Mobile number - primary")).toBe("13");
    expect(rows.find((r) => r.q === "15").text).toBe("Yes");
    expect(rows.find((r) => r.q === "15 (a)").text).toBe("Spina bifida");
    expect(rows.find((r) => r.q === "19").text).toBe("No");
    expect(rows.some((r) => /Gestation known|Exclusion/.test(r.label))).toBe(false);
  });

  test("Form B: time of birth, gestation, HR < 100 and the interventions table", () => {
    const rows = rowsOf("form_b", {
      date_of_birth: "2026-12-07", time_of_birth: "10:00:00", gestation_weeks: 31, gestation_days: 0,
      original_gestation_weeks: 30, original_gestation_days: 2, hr_above_100: false,
      interventions: { oxygen: { 1: "Y", 5: "Y" }, apgar: { 1: "5", 5: "7" } }, med_doses: 2,
    });
    expect(rows.find((r) => r.q === "11").text).toBe("10:00");
    expect(rows.find((r) => r.q === "13").text).toBe("30 weeks 2 days");
    expect(rows.find((r) => r.q === "21").text).toBe("Yes");
    // oxygen, CPAP and Apgar: one table, minutes across
    const table = rows.find((r) => r.grid && /Apgar/.test(r.grid.caption)).grid;
    expect(table.header).toEqual(["Question", "1 min", "5 min"]);
    expect(table.rows).toEqual([["39. Oxygen", "Yes", "Yes"], ["41. Apgar score", "5", "7"]]);
    expect(rows.some((r) => /Med doses/.test(r.label))).toBe(false);
  });

  test("Form C: obstetric score, medical disorders and infection rows", () => {
    const rows = rowsOf("form_c", {
      gravida: 1, parity: 0, hypothyroidism: true, asthma: false, pprom: "Yes", pprom_duration: 12,
      maternal_fever: "Yes", triple_i: "Yes", lmp: "2026-05-09",
    });
    expect(numberOf(rows, "Gravida")).toBe("7");
    expect(numberOf(rows, "Parity")).toBe("8");
    expect(numberOf(rows, "LMP")).toBe("15");
    expect(rows.find((r) => r.q === "20").text).toBe("Hypothyroidism");
    expect(numberOf(rows, "Preterm premature")).toBe("30");
    expect(numberOf(rows, "Duration")).toBe("30 (a)");
    expect(numberOf(rows, "Maternal fever")).toBe("32");
    expect(numberOf(rows, "Intrauterine")).toBe("37");
  });

  test("an other-specify box takes its question's number; a status stands in for the answer", () => {
    const b = rowsOf("form_b", { indication_for_delivery: ["Other"], indication_for_delivery_other: "Test reason" });
    expect(b.find((r) => r.text === "Test reason").q).toBe("18");
    const day = rowsOf("infect_gi_hema", { blood_culture_sent: true, blood_culture_status: "Result Awaited" });
    expect(day.find((r) => r.q === "1 (b)").text).toBe("Result awaited");
  });
});

describe("sign-off under every form", () => {
  test("download date, who filled it, the site scientist and the site PI, with room to sign", () => {
    const doc = buildFormPdfDefinition(
      { enrollmentId: "01-D-901", printedOn: "14/12/2026", piName: "Dr Test PI", scientistName: "Test Scientist" },
      [{ key: "form_e", letter: "E", name: "Form E — Admission", records: [{ data: { completed_by: "Geetika", designation: "Research Nurse", temp_dr: 36.5 } }] }],
    );
    const texts = JSON.stringify(doc.content);
    for (const t of ["Date of download", "14/12/2026", "Filled by (signature and name)", "Geetika (Research Nurse)",
      "Site scientist (signature and name)", "Test Scientist", "Site PI (signature and name)", "Dr Test PI"]) {
      expect(texts).toContain(t);
    }
    expect(texts).not.toContain("Checked by investigator");
  });
});

// The header of a PNG of the given size (enough to pass as a picture).
function pngOf(w, h) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b, 0);
  b.write("IHDR", 12, "binary");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b.toString("base64");
}

describe("print design", () => {
  test("a short list of options prints every option, the chosen one ticked", () => {
    expect(tickChoices({ options: ["Single", "Twins", "Triplets"] }, "Twins"))
      .toEqual([{ label: "Single", on: false }, { label: "Twins", on: true }, { label: "Triplets", on: false }]);
    // Yes/No saved as true/false, and a list saved as "NICU,Nursery"
    expect(tickChoices({ options: ["Yes", "No"] }, true)).toEqual([{ label: "Yes", on: true }, { label: "No", on: false }]);
    expect(tickChoices({}, false)).toEqual([{ label: "Yes", on: false }, { label: "No", on: true }]);
    expect(tickChoices({ options: ["NICU", "Nursery", "Ward"] }, "NICU,Nursery").filter((c) => c.on).map((c) => c.label)).toEqual(["NICU", "Nursery"]);
    // an answer that is not one of the options prints as text
    expect(tickChoices({ options: ["Yes", "No"] }, "Maybe")).toBeNull();
  });

  test("form badges", () => {
    expect(formBadge({ letter: "A" })).toBe("A");
    expect(formBadge({ letter: "Helper 3" })).toBe("H3");
    expect(formBadge({ letter: "SAE" })).toBe("SAE");
  });

  test("a daily log shows a day with no form as not filled", () => {
    const helper = PDF_FORMS.find((f) => f.key === "metab_renal_vasc_eye");
    const doc = buildFormPdfDefinition({ enrollmentId: "01-D-901" }, [
      { ...helper, records: [{ day: 1, data: { lowest_glucose: 44 } }, { day: 3, data: { lowest_glucose: 50 } }] },
    ]);
    const blocks = doc.content.flatMap((n) => (n.stack ? [n, ...n.stack] : [n]));
    const grid = blocks.find((n) => n.table && n.table.headerRows === 1 && n.table.widths.length === 5);
    expect(text(grid.table.body[0])).toContain("Day 2");
    expect(text(grid.table.body[0])).toContain("Not filled");
  });
});

describe("readings, limits and who saved", () => {
  test("readings print as value at time; the date only when it is not the column's day", () => {
    const raw = JSON.stringify([{ id: "a", date: "2026-12-07", time: "09:56", ph: 7.34 }, { id: "b", date: "2026-12-08", time: "01:10", ph: 7.1 }]);
    expect(readingsText(raw, "07/12")).toBe("7.34 at 09:56; 7.1 at 08/12 01:10");
    expect(readingsText("44", "07/12")).toBeNull();
  });

  test("values outside the screen's limits are flagged", () => {
    expect(rangeFlag("metab_renal_vasc_eye", "lowest_glucose", "44")).toBe("low");
    expect(rangeFlag("metab_renal_vasc_eye", "highest_glucose", 190)).toBe("high");
    expect(rangeFlag("metab_renal_vasc_eye", "sodium_value", "Result Awaited")).toBe("");
    expect(rangeFlag("metab_renal_vasc_eye", "ph_readings_json", JSON.stringify([{ date: "2026-12-07", time: "09:56", ph: 7.1 }]))).toBe("low");
    expect(rangeFlag("form_b", "lowest_glucose", "44")).toBe("");
  });

  test("last saved: who and when", () => {
    expect(lastSavedOf({ updated_by: "portal_admin", updated_at: "2026-12-07T09:53:27" })).toEqual({ by: "portal_admin", at: "07/12/2026 09:53" });
  });

  test("login names print as full names; an incomplete form lists its unanswered questions", () => {
    const formC = PDF_FORMS.find((f) => f.key === "form_c");
    const doc = buildFormPdfDefinition({ enrollmentId: "01-D-901", userNames: { portal_admin: "Harsh Narin" }, formStatus: { C: "in_progress" } }, [
      { ...formC, records: [{ data: { gravida: 2, updated_by: "portal_admin", updated_at: "2026-12-07T09:53:27" } }] },
    ]);
    const all = text(doc.content);
    expect(all).toContain("Last saved by Harsh Narin on 07/12/2026 09:53");
    expect(all).not.toContain("portal_admin");
    expect(all).toContain("Questions with no answer");
  });
});
