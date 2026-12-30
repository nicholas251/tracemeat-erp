import React from "react";
import { AlertCircle } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";

// Packing more than the raw weight that went into the oven is almost always a counting
// error, so the card cannot be completed without a written reason.
export default function PackOverOvenCheck({ cook, packedLbs, reason, onChange }) {
  return (
    <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-2.5 mt-2 space-y-2">
      <p className="text-sm font-semibold text-destructive flex items-start gap-1.5">
        <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
        {packedLbs.toFixed(2)} lbs packed is more than the {cook.rawLbs.toFixed(2)} lbs that went into the oven. Recheck the count, or go back and correct it.
      </p>
      <Textarea
        value={reason || ""}
        onChange={(e) => onChange(e.target.value)}
        placeholder="If the count is right, explain why (required to complete)"
        className="bg-white text-sm"
        rows={2}
      />
    </div>
  );
}