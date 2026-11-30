/**
 * Trial-wide calendar convention: DD/MM/YYYY display, day-first parsing.
 * Registers react-datepicker default locale so manual entry and popups
 * do not fall back to US MM/DD on en-US browsers.
 */
import { registerLocale, setDefaultLocale } from "react-datepicker";
import { enGB } from "date-fns/locale/en-GB";

registerLocale("en-GB", enGB);
setDefaultLocale("en-GB");

export const PORTAL_DATE_FORMAT = "dd/MM/yyyy";
export const PORTAL_DATE_PLACEHOLDER = "DD/MM/YYYY";
export const PORTAL_DATE_LOCALE = "en-GB";

/** Spread onto react-datepicker instances for consistent DD/MM behaviour. */
export const portalDatePickerProps = {
  locale: PORTAL_DATE_LOCALE,
  dateFormat: PORTAL_DATE_FORMAT,
  placeholderText: PORTAL_DATE_PLACEHOLDER,
};