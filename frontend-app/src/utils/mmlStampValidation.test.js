import { birthMoment } from "./dayOfLife";
import { buildMmlStampTimeWarnings } from "./mmlStampValidation";

test("manual PDA row before birth is flagged", () => {
  const birth = birthMoment("2026-12-01", "12:38");
  const entries = {
    cv_d: [
      {
        id: "1",
        date: "2026-12-01",
        time: "06:52",
        pda_agent: ["Ibu"],
        pda_dose: "60",
        stopped: true,
      },
      { id: "draft" },
    ],
  };
  const warn = buildMmlStampTimeWarnings(entries, {
    birth,
    dobYmd: "2026-12-01",
    tobHm: "12:38",
    sheetDate: "2026-12-01",
    blockKeys: ["cv_d"],
  });
  expect(warn["cv_d.0.time"]).toMatch(/before birth/i);
});

test("open draft row is skipped", () => {
  const entries = {
    cv_d: [{ id: "draft", date: "2026-12-01", time: "06:00" }],
  };
  const warn = buildMmlStampTimeWarnings(entries, {
    birth: birthMoment("2026-12-01", "12:38"),
    dobYmd: "2026-12-01",
    tobHm: "12:38",
    sheetDate: "2026-12-01",
    blockKeys: ["cv_d"],
  });
  expect(Object.keys(warn)).toHaveLength(0);
});

test("afternoon on an older sheet is not outside the window in any section", () => {
  const now = new Date(2026, 11, 3, 15, 30);
  const birth = birthMoment("2026-11-20", "10:00");
  for (const block of ["cv_b", "cv_c", "resp_b", "resp_d", "met_b", "gi_b", "neuro_a", "heme_a"]) {
    const entries = {
      [block]: [{
        id: "1",
        date: "2026-12-03",
        time: "15:29",
        fluid_bolus_given: "10",
        vasoactive_drugs: ["Dopamine"],
        ph: "7.3",
        postnatal_steroids: ["Hydrocortisone"],
        alp: "100",
        direct_bilirubin: "1",
        ventriculomegaly_severity: "Mild",
        transfusion_products: ["PRBC"],
      }],
    };
    const warn = buildMmlStampTimeWarnings(entries, {
      birth,
      dobYmd: "2026-11-20",
      tobHm: "10:00",
      sheetDate: "2026-12-01",
      now,
      blockKeys: [block],
    });
    expect(warn[`${block}.0.time`] || "").toBe("");
  }
});

test("afternoon on an older sheet is not outside the window when the stamp still says today", () => {
  const entries = {
    neuro_a: [{
      id: "1",
      date: "2026-12-03",
      time: "15:29",
      ventriculomegaly_severity: "Mild",
      vi: "20",
      ahw: "20",
    }],
  };
  const warn = buildMmlStampTimeWarnings(entries, {
    birth: birthMoment("2026-11-20", "10:00"),
    dobYmd: "2026-11-20",
    tobHm: "10:00",
    sheetDate: "2026-12-01",
    now: new Date(2026, 11, 3, 15, 30),
    blockKeys: ["neuro_a"],
  });
  expect(warn["neuro_a.0.time"] || "").toBe("");
});

test("8:00 AM on the 2 Dec sheet is not blocked when the stored date is still today", () => {
  const entries = {
    resp_a_hourly: [{
      id: "hour-8",
      date: "2026-12-03",
      time: "08:00",
      slot_time: "08:00",
      respiratory_modes: ["NC", "HFNC"],
      max_map_cpap: "10",
      max_fio2: "25",
    }],
  };
  const warn = buildMmlStampTimeWarnings(entries, {
    birth: birthMoment("2026-12-01", "13:12"),
    dobYmd: "2026-12-01",
    tobHm: "13:12",
    sheetDate: "2026-12-02",
    now: new Date(2026, 11, 3, 15, 58),
    blockKeys: ["resp_a_hourly"],
  });
  expect(warn["resp_a_hourly.0.time"] || "").toBe("");
});