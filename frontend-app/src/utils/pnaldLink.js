/**
 * Keep PNALD in step between PN adverse effect #87 (pn_pnald) and conjugated
 * jaundice etiology #155 (jaundice_etiology = "PNALD"). Mutates `form` and
 * returns true when it changed the other side. Used by FormH.jsx; mirrored in the app
 * (form_h_logic.dart linkPnald).
 */
export function linkPnald(name, val, form) {
  if (name === "pn_pnald") {
    if (val === true) {
      form.jaundice_intervention = "Yes";
      form.jaundice_type = "Conjugated";
      form.jaundice_etiology = "PNALD";
      form.jaundice_etiology_other = "";
      return true;
    }
    if (form.jaundice_etiology === "PNALD") {
      form.jaundice_etiology = "";
      return true;
    }
    return false;
  }
  if (name === "jaundice_etiology") {
    if (val === "PNALD") {
      form.pn = "Yes";
      form.pn_adverse = "Yes";
      form.pn_pnald = true;
      return true;
    }
    if (form.pn_pnald === true) {
      form.pn_pnald = false;
      return true;
    }
  }
  return false;
}
