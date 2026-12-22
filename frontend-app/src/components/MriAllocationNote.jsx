import React from "react";

/** Form L item 1, read only: the portal's allocation at 34 weeks PMA. */
export default function MriAllocationNote({ alloc }) {
  if (!alloc) return <div className="fk-alloc">Loading the allocation…</div>;
  if (alloc.status === "allocated") {
    return (
      <div className={`fk-alloc ${alloc.selected ? "fk-alloc-yes" : "fk-alloc-no"}`}>
        <strong>{alloc.selected ? "YES" : "NO"}</strong> (locked)
        <div>Allocated by the portal on {alloc.allocated_text} at {alloc.pma_at_allocation} wk PMA. Random, by site; nobody can change it.</div>
        {alloc.selected
          ? <div>Book the MRI between 40+0 and 44+0 wk PMA: {alloc.mri_window_text}.</div>
          : <div>Not in the MRI subset: nothing else to fill.</div>}
      </div>
    );
  }
  if (alloc.status === "pending") {
    return <div className="fk-alloc">Not allocated yet: the portal allocates on {alloc.due_text} (34 wk PMA). Nothing to fill until then.</div>;
  }
  if (alloc.status === "not_applicable") {
    return <div className="fk-alloc">Not allocated: {alloc.reason}.</div>;
  }
  if (alloc.status === "waiting") {
    return <div className="fk-alloc">Not allocated yet: {alloc.reason}.</div>;
  }
  return <div className="fk-alloc">The allocation could not be loaded.</div>;
}
