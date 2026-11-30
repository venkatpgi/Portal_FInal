import React, { useMemo } from "react";
import { PillSelect } from "./FormHFields";
import {
  SNCU_STATES,
  hospitalsInState,
  sncuStateForHospital,
} from "../../utils/sncuHospitals";

/**
 * H12.5 — pick state, then hospital from the trial SNCU master list only.
 */
export default function SncuBackReferralSelect({
  state,
  hospital,
  onStateChange,
  onHospitalChange,
  onBlur,
  errors = {},
  touched = {},
}) {
  const effectiveState = useMemo(() => {
    if (state) return state;
    return sncuStateForHospital(hospital);
  }, [state, hospital]);

  const hospitalOptions = useMemo(
    () => hospitalsInState(effectiveState),
    [effectiveState],
  );

  return (
    <div className="fh-sncu-backref">
      <PillSelect
        label="State / UT"
        name="back_referral_state"
        value={effectiveState || ""}
        options={SNCU_STATES}
        onChange={e => onStateChange(e.target.value)}
        onBlur={onBlur}
        required
        error={errors.back_referral_state}
        touched={!!touched.back_referral_state}
      />
      {effectiveState ? (
        <PillSelect
          label="Hospital / SNCU"
          name="back_referral_hospital"
          value={hospital || ""}
          options={hospitalOptions}
          onChange={onHospitalChange}
          onBlur={onBlur}
          required
          error={errors.back_referral_hospital}
          touched={!!touched.back_referral_hospital}
        />
      ) : (
        <p className="fh-sncu-hint">Choose a state to see SNCUs in that state.</p>
      )}
    </div>
  );
}