import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RotateCcw } from "lucide-react";
import { loadPackingRacks } from "@/lib/packingRacks";
import { reworkTotal } from "@/lib/packYield";

// Sous vide packing: lets the operator hold back rework weight from each rack before the
// rest is packed into gaylords. Rework never reaches finished goods.
export default function RackReworkPanel({ stage, value = [], onChange }) {
  const { data: racks = [] } = useQuery({
    queryKey: ["packingRacks", stage?.id],
    queryFn: () => loadPackingRacks(stage),
    enabled: !!stage?.id,
  });
  if (racks.length === 0) return null;

  const setRework = (rack, raw) => {
    const lbs = Math.min(Math.max(0, parseFloat(raw) || 0), rack.rack_lbs);
    const rest = value.filter(r => r.rack_number !== rack.rack_number);
    onChange(lbs > 0 ? [...rest, { ...rack, rework_lbs: lbs }] : rest);
  };

  return (
    <Card>
      <CardContent className="p-4 space-y-3">
        <div className="flex items-start gap-2">
          <RotateCcw className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold">Rework by Rack</p>
            <p className="text-xs text-muted-foreground mt-0.5">Enter any weight pulled from a rack for rework. It is left out of the gaylords.</p>
          </div>
        </div>
        {racks.map(rack => (
          <div key={rack.rack_number} className="flex items-center justify-between gap-3 border-t pt-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold">Rack #{rack.rack_number} · Cook batch {rack.cook_batch_number}</p>
              <p className="text-xs text-muted-foreground font-mono truncate">{rack.lot_number} · {rack.rack_lbs} lbs racked</p>
            </div>
            <Input
              type="number" min="0" max={rack.rack_lbs} placeholder="0 lbs"
              value={value.find(r => r.rack_number === rack.rack_number)?.rework_lbs ?? ""}
              onChange={e => setRework(rack, e.target.value)}
              className="h-10 w-28 shrink-0"
            />
          </div>
        ))}
        <div className="flex justify-between text-sm font-semibold border-t pt-2">
          <span>Total rework</span>
          <span>{reworkTotal(value).toFixed(2)} lbs</span>
        </div>
      </CardContent>
    </Card>
  );
}