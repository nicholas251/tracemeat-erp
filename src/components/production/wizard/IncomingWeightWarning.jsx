import React from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { base44 } from "@/api/base44Client";

// Below this share of what was expected, the arriving weight is flagged.
const LOW = 0.75;
const fmt = n => parseFloat(Number(n).toFixed(2));
const sumIn = list => list.reduce((s, x) => s + (Number(x.input_qty_lbs) || 0), 0);

// Backstop on cook and packing cards: warns when the weight arriving is far below what
// went into linking for this cook batch, or what the order planned. A wrong weight
// entered on an earlier card shows up here before the product is counted.
export default function IncomingWeightWarning({ stage, order, product }) {
  const capKey = stage?.capability_key;
  const applies = (capKey === "cooking" || capKey === "packaging") && !stage?.split_from_stage_id;
  const { data: stages = [] } = useQuery({
    queryKey: ["orderStagesForWeightCheck", stage?.order_id],
    queryFn: () => base44.entities.ProductionStage.filter({ order_id: stage.order_id }),
    enabled: applies && !!stage?.order_id,
  });
  if (!applies || !stages.length || (capKey === "packaging" && !product)) return null;

  const arriving = Number(stage.input_qty_lbs) || 0;
  const yieldPct = capKey === "packaging" ? (Number(product?.yield_percent) || 100) : 100;
  let message = null;

  const linkedLbs = sumIn(stages.filter(s => s.capability_key === "linking" && s.cook_batch_lot && s.cook_batch_lot === stage.cook_batch_lot));
  const expectedLbs = linkedLbs * yieldPct / 100;
  if (linkedLbs > 0 && arriving < expectedLbs * LOW) {
    message = capKey === "cooking"
      ? <>Only <b>{fmt(arriving)} lbs</b> arrived at this card, but <b>{fmt(linkedLbs)} lbs</b> went into linking for this cook batch.</>
      : <>This card expects <b>{fmt(arriving)} lbs</b>, but the <b>{fmt(linkedLbs)} lbs</b> that went into linking should give about <b>{fmt(expectedLbs)} lbs</b> at the {yieldPct}% yield set point.</>;
  } else if (capKey === "packaging") {
    const earlierDone = stages.filter(s => s.capability_key !== "packaging").every(s => s.status === "completed");
    const packLbs = sumIn(stages.filter(s => s.capability_key === "packaging" && !s.split_from_stage_id));
    const planLbs = Number(order?.quantity_to_produce) || 0;
    if (earlierDone && planLbs > 0 && packLbs < planLbs * LOW) {
      message = <>The packing cards on this order total <b>{fmt(packLbs)} lbs</b>, but the order planned <b>{fmt(planLbs)} lbs</b>.</>;
    }
  }
  if (!message) return null;

  return (
    <div className="rounded-lg border-2 border-amber-400 bg-amber-50 p-3 flex items-start gap-2">
      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
      <p className="text-sm text-amber-900">
        {message} A weight on an earlier card may have been entered wrong. Check with a supervisor before counting this product.
      </p>
    </div>
  );
}