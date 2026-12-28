import React from "react";

// The product's set-point yield next to what its finished runs actually yielded.
export default function ProductYieldLine({ setYield, actual }) {
  const diff = actual && setYield ? actual.yieldPct - setYield : 0;
  return (
    <div className="text-xs">
      {setYield
        ? <p className="text-amber-600 font-medium">Yield set point: {setYield}%</p>
        : <p className="text-muted-foreground">Yield set point: not set</p>}
      {actual ? (
        <p className="text-foreground font-medium">
          Actual yield: {actual.yieldPct.toFixed(1)}%
          {setYield > 0 && (
            <span className={diff >= 0 ? "text-chart-2" : "text-destructive"}> ({diff >= 0 ? "+" : ""}{diff.toFixed(1)} pts)</span>
          )}
          <span className="text-muted-foreground font-normal"> · {actual.runs} finished run{actual.runs !== 1 ? "s" : ""}</span>
        </p>
      ) : (
        <p className="text-muted-foreground">Actual yield: no finished runs yet</p>
      )}
    </div>
  );
}