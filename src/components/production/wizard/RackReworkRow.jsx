import React from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import ProductSearchSelect from "@/components/production-orders/ProductSearchSelect";
import { RECOOK_LOSS } from "@/lib/packYield";

// One rack's rework: the weight pulled, and what happens to it.
export default function RackReworkRow({ rack, row, products = [], onChange }) {
  const disposition = row?.disposition || "recook";
  const lbs = Number(row?.rework_lbs) || 0;

  return (
    <div className="border-t pt-2 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Rack #{rack.rack_number} · Cook batch {rack.cook_batch_number}</p>
          <p className="text-xs text-muted-foreground font-mono truncate">{rack.lot_number} · {rack.rack_lbs} lbs racked</p>
        </div>
        <Input
          type="number" min="0" max={rack.rack_lbs} placeholder="0 lbs"
          value={row?.rework_lbs ?? ""}
          onChange={e => onChange({ rework_lbs: Math.min(Math.max(0, parseFloat(e.target.value) || 0), rack.rack_lbs) })}
          className="h-10 w-28 shrink-0"
        />
      </div>
      {lbs > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Select value={disposition} onValueChange={val => onChange({ disposition: val })}>
            <SelectTrigger className="h-10 bg-slate-200 border-slate-400 text-slate-900"><SelectValue /></SelectTrigger>
            <SelectContent className="bg-slate-100 border-slate-400">
              <SelectItem value="recook">Re-cook on this order</SelectItem>
              <SelectItem value="loss">Mark as loss</SelectItem>
              <SelectItem value="split">Split to another product</SelectItem>
            </SelectContent>
          </Select>
          {disposition === "split" ? (
            <ProductSearchSelect
              products={products}
              value={row?.split_product_id || ""}
              onChange={val => onChange({ split_product_id: val, split_product_name: products.find(p => p.id === val)?.name || "" })}
              className="h-10 text-sm"
            />
          ) : (
            <p className="text-xs text-muted-foreground self-center">
              {disposition === "recook"
                ? `${(lbs * (1 - RECOOK_LOSS)).toFixed(2)} lbs expected back after a ${RECOOK_LOSS * 100}% re-cook loss.`
                : "Leaves the order and is reported as loss."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}