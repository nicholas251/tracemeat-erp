import React from "react";
import { AlertTriangle } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";

// True when the weight linked is more than 10% away from the weight that came in.
export function linkWeightIsOff(stage, form) {
  const incoming = Number(stage?.input_qty_lbs) || 0;
  const out = Number(form?.output_qty_lbs) || 0;
  return incoming > 0 && out > 0 && Math.abs(out - incoming) / incoming > 0.1;
}

// Requires a reason when the linked weight is far from what came into linking,
// so a casing amount typed into the weight field cannot pass unnoticed.
export default function LinkWeightCheck({ stage, form, setForm }) {
  if (!linkWeightIsOff(stage, form)) return null;
  return (
    <div className="rounded-lg border-2 border-amber-400 bg-amber-50 p-3 space-y-2">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        <p className="text-sm text-amber-900">
          Meat weight linked of <b>{form.output_qty_lbs} lbs</b> is far from the <b>{stage.input_qty_lbs} lbs</b> that came into linking.
          This is the weight of the meat, not the casings used. Correct it, or explain the difference below to continue.
        </p>
      </div>
      <Textarea
        value={form.link_weight_override_note || ""}
        onChange={e => setForm(f => ({ ...f, link_weight_override_note: e.target.value }))}
        placeholder="Reason for the difference (required)"
        className="h-20 text-sm bg-white"
      />
    </div>
  );
}