import React from "react";

const isOven = (key = "") => key.includes("cook") || key === "ovencooling";
// The sous vide pack step loads raw product onto racks before the cook, so it is not packing out.
const isPackOut = (key = "") => key.includes("pack") && key !== "sous_vide_pack";
const lbs = (n) => Math.round(n).toLocaleString();

// Actual yield for a finished order: weight packed out vs raw weight into the oven.
// Carry-over pulled in from another run is left out, since it was not cooked in this one.
export default function OrderYieldLine({ stages, carryInLbs = 0, setYield }) {
  const done = stages.filter(s => s.status === "completed");
  const rawLbs = done.filter(s => isOven(s.capability_key)).reduce((s, st) => s + (st.input_qty_lbs || 0), 0);
  const packedLbs = done.filter(s => isPackOut(s.capability_key)).reduce((s, st) => s + (st.output_qty_lbs || 0), 0) - carryInLbs;
  if (rawLbs <= 0 || packedLbs <= 0) return null;

  const yieldPct = (packedLbs / rawLbs) * 100;
  return (
    <p className="text-xs mt-1">
      <span className="text-muted-foreground">Yield:</span> <b>{yieldPct.toFixed(1)}%</b>
      {setYield > 0 && <span className="text-muted-foreground"> (set point {setYield}%)</span>}
      <span className="text-muted-foreground"> · {lbs(rawLbs)} lbs into oven, {lbs(packedLbs)} lbs packed</span>
    </p>
  );
}