// Reads each form's JSX and lists its sections and fields (name, question
// label, options) in screen order, then writes src/pdf/formPdfSchemas.js,
// which the "Download PDF" feature in View Entries prints from.
//
// Run from frontend-app after changing a form's questions:
//   node scripts/extractFormPdfSchemas.js
// Answers a form saves that this script cannot see still print: they go to
// an "Other recorded answers" block at the end of that form.
const fs = require("fs");
const path = require("path");
const FE = path.resolve(__dirname, "..");
const parser = require(FE + "/node_modules/@babel/parser");
const traverse = require(FE + "/node_modules/@babel/traverse").default;

function textOf(node, consts) {
  if (!node) return "";
  switch (node.type) {
    case "StringLiteral": return node.value;
    case "JSXText": return node.value;
    case "TemplateLiteral": return node.quasis.map((q) => q.value.cooked).join("…");
    case "JSXExpressionContainer": return textOf(node.expression, consts);
    case "JSXFragment": return node.children.map((c) => textOf(c, consts)).join("");
    case "CallExpression":
      return node.arguments.length && node.arguments[0].type === "StringLiteral" ? node.arguments[0].value : "";
    case "LogicalExpression": return textOf(node.right, consts);
    case "ConditionalExpression": return textOf(node.consequent, consts);
    case "Identifier": return consts[node.name] && typeof consts[node.name] === "string" ? consts[node.name] : "";
    case "JSXElement": {
      const n = elName(node);
      if (/Badge|Tooltip|Icon|^svg$/.test(n)) return "";
      const cls = attr(node, "className");
      if (cls && cls.value && /required|field-note|hint|muted|badge|help/.test(cls.value.value || "")) return "";
      if (n === "br") return " ";
      return node.children.map((c) => textOf(c, consts)).join("");
    }
    default: return "";
  }
}
function elName(el) {
  const n = el.openingElement.name;
  return n.type === "JSXIdentifier" ? n.name : n.type === "JSXMemberExpression" ? n.property.name : "";
}
function attr(el, name) {
  return el.openingElement.attributes.find((a) => a.type === "JSXAttribute" && a.name.name === name);
}
function attrStr(el, name, consts) {
  const a = attr(el, name);
  if (!a || !a.value) return null;
  if (a.value.type === "StringLiteral") return a.value.value;
  const t = textOf(a.value, consts);
  return t || null;
}
function arrOptions(node, consts) {
  if (!node) return null;
  if (node.type === "Identifier") return consts[node.name] && Array.isArray(consts[node.name]) ? consts[node.name] : null;
  if (node.type === "CallExpression" && node.callee.type === "MemberExpression" && node.callee.property.name === "map") {
    const base = arrOptions(node.callee.object, consts);
    return base;
  }
  if (node.type !== "ArrayExpression") return null;
  const out = [];
  for (const e of node.elements) {
    if (!e) continue;
    if (e.type === "StringLiteral") out.push(e.value);
    else if (e.type === "NumericLiteral") out.push(String(e.value));
    else if (e.type === "ObjectExpression") {
      const get = (k) => { const p = e.properties.find((p) => p.key && (p.key.name === k || p.key.value === k)); return p ? textOf(p.value, consts) || (p.value.type === "NumericLiteral" ? String(p.value.value) : "") : ""; };
      const v = get("value"); const l = get("label");
      out.push(v && l && v !== l ? { value: v, label: l } : (v || l));
    }
  }
  return out.length ? out : null;
}
const STATE = /^(formData|form|fd|data|values|record|rec|row|draft|day|dayData|state|f|[a-z]+(Data|Form|Events|Log|Record|State))$/;
function scanAttrs(el, seen) {
  let found = null;
  const visit = (n) => {
    if (!n || found || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(visit); return; }
    if (n.type === "JSXElement" || n.type === "JSXFragment") return;
    if (n.type === "MemberExpression" && !n.computed && n.object.type === "Identifier" && STATE.test(n.object.name)
        && n.property.type === "Identifier" && /^[a-z][a-z0-9_]*$/.test(n.property.name) && n.property.name.includes("_") && !seen.has(n.property.name)) { found = n.property.name; return; }
    if (n.type === "CallExpression" && n.callee.type === "Identifier" && /^(set|update|handle|toggle|change|on)/i.test(n.callee.name)
        && n.arguments[0] && n.arguments[0].type === "StringLiteral" && /^[a-z][a-z0-9_]*$/.test(n.arguments[0].value) && !seen.has(n.arguments[0].value)) { found = n.arguments[0].value; return; }
    for (const k of Object.keys(n)) if (!["loc", "start", "end", "leadingComments", "trailingComments"].includes(k)) visit(n[k]);
  };
  for (const a of el.openingElement.attributes) if (a.type === "JSXAttribute" && a.value) visit(a.value);
  return found;
}
const clean = (s) => String(s || "").replace(/\s+/g, " ").replace(/\s*\*\s*$/, "").trim();

function extract(file) {
  const src = fs.readFileSync(file, "utf8");
  const ast = parser.parse(src, { sourceType: "module", plugins: ["jsx"], errorRecovery: true });
  const consts = {};
  for (const st of ast.program.body) {
    const decl = st.type === "ExportNamedDeclaration" ? st.declaration : st;
    if (decl && decl.type === "VariableDeclaration") for (const d of decl.declarations) {
      if (d.id.type !== "Identifier" || !d.init) continue;
      if (d.init.type === "ArrayExpression") consts[d.id.name] = arrOptions(d.init, consts);
      if (d.init.type === "StringLiteral") consts[d.id.name] = d.init.value;
    }
  }
  const items = []; const byName = new Map();
  let pendingLabel = null;
  traverse(ast, {
    JSXElement(p) {
      const el = p.node; const n = elName(el);
      if (n === "h2" || n === "h3" || n === "h4" || /SectionHeader|SectionTitle|Section$/.test(n)) {
        const t = clean(n.startsWith("h") ? textOf(el, consts) : (attrStr(el, "label", consts) || attrStr(el, "title", consts)));
        if (t && t.length < 90) items.push({ section: t });
        return;
      }
      if (n === "label") {
        const t = clean(textOf(el, consts));
        if (t) pendingLabel = t;
        // a badge inside a label is not a field (e.g. Form D 2. reads site_name)
        if (!attr(el, "htmlFor") && !el.children.some((c) => c.type === "JSXElement" && /^(input|select|textarea)$/.test(elName(c)))) p.skip();
        return;
      }
      let name = attrStr(el, "name", consts);
      if (!name) {
        const va = attr(el, "value") || attr(el, "checked") || attr(el, "selected");
        let ex = va && va.value && va.value.type === "JSXExpressionContainer" ? va.value.expression : null;
        while (ex && (ex.type === "LogicalExpression" || ex.type === "BinaryExpression")) ex = ex.left;
        if (ex && ex.type === "MemberExpression" && !ex.computed && ex.object.type === "Identifier" && !/^(e|ev|event|props|opt|o|option|item|x|s|i|it|r|style|styles|t|ref|window|document|Math|Number|String|JSON|console)$/.test(ex.object.name) && /^[a-z][a-z0-9_]*$/.test(ex.property.name) && ex.property.name !== "length") name = ex.property.name;
      }
      let labelProp = clean(attrStr(el, "label", consts) || attrStr(el, "outcome", consts) || attrStr(el, "question", consts));
      const num = attrStr(el, "num", consts) || (attr(el, "num") && attr(el, "num").value && attr(el, "num").value.expression && attr(el, "num").value.expression.type === "NumericLiteral" ? String(attr(el, "num").value.expression.value) : null);
      if (num && labelProp && !labelProp.startsWith(num)) labelProp = `${num}. ${labelProp}`;
      let opts = null;
      const oa = attr(el, "options");
      if (oa && oa.value && oa.value.type === "JSXExpressionContainer") opts = arrOptions(oa.value.expression, consts);
      if (n === "select") {
        const o = [];
        p.traverse({ JSXElement(q) { if (elName(q.node) === "option") { const v = attrStr(q.node, "value", consts); const t = clean(textOf(q.node, consts)); if (v) o.push(v !== t && t ? { value: v, label: t } : v); } } });
        if (o.length) opts = o;
      }
      if (!name) name = scanAttrs(el, byName);
      if (!name || /^[a-z_0-9]+$/i.test(name) === false) { if (labelProp) pendingLabel = labelProp; return; }
      const unit = clean(attrStr(el, "unit", consts) || "");
      if (byName.has(name)) {
        const it = byName.get(name);
        if (!it.unit && unit) it.unit = unit;
        if (!it.options && opts) it.options = opts;
        if (!it.label && labelProp) it.label = labelProp;
        return;
      }
      const label = labelProp || pendingLabel || "";
      if (!labelProp) pendingLabel = null;
      const it = { name, label };
      if (opts) it.options = opts;
      if (unit) it.unit = unit;
      byName.set(name, it); items.push(it);
    },
  });
  return items;
}

// form key (as in View Entries / formsConfig) -> screen file
const FORM_FILES = {
  form_a: "ScreeningForm.jsx",
  form_b: "BirthResuscitationForm.jsx",
  form_c: "FormC.jsx",
  form_d: "FormD.jsx",
  form_e: "FormE.jsx",
  form_f: "FormF.jsx",
  form_g: "FormG.jsx",
  form_h: "FormH.jsx",
  form_i: "FormI.jsx",
  fio2_auc: "FiO2AUC.jsx",
  form_j: "FormJ.jsx",
  form_k: "FormK.jsx",
  form_l: "FormL.jsx",
  form_y_sae: "FormY_SAE.jsx",
  adverse_events: "AdverseEventsForm.jsx",
  sae_list: "SeriousAdverseEventsList.jsx",
  vs6_1: "RespCVNeuroLog.jsx",
  infect_gi_hema: "InfectGIHemaLog.jsx",
  metab_renal_vasc_eye: "MetabRenalVascEyeLog.jsx",
};

// Screen-only notes that do not belong on a printed question
function tidyLabel(l) {
  return String(l || "")
    .replace(/\((?:auto|AUTO)[^)]*\)/g, "")
    .replace(/\(\s*(?:from|carried from|auto from) Form [^)]*\)/gi, "")
    .replace(/\(optional\)/gi, "")
    .replace(/\bAUTO\b/g, "")
    .replace(/…/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*[*:]\s*$/, "")
    .trim();
}

// Screen furniture, not CRF sections: their fields stay in the section above.
const NOT_A_SECTION = /lock day|^history$|override|^7\.1 right eye$|table view|still editable|edit scan|guidelines|record a death|form saved|hours logged|eligibility \(|required fields missing|screening completed|overwrite existing/i;

// Where the screen builds a label the script cannot read, or the nearest
// label belongs to a neighbouring field.
const LABEL_FIXES = {
  form_j: { assessment_weeks: "Assessment at (weeks of postmenstrual age)" },
  form_k: { overall_mri: "Overall MRI" },
  form_y_sae: { linked_ae: "Linked adverse event" },
  metab_renal_vasc_eye: {
    sodium_value: "Sodium (mmol/L)",
    potassium_value: "Potassium (mmol/L)",
    ionized_calcium_value: "Ionised calcium (mmol/L)",
    location: "Location",
    metabolic_acidosis_status: "",
  },
};

const out = {};
for (const [key, file] of Object.entries(FORM_FILES)) {
  const rows = [];
  for (const it of extract(path.join(FE, "src", file))) {
    if (it.section) {
      if (!NOT_A_SECTION.test(it.section)) rows.push(["s", tidyLabel(it.section)]);
      continue;
    }
    const fix = (LABEL_FIXES[key] || {})[it.name];
    const row = ["f", it.name, tidyLabel(fix !== undefined ? fix : it.label)];
    if (it.options || it.unit) row.push(it.options || null);
    if (it.unit) row.push(it.unit);
    rows.push(row);
  }
  out[key] = rows;
}
const header = `// GENERATED by scripts/extractFormPdfSchemas.js from the form screens.
// Do not edit by hand: change the form, then re-run the script.
// Row shapes: ["s", section title] | ["f", field, question label, options?, unit?]
/* eslint-disable */
`;
const NL = "\n";
const body = "export const FORM_PDF_SCHEMAS = {" + NL
  + Object.entries(out).map(([k, rows]) => `  ${k}: [${NL}` + rows.map((r) => "    " + JSON.stringify(r)).join("," + NL) + `${NL}  ]`).join("," + NL)
  + NL + "};" + NL;
fs.writeFileSync(path.join(FE, "src", "pdf", "formPdfSchemas.js"), header + body);
console.log("wrote src/pdf/formPdfSchemas.js:", Object.entries(out).map(([k, r]) => `${k} ${r.filter((x) => x[0] === "f").length}`).join(", "));
