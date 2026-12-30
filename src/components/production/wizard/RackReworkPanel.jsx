import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { RotateCcw } from "lucide-react";
import { loadPackingRacks } from "@/lib/packingRacks";
import { reworkTotal, reworkBreakdown } from "@/lib/packYield";
import RackReworkRow from "./RackReworkRow";

// Sous vide packing: the operator enters rework pulled from each rack and what happens to
// it: re-cooked and packed on this order, marked as loss, or split to another product.
export default function RackReworkPanel({ stage, value = [], onChange, products = [] }) {
  const { data: racks = [] } = useQuery({
    queryKey: ["packingRacks", stage?.id],
    queryFn: () => loadPackingRacks(stage),
    enabled: !!stage?.id,
  });
  if (racks.length === 0) return null;

  const update = (rack, changes) => {
    const current = value.find(r => r.rack_number === rack.rack_number) || { ...rack, rework_lbs: 0, disposition: "recook" };
    const next = { ...current, ...changes };
    const rest = value.filter(r => r.rack_number !== rack.rack_number);
    onChange(next.rework_lbs > 0 ? [...rest, next] : rest);
  };
  const rw = reworkBreakdown(value);

  return (
    <Card>
      <CardContent className="p-4 space-y-3">
        <div className="flex items-start gap-2">
          <RotateCcw className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold">Rework by Rack</p>
            <p className="text-xs text-muted-foreground mt-0.5">Enter any weight pulled from a rack for rework, then choose what happens to it.</p>
          </div>
        </div>
        {racks.map(rack => (
          <RackReworkRow
            key={rack.rack_number}
            rack={rack}
            row={value.find(r => r.rack_number === rack.rack_number)}
            products={products}
            onChange={changes => update(rack, changes)}
          />
        ))}
        <div className="border-t pt-2 space-y-1 text-sm">
          <div className="flex justify-between font-semibold">
            <span>Total rework</span>
            <span>{reworkTotal(value).toFixed(2)} lbs</span>
          </div>
          {rw.recookLbs > 0 && (
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Re-cooked on this order</span>
              <span>{rw.recookLbs.toFixed(2)} lbs, less {rw.recookLossLbs.toFixed(2)} lbs re-cook loss</span>
            </div>
          )}
          {rw.lossLbs > 0 && (
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Marked as loss</span><span>{rw.lossLbs.toFixed(2)} lbs</span>
            </div>
          )}
          {rw.splitLbs > 0 && (
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Split to another product</span><span>{rw.splitLbs.toFixed(2)} lbs</span>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}