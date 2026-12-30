import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, ChevronRight } from "lucide-react";

const fmt = (d) => new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Completed steps of an order, tucked away until opened, each showing what it recorded.
export default function CompletedStagesList({ orderId, stages }) {
  const [open, setOpen] = useState(false);

  // Finished goods made by this order's packing cards.
  const { data: fgItems = [] } = useQuery({
    queryKey: ["orderFgItems", orderId],
    queryFn: () => base44.entities.InventoryItem.filter({ batch_id: orderId }),
    enabled: open,
  });

  if (stages.length === 0) return null;
  const sorted = [...stages].sort((a, b) => a.step_number - b.step_number);

  return (
    <div className="mb-3">
      <button onClick={() => setOpen(o => !o)} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        <span className="font-semibold text-chart-2">{stages.length}</span> step{stages.length === 1 ? "" : "s"} completed
        <span className="underline ml-1">{open ? "Hide" : "View"}</span>
      </button>

      {open && (
        <div className="mt-2 space-y-2">
          {sorted.map(stage => {
            const fg = fgItems.filter(i => i.source_stage_id === stage.id);
            return (
              <div key={stage.id} className="rounded-lg border border-chart-2/30 bg-chart-2/5 p-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="flex items-center gap-1 text-sm font-bold">
                    <CheckCircle2 className="w-4 h-4 text-chart-2" /> {stage.capability_name}
                  </span>
                  <span className="text-muted-foreground">Step {stage.step_number}</span>
                  {stage.completed_at && <span className="text-muted-foreground">Completed {fmt(stage.completed_at)}</span>}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                  {stage.input_qty_lbs > 0 && <span><span className="font-semibold text-foreground">{stage.input_qty_lbs} lbs</span> in</span>}
                  {stage.output_qty_lbs > 0 && <span><span className="font-semibold text-foreground">{stage.output_qty_lbs} lbs</span> out</span>}
                  {stage.racks_count > 0 && <span>{stage.racks_count} racks</span>}
                  {stage.input_lot_number && <span>From lot <span className="font-mono text-foreground">{stage.input_lot_number}</span></span>}
                  {stage.output_lot_number && <span>Lot <span className="font-mono text-foreground">{stage.output_lot_number}</span></span>}
                </div>
                {fg.map(i => (
                  <p key={i.id} className="text-foreground">
                    In finished goods: <span className="font-semibold">{i.product_name}</span> · lot <span className="font-mono">{i.lot_number}</span> · {i.original_quantity_lbs} lbs packed
                    {i.expiry_date ? ` · expires ${i.expiry_date}` : ""}
                  </p>
                ))}
                {stage.notes && <p className="text-muted-foreground">{stage.notes}</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}