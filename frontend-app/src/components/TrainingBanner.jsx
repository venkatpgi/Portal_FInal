// Shown only on the training site (training.portaltrial.in), which runs the
// same build against its own practice database. Sites that are not yet
// enrolling practise there so test entries never reach the trial database
// (PI 2026-10-14).
import React, { useEffect } from "react";

export const IS_TRAINING_SITE =
  typeof window !== "undefined" && window.location.hostname.startsWith("training.");

export const TRAINING_BANNER_HEIGHT_PX = 36;

export default function TrainingBanner() {
  useEffect(() => {
    if (!IS_TRAINING_SITE) return undefined;
    if (!document.title.startsWith("TRAINING")) {
      document.title = `TRAINING · ${document.title}`;
    }
    document.body.classList.add("portal-training-site");
    document.documentElement.style.setProperty(
      "--training-banner-height",
      `${TRAINING_BANNER_HEIGHT_PX}px`,
    );
    return () => {
      document.body.classList.remove("portal-training-site");
      document.documentElement.style.removeProperty("--training-banner-height");
    };
  }, []);
  if (!IS_TRAINING_SITE) return null;
  return (
    <div
      className="portal-training-banner"
      role="status"
      style={{
        position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 99990,
        background: "#b91c1c", color: "#fff", textAlign: "center",
        font: "600 13px/1.2 system-ui, sans-serif", padding: "6px 12px",
        pointerEvents: "none", letterSpacing: "0.02em",
      }}
    >
      TRAINING SITE: practice entries only. Real trial data goes on portaltrial.in.
    </div>
  );
}
