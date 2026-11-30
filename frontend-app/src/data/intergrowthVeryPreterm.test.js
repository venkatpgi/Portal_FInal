import {
  IG_VP_MAX_GEST_DAYS,
  IG_VP_MIN_GEST_DAYS,
  calculateVeryPretermBirthWeightCentile,
  classifyBirthWeightCentile,
  erf,
  gestationalAgeToDays,
  isLegacyBracketCentileFieldValue,
  isSupportedVeryPretermGestationalAge,
  igVpnsLms,
  standardNormalCdf,
  zScoreFromLms,
} from "./intergrowthVeryPretermCalc";

describe("gestational age", () => {
  test("completed weeks + days to total days", () => {
    expect(gestationalAgeToDays(28, 1)).toBe(197);
    expect(gestationalAgeToDays(24, 0)).toBe(IG_VP_MIN_GEST_DAYS);
    expect(gestationalAgeToDays(32, 6)).toBe(IG_VP_MAX_GEST_DAYS);
  });

  test("supported range boundaries", () => {
    expect(isSupportedVeryPretermGestationalAge(24, 0)).toBe(true);
    expect(isSupportedVeryPretermGestationalAge(32, 6)).toBe(true);
    expect(isSupportedVeryPretermGestationalAge(23, 6)).toBe(false);
    expect(isSupportedVeryPretermGestationalAge(33, 0)).toBe(false);
  });
});

describe("normal CDF", () => {
  test("symmetry at 0", () => {
    expect(standardNormalCdf(0)).toBeCloseTo(0.5, 6);
    expect(standardNormalCdf(1)).toBeCloseTo(1 - standardNormalCdf(-1), 8);
  });

  test("erf matches known value", () => {
    expect(erf(1)).toBeCloseTo(0.8427007929497149, 6);
  });
});

describe("VPNS LMS / z-score", () => {
  test("L=0 LMS for male 28+1", () => {
    const lms = igVpnsLms(197, "Male");
    expect(lms.L).toBe(0);
    expect(lms.M).toBeCloseTo(1.092, 3);
    expect(lms.S).toBeCloseTo(0.19319, 4);
  });

  test("official manual-entry test case: 1250 g, male, 28+1", () => {
    const r = calculateVeryPretermBirthWeightCentile({
      weightGrams: 1250,
      weeks: 28,
      days: 1,
      sex: "Male",
    });
    expect(r).not.toBeNull();
    expect(r.zScore).toBeCloseTo(0.699, 2);
    expect(r.centile).toBeCloseTo(75.77, 1);
    expect(r.centileFormatted).toBe("75.77");
    expect(r.classification).toBe("AGA");
  });

  test("female differs from male at same GA", () => {
    const m = calculateVeryPretermBirthWeightCentile({
      weightGrams: 1000,
      weeks: 27,
      days: 0,
      sex: "Male",
    });
    const f = calculateVeryPretermBirthWeightCentile({
      weightGrams: 1000,
      weeks: 27,
      days: 0,
      sex: "Female",
    });
    expect(m.centile).not.toBeCloseTo(f.centile, 0);
  });

  test("SGA / LGA thresholds", () => {
    expect(classifyBirthWeightCentile(9.99)).toBe("SGA");
    expect(classifyBirthWeightCentile(10)).toBe("AGA");
    expect(classifyBirthWeightCentile(90)).toBe("AGA");
    expect(classifyBirthWeightCentile(90.01)).toBe("LGA");
  });

  test("legacy bracket field values are detected", () => {
    expect(isLegacyBracketCentileFieldValue("<3rd centile")).toBe(true);
    expect(isLegacyBracketCentileFieldValue("10")).toBe(true);
    expect(isLegacyBracketCentileFieldValue("97.26")).toBe(false);
    expect(isLegacyBracketCentileFieldValue("75.77")).toBe(false);
  });

  test("out of range returns null", () => {
    expect(
      calculateVeryPretermBirthWeightCentile({
        weightGrams: 1000,
        weeks: 33,
        days: 0,
        sex: "Male",
      }),
    ).toBeNull();
  });

  test("zScoreFromLms L=0 matches log form", () => {
    const lms = { L: 0, M: 1.0, S: 0.2 };
    expect(zScoreFromLms(1100, lms)).toBeCloseTo(Math.log(1.1) / 0.2, 8);
  });
});