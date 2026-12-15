import { NO_SAVED_FORM, rowVersionOf, withRowVersion, noteSavedVersion, saveWithVersion } from "./rowVersion";

test("a page that has not loaded a saved form says so; a loaded one sends its version", () => {
  expect(rowVersionOf(null)).toBe(NO_SAVED_FORM);
  expect(rowVersionOf({ id: 1 })).toBe("unknown");
  expect(rowVersionOf({ row_version: "abc" })).toBe("abc");
  const ref = { current: "abc" };
  expect(withRowVersion(ref, { headers: { A: "1" } }).headers).toEqual({ A: "1", "X-Row-Version": "abc" });
  expect(withRowVersion({ current: null }).headers["X-Row-Version"]).toBe(NO_SAVED_FORM);
  noteSavedVersion(ref, { data: { row_version: "def" } });
  expect(ref.current).toBe("def");
});

test("saves from one page go one at a time, each with the version the previous returned", async () => {
  const ref = { current: "v1" };
  const sent = [];
  let n = 1;
  const send = (cfg) => {
    sent.push(cfg.headers["X-Row-Version"]);
    n += 1;
    return new Promise((r) => setTimeout(() => r({ data: { row_version: `v${n}` } }), 5));
  };
  await Promise.all([saveWithVersion(ref, send), saveWithVersion(ref, send)]);
  expect(sent).toEqual(["v1", "v2"]);
  expect(ref.current).toBe("v3");

  // a refused save does not block the next one
  await expect(saveWithVersion(ref, () => Promise.reject(new Error("409")))).rejects.toThrow("409");
  await saveWithVersion(ref, send);
  expect(sent[sent.length - 1]).toBe("v3");
});
