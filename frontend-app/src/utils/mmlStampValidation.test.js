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