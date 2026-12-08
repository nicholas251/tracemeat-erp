import React from "react";
import { Button } from "@/components/ui/button";
import { Layers } from "lucide-react";

// Shown on a NEW production order when the product has open carry-over from an earlier
// run. The person creating the order must decide each one: add it to this run, or push
// it off to a later run.
export default function CarryOverDecision({ carryOvers, decisions, onChange }) {
  if (!carryOvers.length) return null;

  return (
    <div className="rounded-md border border-chart-3/40 bg-chart-3/10 p-3 space-y-2">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <Layers className="w-4 h-4 text-chart-3" /> Carry-over from a previous run
      </div>
      <p className="text-xs text-muted-foreground">
        Decide each one before creating the order.
      </p>
      {carryOvers.map((c) => (
        <div key={c.id} className="rounded-md border border-border bg-card p-2 space-y-2">
          <div className="flex justify-between text-sm">
            <span className="font-semibold">{(c.lbs || 0).toFixed(2)} lbs</span>
            <span className="text-xs text-muted-foreground">
              {c.product_name ? `${c.product_name} · ` : ""}#{c.source_order_number || "—"}{c.production_date ? ` · ${c.production_date}` : ""}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              size="sm"
              variant={decisions[c.id] === "use" ? "default" : "outline"}
              onClick={() => onChange(c.id, "use")}
            >
              Add to this run
            </Button>
            <Button
              type="button"
              size="sm"
              variant={decisions[c.id] === "defer" ? "default" : "outline"}
              onClick={() => onChange(c.id, "defer")}
            >
              Push off
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}