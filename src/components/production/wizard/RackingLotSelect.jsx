import React from "react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// Supervisor override: pull the protein from one chosen lot instead of the oldest.
export default function RackingLotSelect({ lots, value, onChange }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs font-semibold">Lot to pull from (supervisor)</Label>
      <Select value={value || "auto"} onValueChange={(id) => onChange(id === "auto" ? "" : id)}>
        <SelectTrigger className="h-10 bg-slate-200 border-slate-400">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="auto">Oldest lot first (automatic)</SelectItem>
          {lots.map((l) => (
            <SelectItem key={l.id} value={l.id}>
              Lot {l.lot_number || "no number"} · {Number(l.available_qty).toFixed(1)} lbs available
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}