import { formatTypedTime, finishTypedTime } from "./ModernTimeInput";

// PI 2026-12-08: time boxes take typing as well as the clock.
describe("formatTypedTime", () => {
  test("digits fill two per part with colons added", () => {
    expect(formatTypedTime("0930", 3)).toEqual({ text: "09:30", parts: null });
    expect(formatTypedTime("093015", 3)).toEqual({ text: "09:30:15", parts: [9, 30, 15] });
    expect(formatTypedTime("0930159", 3).text).toBe("09:30:15");
  });
  test("a colon after one digit pads it", () => {
    expect(formatTypedTime("9:5:", 3).text).toBe("09:05:");
    expect(formatTypedTime("9:05:07", 3).parts).toEqual([9, 5, 7]);
  });
  test("MM:SS has two parts", () => {
    expect(formatTypedTime("0230", 2)).toEqual({ text: "02:30", parts: [2, 30] });
    expect(formatTypedTime("2:3", 2)).toEqual({ text: "02:3", parts: null });
  });
  test("editing an existing value keeps its colons", () => {
    expect(formatTypedTime("10:00:0", 3)).toEqual({ text: "10:00:0", parts: null });
    expect(formatTypedTime("", 3)).toEqual({ text: "", parts: null });
  });
});

describe("finishTypedTime (Enter / leaving the box)", () => {
  test("pads a one-digit last part", () => {
    expect(finishTypedTime("9:52:7", 3, true)).toEqual([9, 52, 7]);
    expect(finishTypedTime("2:3", 2, false)).toEqual([2, 3]);
  });
  test("missing seconds are 00 in HH:MM:SS", () => {
    expect(finishTypedTime("0952", 3, true)).toEqual([9, 52, 0]);
    expect(finishTypedTime("9:5", 3, true)).toEqual([9, 5, 0]);
  });
  test("too little to be a time", () => {
    expect(finishTypedTime("09", 3, true)).toBeNull();
    expect(finishTypedTime("", 3, true)).toBeNull();
    expect(finishTypedTime("02", 2, false)).toBeNull();
  });
});
