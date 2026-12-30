import React from "react";
import { AlertTriangle } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";

// How far the weight linked is from the weight that came in, as a fraction.
function linkWeightGap(stage, form) {
  const incoming = Number(stage?.input_qty_lbs) || 0;
  const out = Number(form?.output_qty_lbs) || 0;
  return incoming > 0 && out > 0 ? Math.abs(out - incoming) / incoming : 0;
}

// True when the weight linked is more than 10% away from the weight that came in.
export const linkWeightIsOff = (stage, form) => linkWeightGap(stage, form) > 0.1;

// True when the meat weight is the same number as the casing amount: the casing
// quantity was typed into the meat weight field.
export const linkWeightMatchesCasing = (stage, form) =>
  linkWeightIsOff(stage, form) && Number(form?.output_qty_lbs) === Number(form?.casing_qty_lbs);

// More than 25% away needs a supervisor, not just a typed reason.
export const linkWeightNeedsSupervisor = (stage, form) => linkWeightGap(stage, form) > 0.25;

// True while the linking card may not be completed.
export function linkWeightBlocked(stage, form, isSupervisor) {
  if (!linkWeightIsOff(stage, form)) return false;
  if (linkWeightMatchesCasing(stage, form)) return true;
  if (linkWeightNeedsSupervisor(stage, form) && !isSupervisor) return true;
  return !form.link_weight_override_note?.trim();
}

// The reason kept in the card notes when a linked weight far from the incoming weight is accepted.
export function linkOverrideNote(stage, form) {
  const reason = (form?.link_weight_override_note || "").trim();
  if (!reason || !linkWeightIsOff(stage, form)) return "";
  return `Linked ${form.output_qty_lbs} lbs against ${stage.input_qty_lbs} lbs in, reason: ${reason}`;
}

// Guards the meat weight on the linking card, so a casing amount typed into the weight
// field cannot pass unnoticed.
export default function LinkWeightCheck({ stage, form, setForm, isSupervisor }) {
  if (!linkWeightIsOff(stage, form)) return null;
  const matchesCasing = linkWeightMatchesCasing(stage, form);
  const supervisorOnly = !matchesCasing && linkWeightNeedsSupervisor(stage, form) && !isSupervisor;
  return (
    <div className="rounded-lg border-2 border-amber-400 bg-amber-50 p-3 space-y-2">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        <p className="text-sm text-amber-900">
          Meat weight linked of <b>{form.output_qty_lbs} lbs</b> is far from the <b>{stage.input_qty_lbs} lbs</b> that came into linking.{" "}
          {matchesCasing
            ? "It is the same number as the casing amount. Enter the weight of the meat, not the casings used."
            : supervisorOnly
              ? "A difference this large must be approved by a supervisor. Correct the weight, or have a supervisor open this card to complete it."
              : "This is the weight of the meat, not the casings used. Correct it, or explain the difference below to continue."}
        </p>
      </div>
      {!matchesCasing && !supervisorOnly && (
        <Textarea
          value={form.link_weight_override_note || ""}
          onChange={e => setForm(f => ({ ...f, link_weight_override_note: e.target.value }))}
          placeholder="Reason for the difference (required)"
          className="h-20 text-sm bg-white"
        />
      )}
    </div>
  );
}