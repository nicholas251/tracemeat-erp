import React from "react";
import { caseWeightOf } from "@/lib/caseWeight";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CheckCircle2, ChevronLeft, Play, AlertCircle } from "lucide-react";
import IngredientLotPicker from "../blending/IngredientLotPicker";
import LinkingCookBatchBuilder from "./LinkingCookBatchBuilder";
import RackReleaseBuilder from "./RackReleaseBuilder";
import SmokehouseCookBatchBuilder from "./SmokehouseCookBatchBuilder";
import LinkedCookBatchSummary from "./LinkedCookBatchSummary";
import CarryOverPicker from "./CarryOverPicker";
import UnfinishedCaseAllocator from "./UnfinishedCaseAllocator";
import RackReworkPanel from "./wizard/RackReworkPanel";
import { reworkBreakdown } from "@/lib/packYield";
import FieldInput from "./wizard/FieldInput";
import FinalStepComponent from "./wizard/FinalStep";
import { ProgressBar, NavButtons } from "./wizard/WizardNav";

// Re-exported so existing imports from this module keep working after the split.
export const FinalStep = FinalStepComponent;
export { ProgressBar, NavButtons, FieldInput };

import BlendInputSummary from "@/components/production/wizard/BlendInputSummary";
import ChopWeightCheck from "@/components/production/wizard/ChopWeightCheck";
import RackingProteinPicker from "@/components/production/wizard/RackingProteinPicker";
import { chopIsOverweight } from "@/lib/chopWeight";
import LinkWeightCheck, { linkWeightBlocked } from "@/components/production/wizard/LinkWeightCheck";
import { useSupervisorAccess } from "@/hooks/useSupervisorAccess";

export function IntroStep({ stage, capKey, stageLabel, resolvedBatches, measureSteps, product, saving, onStart, usesIngredientBatches }) {
  const isAlreadyStarted = stage?.status === "in_progress";
  const isCooking = capKey === "cooking";
  return (
    <div className="space-y-5">
      <div className="rounded-xl bg-chart-1/10 border border-chart-1/20 p-5 space-y-4">
        <div>
          <p className="font-bold text-chart-1 text-base">
            {isAlreadyStarted ? `Continue ${stageLabel}` : `Ready to start ${stageLabel}`}
          </p>
          <p className="text-sm text-muted-foreground mt-0.5">
            {isCooking && stage?.cook_batch_lot
              ? <><span className="font-semibold text-foreground">{stage?.input_qty_lbs} lbs · {stage?.racks_count || 0} rack(s)</span> from linking</>
              : isCooking
              ? "Select released racks to load into an oven and build a cook batch."
              : <><span className="font-semibold text-foreground">{stage?.input_qty_lbs} lbs</span> entering this stage</>}
          </p>
          {stage?.split_from_product_name && (
            <p className="text-xs text-muted-foreground mt-1">
              Split from <span className="font-semibold text-foreground">{stage.split_from_product_name}</span>
            </p>
          )}
        </div>

        {capKey === "chopping" && <BlendInputSummary stage={stage} />}

        {usesIngredientBatches && resolvedBatches && (
          <div className="space-y-2">
            <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Batches to Complete</p>
            {resolvedBatches.map(b => (
              <div key={b.batchNumber} className="flex items-center gap-3 bg-white/50 rounded-lg px-3 py-2.5">
                <span className="w-7 h-7 rounded-full bg-chart-1/20 text-chart-1 text-sm flex items-center justify-center font-bold shrink-0">{b.batchNumber}</span>
                <span className="font-semibold text-sm">{b.batchLbs} lbs</span>
                <span className="text-muted-foreground text-sm">· {b.ingredients.length} ingredient{b.ingredients.length !== 1 ? "s" : ""}</span>
              </div>
            ))}
          </div>
        )}

        {!usesIngredientBatches && measureSteps.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Steps in this stage</p>
            {measureSteps.map((s, i) => (
              <div key={s.id} className="flex items-center gap-3 bg-white/50 rounded-lg px-3 py-2.5">
                <span className="w-7 h-7 rounded-full bg-chart-1/20 text-chart-1 text-sm flex items-center justify-center font-bold shrink-0">{i + 1}</span>
                <span className="text-sm font-medium">{s.label}</span>
              </div>
            ))}
          </div>
        )}

        {usesIngredientBatches && !resolvedBatches && (
          <p className="text-sm text-muted-foreground">Loading batch plan...</p>
        )}
      </div>

      <Button
        className="w-full h-12 text-base gap-2 font-semibold"
        onClick={onStart}
        disabled={saving || (usesIngredientBatches && !resolvedBatches)}
      >
        <Play className="w-5 h-5" />
        {isAlreadyStarted ? `Continue ${stageLabel}` : `Start ${stageLabel}`}
      </Button>
    </div>
  );
}

export function BatchConfirmStep({ batch, batchIdx, totalBatches, progressPct, onUpdateIngredient, onConfirmIngredient, allConfirmed, onBack, onComplete, saving }) {
  return (
    <div className="space-y-5">
      <ProgressBar current={batch.batchNumber} total={totalBatches} pct={progressPct} label="Batch" />

      <div className="rounded-xl bg-muted/40 border px-4 py-3 flex items-center justify-between">
        <div>
          <p className="font-bold text-base">Blend Batch #{batch.batchNumber}</p>
          <p className="text-sm text-muted-foreground">{batch.batchLbs} lbs</p>
        </div>
        {allConfirmed && (
          <CheckCircle2 className="w-5 h-5 text-chart-2" />
        )}
      </div>

      {batch.ingredients.length > 0 && (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Confirm each ingredient</p>
          {batch.ingredients.map((ing, ingIdx) => (
            <Card key={ingIdx} className={`border-2 transition-colors ${ing.confirmed ? "border-chart-2/40 bg-chart-2/5" : "border-border"}`}>
              <CardContent className="p-4">
                <IngredientLotPicker
                  ing={ing}
                  disabled={ing.confirmed}
                  onChange={(field, value) => onUpdateIngredient(batchIdx, ingIdx, field, value)}
                  onConfirm={() => onConfirmIngredient(batchIdx, ingIdx)}
                />
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <div className="flex gap-3 pt-1">
        <Button variant="outline" className="gap-2 h-11 px-5" onClick={onBack} disabled={saving}>
          <ChevronLeft className="w-4 h-4" /> Back
        </Button>
        <Button
          className="flex-1 gap-2 h-11 text-base font-semibold bg-chart-2 hover:bg-chart-2/90"
          disabled={!allConfirmed || saving}
          onClick={onComplete}
        >
          <CheckCircle2 className="w-4 h-4" />
          {saving ? "Saving…" : `Complete Batch #${batch.batchNumber}`}
        </Button>
      </div>
    </div>
  );
}

export function MeasureStep({ stepDef, stepIndex, totalSteps, progressPct, form, setForm, casingBuckets, cureInventory = [], compatibleHotdogProducts = [], capKey, stage, product, cookBatch, setCookBatch, cookPlan, setCookPlan, openPartialRack = null, rackCapacityLbs = 0, isFinalRacking = true, rackDefaultLot = "", persistedRacks = [], onReleaseRack, onUnreleaseRack, onBack, onNext, isLast, autoCalculatedCases = 0 }) {
  const [spiceShortNotes, setSpiceShortNotes] = React.useState("");
  const [caseWeights, setCaseWeights] = React.useState(form.case_weights || []);
  const isSupervisor = useSupervisorAccess();

  React.useEffect(() => {
    const defaults = {};
    for (const field of stepDef.fields) {
      if (field.defaultValue !== undefined && (form[field.key] === undefined || form[field.key] === "")) {
        defaults[field.key] = field.defaultValue;
      }
      if (field.key === "temperature_f" && stage?.temperature_c && !form.temperature_f) {
        defaults[field.key] = parseFloat(((stage.temperature_c * 9/5) + 32).toFixed(2));
      }
    }
    if (Object.keys(defaults).length > 0) {
      setForm(f => ({ ...defaults, ...f }));
    }
  }, [stepDef.id]);
  const isLinking = capKey === "linking" && stepDef.id === "linking";
  // Merging linking batches into one cook batch uses casings for each of them.
  const linkBatchCount = cookBatch?.selectedStageIds?.length || 1;
  const autoCasing = React.useRef(null);
  React.useEffect(() => {
    const perBatch = Number(product?.casing_qty_per_batch_lbs) || 0;
    if (!isLinking || !perBatch || !cookBatch) return;
    const scaled = parseFloat((perBatch * linkBatchCount).toFixed(3));
    if (linkBatchCount > 1 || form.casing_qty_lbs === autoCasing.current) {
      autoCasing.current = scaled;
      setForm(f => ({ ...f, casing_qty_lbs: scaled }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkBatchCount, !!cookBatch]);
  const isRacking = (capKey === "racking" || capKey === "racking_product" || capKey === "fryer_rack") && stepDef.id === "racking";
  const isFlatten = capKey === "flatten" && stepDef.id === "flatten";
  const isFryStep = capKey === "fryer_rack" && stepDef.id === "fry";
  // Racking as the flow's first step (no tumbling before it): raw protein is deducted here.
  const isRawRacking = isRacking && capKey === "racking_product" && Number(stage?.step_number) === 1 && !stage?.source_tumble_stage_id;
  const isPackaging = capKey === "packaging" && stepDef.id === "packaging" && product?.varied_weights;
  const isMixerInputs = capKey === "mixer" && stepDef.id === "mixer_inputs";

  const spiceField = stepDef.fields.find(f => f.type === "spice_mix_picker");
  const spiceValue = spiceField ? form[spiceField.key] : null;
  const spiceTotalAllocated = spiceValue?.lots
    ? spiceValue.lots.reduce((s, l) => s + (Number(l.spice_mix_qty_lbs) || 0), 0)
    : (Number(spiceValue?.spice_mix_qty_lbs) || 0);
  const spiceRequired = spiceField?.requiredLbs || 0;
  const spiceIsShort = spiceRequired > 0 && spiceTotalAllocated > 0 && spiceTotalAllocated < spiceRequired - 0.001;
  const spiceBlocksNext = spiceIsShort && !spiceShortNotes?.trim();

  const isChopStep = capKey === "chopping" && stepDef.id === "bowl_prep";
  const chopNeedsNote = isChopStep && chopIsOverweight(stage, form) && !form.chop_weight_override_note?.trim();

  const isCookStage = capKey === "cooking" && stepDef.id === "cook";
  const cookTempEntered = isCookStage && form.temperature_f !== undefined && form.temperature_f !== "";
  // Cooking must reach the 165°F food-safety minimum — hard gate, no override.
  const cookTempTooLow = cookTempEntered && Number(form.temperature_f) < 165;
  // Cooking now requires the operator to assemble a cook batch from released racks first.
  const cookNeedsBatch = isCookStage && !cookBatch;

  const isChillStage = capKey === "chilling" && stepDef.id === "chill";
  const chillTempEntered = isChillStage && form.temperature_f !== undefined && form.temperature_f !== "";
  // Chilling must drop to 40°F or lower — hard gate, no override.
  const chillTempTooHigh = chillTempEntered && Number(form.temperature_f) > 40;

  // ── Packaging remainder (for "Allocate to Unfinished Case") ─────────────────
  // Effective input = stage input + any carry-over pulled in. Remainder = effective
  // input minus the main-product full cases minus any split-to-other-product lbs.
  const caseWeightLbs = caseWeightOf(product);
  // Varied-weight products: one weight entry per case packed.
  const caseCount = parseInt(form.packages_produced) || 0;
  const carryoverLbs = (form.carryover_records || []).reduce((s, r) => s + (r.lbs || 0), 0);
  // Rework that leaves this card: marked as loss, split to another product, or lost in
  // the re-cook. Re-cooked rework itself stays and is packed here.
  const reworkLbs = reworkBreakdown(form.rack_rework).removedLbs;
  const reworkNeedsProduct = (form.rack_rework || []).some(r => r.disposition === "split" && !r.split_product_id);
  const effectiveInputLbs = Math.max(0, (stage?.input_qty_lbs || 0) + carryoverLbs - reworkLbs);
  const mainCaseLbs = (Number(form.packages_produced) || 0) * caseWeightLbs;
  const splitLbs = (form.finished_product_splits || []).reduce((s, sp) => {
    const parsed = typeof sp === "string" ? JSON.parse(sp) : sp;
    return s + (Number(parsed.lbs) || 0);
  }, 0);
  const packagingRemainderLbs = Math.max(0, parseFloat((effectiveInputLbs - mainCaseLbs - splitLbs).toFixed(2)));
  // If the operator changes cases/splits/carry-over after parking a remainder, the stored
  // amount goes stale — clear the allocation so they re-confirm against the new remainder.
  React.useEffect(() => {
    if ((form.unfinished_allocated && Math.abs((form.unfinished_remainder_lbs || 0) - packagingRemainderLbs) > 0.001)
      || (form.remainder_is_loss && Math.abs((form.remainder_loss_lbs || 0) - packagingRemainderLbs) > 0.001)) {
      setForm(f => ({ ...f, unfinished_allocated: false, unfinished_remainder_lbs: 0, unfinished_remainder_lots: [], remainder_is_loss: false, remainder_loss_lbs: 0 }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packagingRemainderLbs]);
  // Lot breakdown for the parked carry-over. The remainder is only PART of the effective
  // input (the rest became finished cases), so we must apportion the actual remainder
  // lbs across the contributing lots — never list lots at their full incoming weight, or
  // an already-consumed carry-over would falsely re-appear as a fresh remainder.
  const remainderSourceLots = [
    ...((stage?.sub_batches || []).length
      ? stage.sub_batches.map(sb => ({ lot_number: sb.lot_number, lbs: sb.qty_lbs || 0 }))
      : (stage?.input_lot_number ? [{ lot_number: stage.input_lot_number, lbs: stage?.input_qty_lbs || 0 }] : [])),
    ...(form.carryover_records || []).flatMap(r => r.lot_contributions || []),
  ].filter(l => (l.lbs || 0) > 0);
  const remainderSourceTotal = remainderSourceLots.reduce((s, l) => s + (l.lbs || 0), 0);
  const packagingRemainderLots = remainderSourceTotal > 0
    ? remainderSourceLots.map(l => ({
        lot_number: l.lot_number,
        lbs: parseFloat(((l.lbs / remainderSourceTotal) * packagingRemainderLbs).toFixed(2)),
      })).filter(l => l.lbs > 0)
    : [];

  // Out-of-range temperatures can be signed off with initials.
  const tempInitials = !!(form.temp_initials || "").trim();
  // Casings must be recorded at linking unless the product uses none.
  const casingOk = !!product?.no_casings || (!!form.casing_bucket_id && Number(form.casing_qty_lbs) > 0);
  // Chopping can't finish without the spice and cure the product calls for.
  const chopMissing = [
    isFlatten && !form.protein_bucket_id && "choose the protein bucket being flattened",
    isFlatten && !(Number(form.output_qty_lbs) > 0) && "enter the weight flattened",
    isFryStep && spiceTotalAllocated <= 0 && "assign the spice mix",
    ...(isChopStep ? [
    spiceRequired > 0 && spiceTotalAllocated <= 0 && "assign the spice mix",
    product?.cure_bucket_id && Number(product?.chop_cure_lbs) > 0 && !(Number(form.cure_amount_lbs) > 0) && "enter the cure added",
  ] : [])].filter(Boolean);

  // Splitting can never pack more weight than is available to this packing job.
  const packOverLbs = capKey === "packaging" && splitLbs > 0
    ? parseFloat((mainCaseLbs + splitLbs - effectiveInputLbs).toFixed(2)) : 0;
  const packOver = packOverLbs > 0.01;

  // Going over is allowed: the weight from cooling is calculated, so the real count wins
  // and shows as a yield gain.
  const linkNeedsNote = isLinking && linkWeightBlocked(stage, form, isSupervisor);
  const canProceed = (isLinking ? (!!cookBatch && casingOk && !linkNeedsNote)
     : isRacking ? ((cookPlan?.racks?.some(r => r.released) || !!cookPlan?.carriedPartial) && (!isRawRacking || !!form.protein_bucket_id))
     : isPackaging ? !reworkNeedsProduct && (caseCount > 0 || form.unfinished_allocated || splitLbs > 0) && (packagingRemainderLbs <= 0.001 || !!form.unfinished_allocated || !!form.remainder_is_loss) && caseWeights.slice(0, caseCount).filter(c => c?.weight_lbs > 0).length === caseCount
     : isMixerInputs ? (!!form.pork_lot_confirmed && (stage?.binder_lot_number ? !!form.binder_lot_confirmed : false))
     : isCookStage ? (cookTempEntered && (!cookTempTooLow || tempInitials) && !cookNeedsBatch)
     : isChillStage ? (chillTempEntered && (!chillTempTooHigh || tempInitials))
     : !spiceBlocksNext && !chopNeedsNote && chopMissing.length === 0);

  return (
    <div className="space-y-5">
      <ProgressBar current={stepIndex + 1} total={totalSteps} pct={progressPct} label="Step" />

      <div className="rounded-xl bg-muted/40 border px-4 py-3">
        <p className="font-bold text-base">{stepDef.label}</p>
        <p className="text-xs text-muted-foreground mt-0.5">Step {stepIndex + 1} of {totalSteps}</p>
      </div>

      {capKey === "chopping" && <BlendInputSummary stage={stage} />}

      {capKey === "packaging" && stepDef.id === "packaging" && (
        <CarryOverPicker
          product={product}
          orderId={stage?.order_id}
          selectedIds={form.carryover_ids || []}
          onChange={(ids, records) => {
            const addedLbs = records.reduce((s, r) => s + (r.lbs || 0), 0);
            const baseLbs = stage?.input_qty_lbs || 0;
            setForm(f => ({
              ...f,
              carryover_ids: ids,
              carryover_records: records,
              output_qty_lbs: parseFloat((baseLbs + addedLbs).toFixed(2)),
            }));
          }}
        />
      )}

      {capKey === "packaging" && stepDef.id === "packaging" && product?.is_sous_vide && (
        <RackReworkPanel
          stage={stage}
          value={form.rack_rework || []}
          products={compatibleHotdogProducts}
          onChange={rows => {
            // Rework comes out of the weight available to pack, so lower the count if needed.
            const maxCases = Math.max(0, Math.floor(((stage?.input_qty_lbs || 0) + carryoverLbs - reworkBreakdown(rows).removedLbs - splitLbs + 0.001) / (caseWeightLbs || 1)));
            setForm(f => ({
              ...f,
              rack_rework: rows,
              ...(caseWeightLbs > 0 && (Number(f.packages_produced) || 0) > maxCases ? { packages_produced: maxCases } : {}),
            }));
          }}
        />
      )}

      {stepDef.fields.length > 0 && (
        <div className="space-y-4">
          {stepDef.fields.map(field => (
           <FieldInput
             key={field.key}
             field={field.disabledWhen ? { ...field, disabled: field.disabledWhen(form) }
               // Live packing math: follows the rework and count as they are entered.
               : capKey === "packaging" && field.key === "packages_produced" && caseWeightLbs > 0
                 ? { ...field, hint: `${effectiveInputLbs.toFixed(2)} lbs to pack${reworkLbs > 0 ? ` after ${reworkLbs.toFixed(2)} lbs out for rework` : ""} · ${Number(form.packages_produced) || 0} entered = ${mainCaseLbs.toFixed(2)} lbs · ${packagingRemainderLbs.toFixed(2)} lbs remainder` }
                 : field}
             value={form[field.key]}
             casingBuckets={casingBuckets}
             cureInventory={cureInventory}
             compatibleHotdogProducts={compatibleHotdogProducts}
             totalLbs={
               capKey === "packaging"
                 ? Math.max(0, parseFloat((((form.output_qty_lbs || stage?.input_qty_lbs || 0) - reworkLbs - ((Number(form.packages_produced) || 0) * caseWeightLbs)).toFixed(2))))
                 : (form.output_qty_lbs || stage?.input_qty_lbs || 0)
             }
             remainingCases={capKey === "packaging" ? (reworkLbs > 0 ? Math.floor(((stage?.input_qty_lbs || 0) - reworkLbs) / (caseWeightLbs || 1)) : autoCalculatedCases) - (Number(form.packages_produced) || 0) : 0}
             spiceShortNotes={spiceShortNotes}
             onSpiceShortNotesChange={setSpiceShortNotes}
             onChange={val => {
                if (field.type === "spice_mix_picker") {
                  setForm(f => ({
                    ...f,
                    spice_mix: val,
                    spice_mix_id: val.spice_mix_id || "",
                    spice_mix_name: val.spice_mix_name || "",
                    spice_mix_lot_number: val.spice_mix_lot_number || "",
                    spice_mix_qty_lbs: val.spice_mix_qty_lbs || 0,
                    // Fryer: the spice mix is combined with the product, so the racked weight includes it.
                    ...(isFryStep ? { output_qty_lbs: parseFloat(((stage?.input_qty_lbs || 0) + (val.lots || []).reduce((s, l) => s + (Number(l.spice_mix_qty_lbs) || 0), 0)).toFixed(2)) } : {}),
                  }));
                } else if (field.type === "finished_product_split") {
                  // The main product's cases are kept exactly as entered; splits may go over
                  // the expected weight and the difference is reported as yield.
                  setForm(f => ({ ...f, [field.key]: val }));
                } else {
                  setForm(f => ({ ...f, [field.key]: val }));
                }
              }}
              onCasingSelect={(id, name) => setForm(f => ({ ...f, casing_bucket_id: id, casing_bucket_name: name }))}
            />
          ))}
        </div>
      )}

      {isChopStep && <ChopWeightCheck stage={stage} form={form} setForm={setForm} />}

      {isLinking && <LinkWeightCheck stage={stage} form={form} setForm={setForm} isSupervisor={isSupervisor} />}

      {capKey === "packaging" && stepDef.id === "packaging" && (
        <div className="space-y-4">
          <UnfinishedCaseAllocator
            remainderLbs={packagingRemainderLbs}
            caseWeightLbs={caseWeightLbs}
            lotContributions={packagingRemainderLots}
            allocated={!!form.unfinished_allocated}
            isLoss={!!form.remainder_is_loss}
            onLoss={() => setForm(f => ({ ...f, remainder_is_loss: true, remainder_loss_lbs: packagingRemainderLbs, unfinished_allocated: false, unfinished_remainder_lbs: 0, unfinished_remainder_lots: [] }))}
            onReset={() => setForm(f => ({ ...f, remainder_is_loss: false, remainder_loss_lbs: 0, unfinished_allocated: false, unfinished_remainder_lbs: 0, unfinished_remainder_lots: [] }))}
            onAllocate={() => setForm(f => ({
              ...f,
              remainder_is_loss: false,
              remainder_loss_lbs: 0,
              unfinished_allocated: true,
              unfinished_remainder_lbs: packagingRemainderLbs,
              unfinished_remainder_lots: packagingRemainderLots,
            }))}
          />
        </div>
      )}

      {isCookStage && cookTempTooLow && (
        <div className="rounded-lg border-2 border-destructive/50 bg-destructive/5 p-3 space-y-2">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-destructive">Temperature Below 165°F</p>
              <p className="text-xs text-destructive/90 mt-0.5">Cook must reach at least 165°F to pass food safety. Enter your initials above to sign off and continue.</p>
            </div>
          </div>
        </div>
      )}

      {isChillStage && chillTempTooHigh && (
        <div className="rounded-lg border-2 border-destructive/50 bg-destructive/5 p-3 space-y-2">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-destructive">Temperature Above 40°F</p>
              <p className="text-xs text-destructive/90 mt-0.5">Chill must drop to 40°F or lower. Enter your initials above to sign off and continue.</p>
            </div>
          </div>
        </div>
      )}

      {isMixerInputs && (
        <div className="rounded-xl border border-chart-1/30 bg-chart-1/5 p-4 space-y-3">
          <p className="text-xs font-bold text-chart-1 uppercase tracking-wider">Batches Being Combined</p>
          <div className="space-y-2">
            <div className="flex items-center justify-between bg-white/60 rounded-lg px-3 py-2 text-sm">
              <div>
                <span className="font-semibold">Pork Batch</span>
                <span className="text-muted-foreground text-xs ml-2">from Blending</span>
              </div>
              <span className="font-mono text-xs font-bold">{stage?.pork_lot_number || stage?.input_lot_number || "—"}</span>
            </div>
            <div className="flex items-center justify-between bg-white/60 rounded-lg px-3 py-2 text-sm">
              <div>
                <span className="font-semibold">Binder Batch</span>
                <span className="text-muted-foreground text-xs ml-2">from Bowl Chopper</span>
              </div>
              <span className="font-mono text-xs font-bold">{stage?.binder_lot_number || "awaiting chopper"}</span>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Both batches must be confirmed before proceeding to mix.</p>
        </div>
      )}

      {isLinking && (
        <LinkingCookBatchBuilder
          stage={stage}
          cookBatch={cookBatch}
          onChange={setCookBatch}
        />
      )}

      {(isRawRacking || isFlatten) && (
        <RackingProteinPicker
          product={product}
          {...(isFlatten ? { label: "Protein bucket being flattened", verb: "flattened" } : {})}
          value={form.protein_bucket_id}
          onChange={(id, name) => setForm(f => ({ ...f, protein_bucket_id: id, protein_bucket_name: name, protein_lot_id: "" }))}
          lotId={form.protein_lot_id}
          onLotChange={(id) => setForm(f => ({ ...f, protein_lot_id: id }))}
        />
      )}

      {isRacking && (
        <RackReleaseBuilder
          totalLbs={form.output_qty_lbs || stage?.input_qty_lbs || 0}
          capacityLbs={rackCapacityLbs}
          isFinalRacking={isFinalRacking}
          openPartialRack={openPartialRack}
          defaultLot={rackDefaultLot}
          persistedRacks={persistedRacks}
          onReleaseRack={onReleaseRack}
          onUnreleaseRack={onUnreleaseRack}
          plan={cookPlan}
          onChange={setCookPlan}
        />
      )}

      {isCookStage && stage?.cook_batch_lot && (
        <LinkedCookBatchSummary stage={stage} onChange={setCookBatch} />
      )}

      {isCookStage && !stage?.cook_batch_lot && (
        <SmokehouseCookBatchBuilder
          stage={stage}
          cookBatch={cookBatch}
          onChange={setCookBatch}
        />
      )}

      {isPackaging && (
        <div className="space-y-3 rounded-lg border border-border p-4 bg-muted/20">
          <div>
            <p className="font-semibold text-sm">Individual Case Weights</p>
            <p className="text-xs text-muted-foreground">Enter weight for each case ({caseCount} total)</p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
            {Array.from({ length: caseCount }).map((_, i) => (
              <div key={i} className="space-y-1">
                <label className="text-xs font-medium">Case {i + 1}</label>
                <input
                  type="number"
                  step="0.01"
                  value={caseWeights[i]?.weight_lbs || ""}
                  onChange={(e) => {
                    const updated = [...caseWeights];
                    if (!updated[i]) updated[i] = {};
                    updated[i].weight_lbs = e.target.value ? Number(e.target.value) : 0;
                    updated[i].case_number = i + 1;
                    setCaseWeights(updated);
                    setForm(prev => ({ ...prev, case_weights: updated }));
                  }}
                  // Save progress as each weight is entered, so leaving the card loses nothing.
                  onBlur={() => base44.entities.ProductionStage.update(stage.id, {
                    cases: Array.from({ length: caseCount }, (_, n) => ({ case_number: n + 1, weight_lbs: caseWeights[n]?.weight_lbs || 0 })),
                  })}
                  className="h-8 px-2 border border-input rounded text-sm"
                  placeholder="lbs"
                />
              </div>
            ))}
          </div>
          {caseWeights.length > 0 && (
            <div className="pt-2 border-t border-border text-xs space-y-1">
              <p className="text-muted-foreground">Total: <span className="font-semibold text-foreground">{caseWeights.reduce((s, c) => s + (c.weight_lbs || 0), 0).toFixed(2)} lbs</span></p>
              <p className="text-muted-foreground">Average: <span className="font-semibold text-foreground">{(caseWeights.reduce((s, c) => s + (c.weight_lbs || 0), 0) / caseWeights.length).toFixed(2)} lbs</span></p>
            </div>
          )}
        </div>
      )}

      {packOver && (
        <div className="text-xs text-amber-700 bg-amber-50 border border-amber-300 rounded-lg p-2.5">
          Over by {packOverLbs.toFixed(2)} lbs. The cases entered add up to more than the {effectiveInputLbs.toFixed(2)} lbs expected. You can still continue: the extra is reported as a yield gain.
        </div>
      )}

      {(chopMissing.length > 0 || (isLinking && !casingOk)) && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
          To continue: {[...chopMissing, isLinking && !casingOk && "select the casings and enter the amount used"].filter(Boolean).join(" · ")}
        </div>
      )}

      {isCookStage && !canProceed && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
          To continue: {[
            cookNeedsBatch && "select at least 1 rack",
            !cookTempEntered && "enter the Cook End Temperature (°F)",
            cookTempTooLow && !tempInitials && "enter your initials to sign off the under-165°F reading",
          ].filter(Boolean).join(" · ")}
        </div>
      )}

      <NavButtons
        onBack={onBack}
        onNext={onNext}
        nextDisabled={!canProceed}
        nextLabel={isLast ? "Review & Complete" : "Next Step"}
      />
    </div>
  );
}