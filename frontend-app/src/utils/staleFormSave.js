/**
 * What to do when the server refuses a form save with code "stale_form"
 * (backend/row_version.py): ask in a box (components/StaleFormDialog.jsx),
 * then send the same save again with the choice, so the page's own code
 * carries on as if the first save had worked. Used by api/axios.js.
 *
 *   keep_saved   X-Row-Keep: clashing fields keep the saved value; page reloads after
 *   keep_mine    X-Row-Force: clashing fields take this page's value
 *   merge_blank  X-Row-Merge-Blank: 1 (page never loaded the saved form); page reloads after
 *   reload       reload now
 *   cancel       the save fails as before ("Save failed: ..."); not asked again for
 *                this address for two minutes, so autosave does not keep asking
 */
import React from "react";
import { createRoot } from "react-dom/client";
import StaleFormDialog from "../components/StaleFormDialog";
import { ROW_VERSION_HEADER } from "./rowVersion";

export const FORCE_HEADER = "X-Row-Force";
export const KEEP_HEADER = "X-Row-Keep";
export const MERGE_BLANK_HEADER = "X-Row-Merge-Blank";
const QUIET_MS = 2 * 60 * 1000;

function getHeader(config, name) {
  const h = config && config.headers;
  if (!h) return undefined;
  if (typeof h.get === "function") return h.get(name);
  return h[name];
}

function setHeader(config, name, value) {
  if (typeof config.headers.set === "function") config.headers.set(name, value);
  else config.headers[name] = value;
}

/** A refusal this module handles: a stale_form 409 on a save that sent a row version. */
export function isStaleFormRefusal(error) {
  const res = error && error.response;
  const config = error && error.config;
  return !!(res && res.status === 409 && res.data && res.data.code === "stale_form"
    && config && !config._staleRetry && getHeader(config, ROW_VERSION_HEADER));
}

/** The request to send again for a choice, or null (reload / cancel). */
export function retryConfigFor(config, info, choice) {
  const fields = ((info && info.conflicts) || []).map((c) => c.field).join(",");
  const next = { ...config, headers: config.headers, _staleRetry: true };
  if (choice === "keep_saved") setHeader(next, KEEP_HEADER, fields);
  else if (choice === "keep_mine") setHeader(next, FORCE_HEADER, fields);
  else if (choice === "merge_blank") setHeader(next, MERGE_BLANK_HEADER, "1");
  else return null;
  return next;
}

let queue = Promise.resolve();
const quietUntil = {};

/** Show the box (one at a time) and resolve with the choice. */
export function askAboutStaleSave(info) {
  const ask = () => new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const done = (choice) => {
      root.unmount();
      host.remove();
      resolve(choice);
    };
    root.render(<StaleFormDialog info={info} onChoose={done} />);
  });
  const p = queue.then(ask, ask);
  queue = p.catch(() => {});
  return p;
}

/**
 * Interceptor body: resolves with the retried response, or rejects with the
 * original error. `send(config)` makes a request (the api instance).
 */
export async function handleStaleFormRefusal(error, send, { ask = askAboutStaleSave, reload } = {}) {
  const config = error.config;
  const key = `${(config.method || "").toLowerCase()} ${config.url}`;
  if (quietUntil[key] && Date.now() < quietUntil[key]) throw error;
  const info = error.response.data;
  const choice = await ask(info);
  const doReload = reload || (() => window.location.reload());
  if (choice === "reload") {
    doReload();
    throw error;
  }
  const next = retryConfigFor(config, info, choice);
  if (!next) {
    quietUntil[key] = Date.now() + QUIET_MS;
    throw error;
  }
  const res = await send(next);
  delete quietUntil[key];
  if (choice === "keep_saved" || choice === "merge_blank") {
    // Saved; show the saved answers the page does not have yet.
    setTimeout(doReload, 1200);
  }
  return res;
}
