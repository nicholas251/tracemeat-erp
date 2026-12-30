import React from "react";
import { Button } from "@/components/ui/button";
import { CheckCircle2, ChevronLeft, AlertCircle } from "lucide-react";
import { computePackYield } from "@/lib/packYield";
import PackYieldSummary from "./PackYieldSummary";
import CookLossVariance from "./CookLossVariance";
import PackOverOvenCheck from "./PackOverOvenCheck";

export default function FinalStep({ stage, capKey, stageLabel, resolvedBatches, form, setForm, cookBatch, cookPlan, persistedRacks = [], product, saving, onBack, onComplete }) {
  const isLinking = capKey === "linking";
  const isRacking = capKey === "racking" || capKey === "racking_product";
  const isCooking = capKey === "cooking";
  const isPackaging = capKey === "packaging" && form.case_weights;

  // ── Packaging yield ── packed weight may be more or less than what came from cooling;
  // any amount > 0 can go to inventory and the gain/loss is shown.
  const isPackagingStage = capKey === "packaging";
  const { expectedLbs: packTotalLbs, packedLbs: packAllocatedLbs, diffLbs: packDiffLbs, yieldPct: packYieldPct, cook: packCook, reworkLbs: packReworkLbs, rework: packRework, movedLbs: packMovedLbs } =
    computePackYield(stage, form, product);
  // Everything may be split to another product, leaving nothing packed on this card.
  const packHasOutput = packAllocatedLbs > 0 || packMovedLbs > 0;
  // More packed than went into the oven: needs a written reason before completing.
  const packOverOven = isPackagingStage && !!packCook && packAllocatedLbs > 0 && packCook.actualYield > 100;
  const overOvenOk = !packOverOven || !!(form.over_oven_reason || "").trim();

  const releasedRacks = isRacking && cookPlan?.racks ? cookPlan.racks.filter(r => r.released) : [];
  const releasedLbs = parseFloat(releasedRacks.reduce((s, r) => s + (r.lbs || 0), 0).toFixed(2));
  // Racks already persisted to the smokehouse for this card are the durable source of truth.
  // On re-open, the in-memory cookPlan may not yet reflect them (async rebuild race), which
  // would wrongly keep the Complete button disabled even though racks were released. Count the
  // DB-persisted racks too so a card with released racks can always be completed.
  const persistedReleasedCount = isRacking ? (persistedRacks || []).length : 0;

  const outputLbs = resolvedBatches
    ? resolvedBatches.reduce((s, b) => s + b.batchLbs, 0)
    : isRacking
      ? releasedLbs
      : isCooking && cookBatch
        ? parseFloat((cookBatch.totalLbs * ((Number(product?.yield_percent) || 100) / 100)).toFixed(2))
        : form.output_qty_lbs || stage?.input_qty_lbs || 0;

  const canComplete = isLinking ? !!cookBatch
    : isRacking ? (releasedRacks.length > 0 || persistedReleasedCount > 0 || !!cookPlan?.carriedPartial)
    : isCooking ? !!cookBatch
    : isPackagingStage ? (packHasOutput && overOvenOk && (!isPackaging || (form.case_weights || []).length >= (parseInt(form.packages_produced) || 0)))
    : true;

  return (
    <div className="space-y-5">
      <div className={`rounded-xl border-2 p-4 space-y-3 ${canComplete ? "border-chart-2/30 bg-chart-2/8" : "border-destructive/30 bg-destructive/5"}`}>
        <div className="flex items-center gap-2">
          <CheckCircle2 className={`w-5 h-5 ${canComplete ? "text-chart-2" : "text-muted-foreground"}`} />
          <p className={`font-bold text-base ${canComplete ? "text-chart-2" : "text-muted-foreground"}`}>
            {canComplete ? `Ready to complete ${stageLabel}` : `Review required`}
          </p>
        </div>

        <div className="flex items-center justify-between bg-white/60 rounded-lg px-3 py-2">
          <span className="text-sm text-muted-foreground">Output quantity</span>
          <span className="font-bold text-lg">{outputLbs} lbs</span>
        </div>

        {isLinking && cookBatch && (
          <div className="space-y-1.5 pt-1">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Cook Batch Lot</span>
              <span className="font-mono font-bold">{cookBatch.lotNumber}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Batch Qty</span>
              <span className="font-semibold">{cookBatch.totalQty} lbs</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Linking Batches</span>
              <span className="font-semibold">{cookBatch.selectedStageIds?.length || 1}</span>
            </div>
          </div>
        )}
        {isLinking && !cookBatch && (
          <p className="text-sm text-destructive font-medium flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4" /> No cook batch assembled — go back to build one.
          </p>
        )}
        {capKey === "packaging" && (
          <div className="space-y-1.5 pt-1">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">{product?.finished_product_unit === "gaylords" ? "Gaylords" : "Cases"} (Finished Product)</span>
              <span className="font-semibold">{form.packages_produced || 0}</span>
            </div>
            {packReworkLbs > 0 && [
              ["Rework re-cooked on this order", packRework.recookLbs],
              ["Re-cook loss (25%)", packRework.recookLossLbs],
              ["Rework marked as loss", packRework.lossLbs],
              ["Rework split to another product", packRework.splitLbs],
            ].filter(([, lbs]) => lbs > 0).map(([label, lbs]) => (
              <div key={label} className="flex justify-between text-sm">
                <span className="text-muted-foreground">{label}</span>
                <span className="font-semibold">{lbs.toFixed(2)} lbs</span>
              </div>
            ))}
            <PackYieldSummary
              expectedLbs={packTotalLbs}
              packedLbs={packAllocatedLbs}
              diffLbs={packDiffLbs}
              yieldPct={packYieldPct}
            />
            {packCook && packAllocatedLbs > 0 && <CookLossVariance cook={packCook} />}
            {packOverOven && (
              <PackOverOvenCheck
                cook={packCook}
                packedLbs={packAllocatedLbs}
                reason={form.over_oven_reason}
                onChange={(v) => setForm(f => ({ ...f, over_oven_reason: v }))}
              />
            )}
            {form.finished_product_splits && Array.isArray(form.finished_product_splits) && form.finished_product_splits.length > 0 && (
              <div className="space-y-1 pt-1">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Split: new packing cards</p>
                {form.finished_product_splits.map((split, i) => {
                  const splitData = typeof split === 'string' ? JSON.parse(split) : split;
                  return (
                    <div key={i} className="flex items-center justify-between bg-white/60 rounded px-2.5 py-1.5 text-xs">
                      <span className="font-semibold">{splitData?.product_name || 'Unknown'}</span>
                      <span className="text-muted-foreground">{(Number(splitData?.lbs) || 0).toFixed(2)} lbs</span>
                    </div>
                  );
                })}
              </div>
            )}
            {form.remainder_is_loss && (Number(form.remainder_loss_lbs) || 0) > 0 && (
              <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 text-xs mt-1">
                <span className="font-semibold text-amber-900">Not carry-over (recorded as loss)</span>
                <span className="text-amber-700">{(Number(form.remainder_loss_lbs) || 0).toFixed(2)} lbs</span>
              </div>
            )}
            {form.unfinished_allocated && (Number(form.unfinished_remainder_lbs) || 0) > 0 && (
              <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 text-xs mt-1">
                <span className="font-semibold text-amber-900">Unfinished case (carry-over)</span>
                <span className="text-amber-700">{(Number(form.unfinished_remainder_lbs) || 0).toFixed(2)} lbs</span>
              </div>
            )}
          </div>
        )}
        {/* Racking: list released racks (each goes individually to the smokehouse) */}
        {isRacking && (
          releasedRacks.length > 0 ? (
            <div className="space-y-1.5 pt-1">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Racks Released</span>
                <span className="font-semibold">{releasedRacks.length}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Racking Lot</span>
                <span className="font-mono font-semibold">{cookPlan?.lotNumber || "—"}</span>
              </div>
              <div className="space-y-1 pt-1">
                {releasedRacks.map((r) => (
                  <div key={r.rackNumber} className="flex items-center justify-between bg-white/60 rounded px-2.5 py-1.5 text-xs">
                    <span className="font-semibold">Rack #{r.rackNumber}</span>
                    <span className="text-muted-foreground">{r.lbs} lbs</span>
                  </div>
                ))}
              </div>
            </div>
          ) : cookPlan?.carriedPartial ? (
            <div className="space-y-1.5 pt-1">
              <p className="text-sm text-chart-1 font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> Partial carried over to next card ({cookPlan.carriedPartial.lbs} lbs).
              </p>
            </div>
          ) : (
            <p className="text-sm text-destructive font-medium flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4" /> No racks resolved — release a rack or carry over the partial.
            </p>
          )
        )}

        {/* Cooking: cook batch assembled from released racks */}
        {isCooking && cookBatch && (
          <div className="space-y-1.5 pt-1">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Cook Batch Lot</span>
              <span className="font-mono font-semibold">{cookBatch.lotNumber}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Raw Weight In</span>
              <span className="font-semibold">{cookBatch.totalLbs} lbs</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Cook Yield</span>
              <span className="font-semibold">{Number(product?.yield_percent) || 100}%</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Racks in Oven</span>
              <span className="font-semibold">{cookBatch.racksCount ?? cookBatch.rackIds.length}</span>
            </div>
            <div className="space-y-1.5 pt-1">
              {cookBatch.racks.map((r, i) => {
                const contribs = (r.lot_contributions || []).filter(c => (c.lbs || 0) > 0);
                const isMixed = contribs.length > 1;
                return (
                  <div key={r.id} className="bg-white/60 rounded px-2.5 py-2 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">
                        Oven Rack #{r.oven_position || i + 1}
                        {r.order_number && <span className="text-muted-foreground font-normal ml-1.5">· Order #{r.order_number}</span>}
                      </span>
                      <span className="text-muted-foreground font-semibold">{r.lbs} lbs</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {contribs.map((c, ci) => (
                        <span key={ci} className="inline-flex items-center gap-1 font-mono text-[10px] bg-muted/60 rounded px-1.5 py-0.5">
                          {c.lot_number || "—"}: {c.lbs} lbs
                        </span>
                      ))}
                    </div>
                    {isMixed && (
                      <p className="text-[10px] text-amber-700">Mixed-lot rack — {contribs.length} batches</p>
                    )}
                  </div>
                );
              })}
            </div>
            {cookBatch.isMixedLot && (
              <p className="text-[11px] text-amber-700 flex items-center gap-1.5 pt-0.5">
                <AlertCircle className="w-3.5 h-3.5" /> Mixed-lot batch — {cookBatch.sourceLots.length} lots combined.
              </p>
            )}
          </div>
        )}
      </div>

      {resolvedBatches && resolvedBatches.map(b => (
        <div key={b.batchNumber} className="space-y-1.5">
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
            Batch #{b.batchNumber} — {b.batchLbs} lbs
          </p>
          <div className="rounded-xl border divide-y text-sm overflow-hidden">
            {b.ingredients.map((ing, i) => (
              <div key={i} className="px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{ing.bucket_name}</span>
                  <span className="text-muted-foreground text-xs font-medium">
                    {(ing.lot_allocations?.reduce((s, a) => s + (Number(a.actual_lbs) || 0), 0) || 0).toFixed(2)} lbs
                  </span>
                </div>
                {ing.lot_allocations?.map((a, ai) => (
                  <div key={ai} className="flex justify-between text-xs text-muted-foreground mt-0.5 pl-2">
                    <span className="font-mono">{a.lot_number}</span>
                    <span>{a.actual_lbs} lbs</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      ))}

       {!resolvedBatches && Object.keys(form).length > 0 && (
         <div className="rounded-xl border divide-y text-sm overflow-hidden">
           {Object.entries(form).filter(([, v]) => v !== "" && v !== null && v !== undefined).map(([k, v]) => {
             if (k === 'finished_product_splits') return null;
             // Racking shows its authoritative batch lot (…-RACK-B<n>) in the "Racking Lot"
             // row above. The generic form.output_lot_number can hold a non-suffixed value,
             // so hide it here to avoid a misleading mismatch.
             if (isRacking && k === 'output_lot_number') return null;
             if (Array.isArray(v)) return null;
             if (typeof v === 'object') return null;
             return (
               <div key={k} className="flex items-center justify-between px-3 py-2.5">
                 <span className="text-muted-foreground capitalize">{k.replace(/_/g, " ")}</span>
                 <span className="font-semibold">{typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)}</span>
               </div>
             );
           })}
         </div>
       )}

      <div className="flex gap-3 pt-1">
        <Button variant="outline" className="gap-2 h-11 px-5" onClick={onBack}>
          <ChevronLeft className="w-4 h-4" /> Back
        </Button>
        <Button
          className="flex-1 gap-2 h-12 text-base font-bold bg-chart-2 hover:bg-chart-2/90"
          onClick={onComplete}
          disabled={saving || !canComplete}
        >
          <CheckCircle2 className="w-5 h-5" />
          {saving ? "Completing…" : `Complete ${stageLabel}`}
        </Button>
      </div>
    </div>
  );
}