// consortPrint.js — CONSORT flow diagram as a printable page (PI 2026-12-07).
//
// Trial Monitoring → Section 1 → "Download PDF" opens this in a new tab and
// brings up the browser's print box ("Save as PDF"). Built only from the
// rows the panel already shows (GET /dashboard/consort), so the PDF can
// never disagree with the panel. Page 1: a 16:9 slide with the flow diagram
// (arms pooled, allocation blinded). Page 2 on: every box and reason by site.
// Only sites with at least one count get a column (a site appears once it
// starts entering data); the panel's site filter still applies.

// backend/trial_dates.py TRIAL_START_DATE
const TRIAL_START_TEXT = "14 October 2026";

// Shorter wording for the slide; the table keeps the dashboard's own labels.
const SHORT = {
  "Form A filled directly (no Gestation Log entry — legacy/bypass)": "Form A with no Gestation Log entry",
  "Gestation (Inclusion Criteria) Screening Log entries": "Gestation Log (women)",
  "Never checked (known only from Log of All Births)": "Never checked (Log of All Births only)",
  "Checked, gestation outside 25+0–31+6 window (reliable source)": "Gestation outside 25+0–31+6 wk",
  "Checked, gestation source unreliable/unknown": "Gestation unreliable / unknown",
  "Parental request / neonatologist decision to forego resuscitation": "Decision to forego resuscitation",
  "Antenatally suspected or confirmed major structural anomaly": "Major structural anomaly",
  "GA outside inclusion window or unknown, recorded on Form A itself": "GA outside window / unknown",
  "IUFD (identified during screening — legacy, rare)": "IUFD (legacy)",
  "No Form B yet (awaiting delivery, or Form B not entered)": "No Form B yet (awaiting delivery)",
  "Randomised in error (did not need PPV): not counted above, excluded from analysis":
    "Randomised in error (did not need PPV) — not counted, excluded from analysis",
};

const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const children = (r) => [...(r.sub_rows || []), ...(r.ltfu_reasons || [])];

function walk(rows, fn) {
  rows.forEach((r) => { fn(r); walk(children(r), fn); });
}

// Sites with at least one non-zero count anywhere in the flow; falls back to
// every site in the response so a new trial (all zeros) still prints.
export function sitesWithData(data) {
  const used = new Set();
  walk(data.rows || [], (r) => {
    Object.entries(r.by_site || {}).forEach(([s, v]) => { if (v) used.add(s); });
  });
  const sites = (data.sites || []).filter((s) => used.has(s));
  return sites.length ? sites : (data.sites || []);
}

function listItems(r, depth, showZeros) {
  const out = [];
  children(r).forEach((s) => {
    if (!showZeros && !s.overall) return;
    out.push(`<li class="d${Math.min(depth, 2)}"><span>${esc(SHORT[s.label] || s.label)}</span><b>${s.overall}</b></li>`);
    out.push(...listItems(s, depth + 1, showZeros));
  });
  return out;
}

function card(box, num, { title, cls = "", sub = true, zeros = false } = {}) {
  const r = box[num];
  if (!r) return "";
  const lis = sub ? listItems(r, 0, zeros) : [];
  return `<div class="card ${cls}"><div class="hd"><span class="num">${num}</span>`
    + `<span class="t">${esc(title || r.label)}</span><span class="n">n = ${r.overall}</span></div>`
    + (lis.length ? `<ul>${lis.join("")}</ul>` : "") + "</div>";
}

function tableRows(rows, sites, depth = 0) {
  const out = [];
  rows.forEach((r) => {
    const lab = (r.box ? `<span class="num sm">${r.box}</span>` : "") + esc(r.label);
    const cells = sites.map((s) => `<td>${r.by_site?.[s] ?? 0}</td>`).join("");
    out.push(`<tr class="t${Math.min(depth, 3)}${r.box ? " bx" : ""}">`
      + `<td class="lab" style="padding-left:${6 + depth * 16}px">${lab}</td>`
      + `<td class="tot">${r.overall}</td>${cells}</tr>`);
    out.push(...tableRows(children(r), sites, depth + 1));
  });
  return out;
}

function joinNames(names) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const CSS = `
@page { size: 13.333in 7.5in; margin: 0; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: "Helvetica Neue", Helvetica, Arial, sans-serif; color: #1d2433; background: #fff; }
section { width: 13.333in; padding: 0.32in 0.45in 0.25in; position: relative; }
section.slide { height: 7.5in; display: flex; flex-direction: column; page-break-after: always; overflow: hidden; }
header h1 { margin: 0; font-size: 22px; color: #12355b; }
header p { margin: 2px 0 8px; font-size: 11.5px; color: #555e6e; }
.mark { position: absolute; top: 0.12in; right: 0.45in; color: #b00020; font-weight: 700; font-size: 12px;
        border: 1.5px solid #b00020; padding: 2px 8px; }
.flow { flex: 1; display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
.tier { display: flex; align-items: flex-start; position: relative; }
.tier:not(.last) { padding-bottom: 12px; }
.main { width: 36%; position: relative; }
.tier:not(.last) .main::after { content: ""; position: absolute; left: 50%; top: 100%; height: 400px;
        border-left: 2px solid #4a6a8c; }
.tier.last .main::after { content: ""; position: absolute; left: 0; right: 0; top: 100%; height: 400px;
        background: #fff; z-index: 2; }
.arrow { width: 5%; margin-top: 16px; border-top: 2px solid #4a6a8c; position: relative; }
.arrow::after { content: ""; position: absolute; right: -1px; top: -6px; border: 5px solid transparent;
        border-left: 8px solid #4a6a8c; }
.side { width: 59%; }
.side.two, .side.fu-row { display: flex; gap: 10px; }
.side.two .card, .fu { flex: 1; }
.card { background: #fff; border: 1.5px solid #4a6a8c; border-radius: 5px; padding: 5px 9px; position: relative; z-index: 1; }
.main .card { background: #eaf1f8; border-color: #12355b; }
.hd { display: flex; align-items: baseline; gap: 6px; font-size: 12.5px; }
.hd .t { flex: 1; font-weight: 600; }
.hd .n { font-weight: 700; color: #12355b; white-space: nowrap; }
.num { display: inline-block; min-width: 17px; height: 17px; line-height: 17px; border-radius: 50%; background: #12355b;
       color: #fff; font-size: 10px; text-align: center; font-weight: 700; }
.num.sm { margin-right: 6px; }
ul { list-style: none; margin: 3px 0 0; padding: 0; }
li { display: flex; font-size: 10.5px; line-height: 1.35; color: #333b48; }
li span { flex: 1; } li b { font-weight: 600; min-width: 22px; text-align: right; }
li.d0 { padding-left: 23px; } li.d1 { padding-left: 37px; color: #59616e; } li.d2 { padding-left: 51px; color: #6b7280; }
li.d0 span::before { content: "\\2013  "; } li.d1 span::before, li.d2 span::before { content: "\\00b7  "; }
footer { font-size: 9.5px; color: #555e6e; margin-top: 6px; line-height: 1.35; }
table { border-collapse: collapse; width: 100%; font-size: 10.5px; }
thead { display: table-header-group; }
th { background: #12355b; color: #fff; padding: 5px 8px; text-align: right; font-weight: 600; }
th.lab { text-align: left; }
td { padding: 2.5px 8px; text-align: right; border-bottom: 1px solid #e3e7ee; }
td.lab { text-align: left; } td.tot { font-weight: 600; }
tr.bx td { background: #eaf1f8; font-weight: 700; border-top: 1px solid #b9c7d8; }
tr.t2 td.lab, tr.t3 td.lab { color: #59616e; }
tr { page-break-inside: avoid; }
.notes { font-size: 9.5px; color: #555e6e; margin-top: 8px; line-height: 1.4; }
.toolbar { position: fixed; top: 10px; right: 10px; z-index: 10; }
.toolbar button { font: 600 13px Helvetica, Arial, sans-serif; padding: 8px 14px; border-radius: 6px;
        border: 1px solid #0a6362; background: #0e7c7b; color: #fff; cursor: pointer; }
@media print { .toolbar { display: none; } }
@media screen { body { background: #e5e7eb; } section { background: #fff; margin: 12px auto; box-shadow: 0 1px 4px rgba(0,0,0,.15); } }
`;

export function buildConsortHtml(data, { training = false } = {}) {
  const rows = data.rows || [];
  const box = {};
  rows.forEach((r) => { if (r.box) box[r.box] = r; });
  const sites = sitesWithData(data);
  const asOf = data.generated_at ? new Date(data.generated_at) : new Date();
  const asOfText = asOf.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  const isoDate = asOf.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const mark = training ? '<div class="mark">TRAINING SITE — PRACTICE DATA, NOT TRIAL NUMBERS</div>' : "";
  const siteText = `${sites.length === 1 ? "Site" : "Sites"}: ${esc(joinNames(sites))}`;
  const fu = [[9, 36], [10, 40], [11, 44]]
    .map(([b, w]) => card(box, b, { title: `At ${w} weeks PMA`, cls: "fu", zeros: true })).join("");

  const slide = `<section class="slide">${mark}
<header><h1>PORTAL Trial — participant flow (CONSORT)</h1>
<p>${siteText} · trial start ${TRIAL_START_TEXT} · data as of ${esc(asOfText)} · arms pooled (allocation blinded)</p></header>
<div class="flow">
  <div class="tier"><div class="main">${card(box, 1)}</div><div class="arrow"></div><div class="side">${card(box, 2)}</div></div>
  <div class="tier"><div class="main">${card(box, 3, { sub: false })}</div><div class="arrow"></div><div class="side">${card(box, 4)}</div></div>
  <div class="tier"><div class="main">${card(box, 5, { sub: false })}</div><div class="arrow"></div>
       <div class="side two">${card(box, 6)}${card(box, 7)}</div></div>
  <div class="tier last"><div class="main">${card(box, 8)}</div><div class="arrow"></div><div class="side fu-row">${fu}</div></div>
</div>
<footer>Boxes 1–6 count mothers; box 7 counts babies once Form B is saved, and boxes 8–11 count babies (each twin separately),
so boxes 6 + 7 + 8 can add up to more than box 5. Box 2 is counted independently: “never checked” births are not part of box 1.
Follow-up: “Lost to follow-up” = more than 28 days past the expected date with no assessment or death recorded.
Source: PORTAL portal, Trial Monitoring dashboard (Section 1, CONSORT).</footer>
</section>`;

  const heads = sites.map((s) => `<th>${esc(s)}</th>`).join("");
  const notes = (data.footnotes || []).map((n) => `<div>* ${esc(n)}</div>`).join("");
  const table = `<section class="tbl">${mark}
<header><h1>Participant flow by site</h1><p>Same counts as the diagram, every box and reason · data as of ${esc(asOfText)}</p></header>
<table><thead><tr><th class="lab">Box / reason</th><th>Total</th>${heads}</tr></thead>
<tbody>${tableRows(rows, sites).join("")}</tbody></table>
<div class="notes">${notes}</div>
</section>`;

  const title = `${training ? "TRAINING_" : ""}PORTAL_CONSORT_${isoDate}`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>${CSS}</style></head>`
    + `<body><div class="toolbar"><button onclick="window.print()">Save as PDF / Print</button></div>${slide}${table}</body></html>`;
}

// Must be called straight from the click (popup blockers).
export function openConsortPrint(data) {
  const training = window.location.hostname.startsWith("training.");
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(buildConsortHtml(data, { training }));
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 400);
  return true;
}
