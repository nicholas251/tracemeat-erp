import React from "react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const BUCKET_CATEGORY = {
  beef: "protein", pork: "protein", poultry: "protein", lamb: "protein",
  seasoning: "spice", additive: "spice", casing: "casing", packaging: "packaging",
};

// Bucket picker for one purchase order line: buckets matching the item's category come first.
export default function LineItemBucketSelect({ buckets, category, value, onChange }) {
  const match = BUCKET_CATEGORY[category];
  const suggested = match ? buckets.filter(b => b.category === match) : [];
  const others = buckets.filter(b => !suggested.includes(b));

  return (
    <div className="mb-2">
      <Label className="text-xs">Inventory Bucket *</Label>
      <Select value={value || ""} onValueChange={id => onChange(buckets.find(b => b.id === id))}>
        <SelectTrigger className={value ? "" : "border-destructive"}>
          <SelectValue placeholder="Select the bucket this item goes into..." />
        </SelectTrigger>
        <SelectContent>
          {suggested.map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
          {suggested.length > 0 && others.length > 0 && (
            <div className="px-2 py-1 text-xs text-muted-foreground font-semibold uppercase tracking-wide mt-1">All Buckets</div>
          )}
          {others.map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
          {buckets.length === 0 && (
            <div className="px-2 py-3 text-xs text-muted-foreground text-center">No buckets configured yet.</div>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}