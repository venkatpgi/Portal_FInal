import { withClearedFields } from "./formBClearedFields";

test("lists only answers the server holds that are now empty", () => {
  const out = withClearedFields(
    { spo2_5min: null, transfusion_method: null, birth_weight: 1200, cord_ph: null },
    { spo2_5min: 50, transfusion_method: "Milking", birth_weight: 1100, cord_ph: null },
  );
  expect(out.cleared_fields.sort()).toEqual(["spo2_5min", "transfusion_method"]);
});

test("never clears ids or the in-error answer; nothing without a record", () => {
  const p = { enrollment_id: null, blender_activated: null, spo2_5min: null };
  expect(withClearedFields(p, { enrollment_id: "01-A-001", blender_activated: true }).cleared_fields).toBeUndefined();
  expect(withClearedFields(p, null)).toBe(p);
});
