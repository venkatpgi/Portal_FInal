import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import StaleFormDialog from "../components/StaleFormDialog";
import {
  isStaleFormRefusal, retryConfigFor, handleStaleFormRefusal,
  FORCE_HEADER, KEEP_HEADER, MERGE_BLANK_HEADER,
} from "./staleFormSave";

const clash = {
  code: "stale_form", detail: "Form K was changed", no_saved_copy: false,
  conflicts: [{ field: "gestation_weeks", label: "Gestation weeks", yours: "31", saved: "30" }],
};

function refusal(data = clash, url = "/form-k/01-B-001") {
  return {
    config: { method: "put", url, headers: { "X-Row-Version": "abc" }, data: "{}" },
    response: { status: 409, data },
  };
}

test("only stale_form refusals of versioned saves are handled", () => {
  expect(isStaleFormRefusal(refusal())).toBe(true);
  expect(isStaleFormRefusal({ ...refusal(), response: { status: 409, data: { detail: "x" } } })).toBe(false);
  const e = refusal();
  e.config.headers = {};
  expect(isStaleFormRefusal(e)).toBe(false);       // mobile / no header
  const r = refusal();
  r.config._staleRetry = true;
  expect(isStaleFormRefusal(r)).toBe(false);       // never loops
});

test("each choice sends the same save again with its header", () => {
  const cfg = () => ({ method: "put", url: "/x", headers: { "X-Row-Version": "abc" } });
  expect(retryConfigFor(cfg(), clash, "keep_saved").headers[KEEP_HEADER]).toBe("gestation_weeks");
  expect(retryConfigFor(cfg(), clash, "keep_mine").headers[FORCE_HEADER]).toBe("gestation_weeks");
  expect(retryConfigFor(cfg(), { conflicts: [] }, "merge_blank").headers[MERGE_BLANK_HEADER]).toBe("1");
  expect(retryConfigFor(cfg(), clash, "cancel")).toBeNull();
  expect(retryConfigFor(cfg(), clash, "keep_mine")._staleRetry).toBe(true);
});

test("the page's save resolves with the retried response", async () => {
  jest.useFakeTimers();
  const send = jest.fn().mockResolvedValue({ data: { row_version: "p123" } });
  const reload = jest.fn();
  const res = await handleStaleFormRefusal(refusal(), send, { ask: async () => "keep_mine", reload });
  expect(res.data.row_version).toBe("p123");
  expect(send.mock.calls[0][0].headers[FORCE_HEADER]).toBe("gestation_weeks");
  jest.runAllTimers();
  expect(reload).not.toHaveBeenCalled();           // page already shows its own answers

  await handleStaleFormRefusal(refusal(), send, { ask: async () => "keep_saved", reload });
  jest.runAllTimers();
  expect(reload).toHaveBeenCalledTimes(1);         // reload to show the saved answers
  jest.useRealTimers();
});

test("not now: the save fails as before and autosave is not asked again for a while", async () => {
  const ask = jest.fn().mockResolvedValue("cancel");
  const e = refusal(clash, "/form-c/01-B-009");
  await expect(handleStaleFormRefusal(e, jest.fn(), { ask })).rejects.toBe(e);
  await expect(handleStaleFormRefusal(refusal(clash, "/form-c/01-B-009"), jest.fn(), { ask })).rejects.toBeTruthy();
  expect(ask).toHaveBeenCalledTimes(1);
});

test("the box lists the clashing answers and offers the right choices", () => {
  const onChoose = jest.fn();
  const { unmount } = render(<StaleFormDialog info={clash} onChoose={onChoose} />);
  expect(screen.getByText("Gestation weeks")).toBeTruthy();
  expect(screen.getByText("31")).toBeTruthy();
  fireEvent.click(screen.getByText("Keep the saved answers"));
  expect(onChoose).toHaveBeenCalledWith("keep_saved");
  unmount();

  render(<StaleFormDialog info={{ ...clash, no_saved_copy: true }} onChoose={onChoose} />);
  expect(screen.queryByText("Keep my answers")).toBeNull();   // a blank page never overwrites
  fireEvent.click(screen.getByText("Add my entries to the saved form"));
  expect(onChoose).toHaveBeenCalledWith("merge_blank");
});
