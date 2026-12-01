// src/layouts/FormLayout.jsx
import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from '../Sidebar';
import Header from '../components/Header';
import DataQueryBanner from '../components/DataQueryBanner';
import DeathReportBanner from '../components/DeathReportBanner';
import SaeDeadlineBanner from '../components/SaeDeadlineBanner';
import CranialUsgDueBanner from '../components/CranialUsgDueBanner';
import RangeWatch from '../components/RangeWatch';
import TwinBanner from '../components/TwinBanner';
import './FormLayout.css';
import '../styles/Theme.css';
import { useAuth } from '../context/AuthContext';
import { siteDisplayName } from '../utils/siteNames';

const FormLayout = ({ children, currentForm, headerProps }) => {
  const navigate = useNavigate();
  const { user } = useAuth();

  /* Block deep-links past allowed forms when enrollment is locked.
     - Screen failure / consent / GA: only Form A
     - PPV not required (no_ppv): Forms A, B and C only
     - Resuscitation failure: Forms A, B, C, H12, I only */
  const FORMS_ALLOWED_NO_PPV = new Set(["form_a", "form_b", "form_c"]);
  const FORMS_ALLOWED_GA_GE_32 = new Set(["form_a", "form_b"]);
  const FORMS_ALLOWED_RESUS_FAILURE = new Set([
    "form_a", "form_b", "form_c", "form_h12", "form_i",
  ]);

  useEffect(() => {
    if (!currentForm || currentForm === "form_a") return;
    if (localStorage.getItem("enrollment_locked") !== "true") return;

    const reason = localStorage.getItem("enrollment_lock_reason");
    if (reason === "no_ppv") {
      if (FORMS_ALLOWED_NO_PPV.has(currentForm)) return;
    }
    if (reason === "ga_ge_32") {
      if (FORMS_ALLOWED_GA_GE_32.has(currentForm)) return;
    }
    if (reason === "resus_failure") {
      if (FORMS_ALLOWED_RESUS_FAILURE.has(currentForm)) return;
    }

    const sid = localStorage.getItem("current_screening_id");
    const eid = localStorage.getItem("current_enrollment_id");
    const usableEid = eid && eid !== "undefined" && eid !== "null" ? eid : null;
    let target;
    if (reason === "ga_ge_32") {
      target = sid && sid !== "undefined" && sid !== "null" ? `/form-b/${sid}` : "/form-b";
    } else if (reason === "no_ppv") {
      target = usableEid ? `/form-c/${usableEid}`
        : (sid && sid !== "undefined" && sid !== "null" ? `/form-b/${sid}` : "/form-b");
    } else if (reason === "resus_failure") {
      target = usableEid ? `/form-c/${usableEid}` : (sid ? `/form-b/${sid}` : "/form-b");
    } else {
      target = sid && sid !== "undefined" && sid !== "null"
        ? `/form-a/${sid}`
        : "/form-a";
    }
    navigate(target, { replace: true });
  }, [currentForm, navigate]);

  return (
    <div className="form-layout-root portal-app-wrapper">
      <Sidebar currentForm={currentForm} />
      <div className="form-layout-main">
        <Header
          title={headerProps?.title || 'PORTAL Trial'}
          subtitle={headerProps?.subtitle}
          siteName={headerProps?.siteName || siteDisplayName(user?.site)}
          idBadge={headerProps?.idBadge}
        />
        <main className="form-layout-content">
          <BackToListButton navigate={navigate} />
          <TwinBanner />
          <DeathReportBanner />
          <SaeDeadlineBanner />
          <CranialUsgDueBanner />
          <DataQueryBanner />
          <RangeWatch>{children}</RangeWatch>
        </main>
      </div>
    </div>
  );
};

export default FormLayout;


// "Back to <list>" after opening a baby from a View Entries list such as
// Randomised (PI 2026-12-01). The list is remembered for this browser tab.
function BackToListButton({ navigate }) {
  let back = null;
  try { back = JSON.parse(sessionStorage.getItem("ve_back_to_list") || "null"); } catch (e) { back = null; }
  if (!back || !back.key) return null;
  return (
    <div className="form-back-to-list">
      <button type="button" onClick={() => navigate(`/entries?list=${encodeURIComponent(back.key)}`)}>
        ← Back to {back.label || "list"} list
      </button>
    </div>
  );
}
