import React from "react";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { parseDateOnly, toDateOnlyValue } from "../utils/datetime";
import { portalDatePickerProps } from "../utils/portalDatePicker";
import "./PortalDateInput.css";

/**
 * Drop-in for <input type="date">. The value stays YYYY-MM-DD for the API.
 * The field itself always shows DD/MM/YYYY, including on an en-US browser,
 * where the native date input would show MM/DD.
 */
export default function PortalDateInput({
  name,
  value,
  onChange,
  onBlur,
  className = "",
  min,
  max,
  disabled = false,
  readOnly = false,
  required = false,
  id,
  placeholder,
  open,
  onCalendarOpen,
  onCalendarClose,
  clip = false,
  "aria-invalid": ariaInvalid,
  "aria-label": ariaLabel,
  ...rest
}) {
  const emit = (ymd) => {
    onChange?.({ target: { name: name || "", value: ymd, type: "date" } });
  };

  return (
    <span className={`portal-date${clip ? " portal-date--clip" : ""}`}>
      <DatePicker
        id={id}
        name={name}
        selected={parseDateOnly(value) || null}
        onChange={(date) => emit(date ? toDateOnlyValue(date) : "")}
        onBlur={onBlur}
        minDate={parseDateOnly(min) || undefined}
        maxDate={parseDateOnly(max) || undefined}
        disabled={disabled}
        readOnly={readOnly}
        required={required}
        open={open}
        onCalendarOpen={onCalendarOpen}
        onCalendarClose={onCalendarClose}
        autoComplete="off"
        aria-invalid={ariaInvalid}
        aria-label={ariaLabel}
        {...portalDatePickerProps}
        placeholderText={placeholder || portalDatePickerProps.placeholderText}
        className={`portal-date-input${className ? ` ${className}` : ""}`}
        {...rest}
      />
    </span>
  );
}
