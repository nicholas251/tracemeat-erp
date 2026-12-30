import React from "react";

// What finishing an order short will do, shown before the supervisor confirms.
export default function FinishShortSummary({ summary }) {
  if (summary.nothing_to_close) {
    return (
      <p className="text-sm text-muted-foreground">
        Every batch on this order has been made or is being made. Finish the open cards to complete it.
      </p>
    );
  }
  const heldLbs = summary.held.reduce((s, h) => s + (h.lbs || 0), 0);
  return (
    <div className="space-y-3 text-sm">
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
        <p className="font-semibold text-amber-800">{summary.not_made_lbs.toFixed(2)} lbs of planned batches will not be made</p>
        <p className="text-xs text-amber-700 mt-0.5">Batches already made are kept and go to finished goods when packed.</p>
      </div>

      {summary.held.length > 0 && (
        <div className="rounded-lg border p-3 space-y-1.5">
          <p className="font-semibold">
            {summary.release_now
              ? `${heldLbs.toFixed(2)} lbs of held materials go back to inventory`
              : "Held materials stay reserved until the open cards below are finished"}
          </p>
          {summary.held.map((h, i) => (
            <div key={i} className="flex justify-between text-xs text-muted-foreground">
              <span>{h.name}{h.lot_number ? ` · lot ${h.lot_number}` : ""}</span>
              <span className="font-medium text-foreground">{h.lbs.toFixed(2)} lbs</span>
            </div>
          ))}
        </div>
      )}

      {summary.closes_order ? (
        <p className="text-xs text-muted-foreground">Nothing else is open on this order, so it will be completed and archived.</p>
      ) : (
        <div className="rounded-lg border p-3 space-y-1.5">
          <p className="font-semibold">Still to finish before the order closes</p>
          {summary.still_open.map((s, i) => (
            <div key={i} className="flex justify-between text-xs text-muted-foreground">
              <span>{s.name} · {s.status.replace("_", " ")}</span>
              <span className="font-medium text-foreground">{s.lbs.toFixed(2)} lbs</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}