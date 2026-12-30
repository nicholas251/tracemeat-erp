import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Package, Thermometer, Layers, FlaskConical } from "lucide-react";
import { IntroStep, BatchConfirmStep, MeasureStep, FinalStep } from "./StageWizardSteps";
import { buildStageLot } from "@/lib/stageLot";
import { pushPackagingToFinishedGoods } from "./packagingFgPush";
import { fullChopBatchLbs, calcBlendBatchCount } from "@/lib/blendBatchMath";
import { buildIngredientBatchesMultiple, buildMeasurementSteps } from "./wizardStepBuilders";
import { caseWeightOf } from "@/lib/caseWeight";
import { tagConsumedLots } from "@/lib/consumedLots";
import { linkOverrideNote } from "@/components/production/wizard/LinkWeightCheck";
import IncomingWeightWarning from "@/components/production/wizard/IncomingWeightWarning";
import { addCoolingBatchToPackagingJob } from "./addToPackagingJob";
import { applyPackYield } from "@/lib/packYield";
import { applyChopWeightOverride } from "@/lib/chopWeight";
import { applyOvenCoolingChecks } from "@/lib/ovenCoolingChecks";
import { localDateStr, addDaysStr } from "@/lib/localDate";
import { uniqueCookLot } from "@/lib/cookLot";
import { StageOrderContext, freeLotsForOrder } from "@/lib/stockHolds";
import { deductFlattenProtein, releaseFlattenBatch, deductFryerSpice } from "@/lib/flattenStage";

// ─── Stage icon map ───────────────────────────────────────────────────────────
const STAGE_ICONS = {
  blending: Package,
  chopping: FlaskConical,
  linking: Layers,
  racking: Layers,
  racking_product: Layers,
  tumble: Thermometer,
  tumbling: Thermometer,
  mixer: Package,
  cooking: Thermometer,
  chilling: Thermometer,
  packaging: Package,
  sous_vide_pack: Layers,
};

// ─── Main wizard ─────────────────────────────────────────────────────────────
export default function StageWizard({ stage, open, onClose, onCompleted, startBatchNumber = null }) {
  const [step, setStep] = useState(0);
  const [batches, setBatches] = useState(null);
  const [form, setForm] = useState({});
  const [cookBatch, setCookBatch] = useState(null); // for linking stage
  const [cookPlan, setCookPlan] = useState(null);   // for tumble stage
  const [saving, setSaving] = useState(false);
  const queryClient = useQueryClient();

  const capKey = stage?.capability_key;
  const usesIngredientBatches = capKey === "blending";

  const { data: wizardOrder } = useQuery({
    queryKey: ["wizardOrder", stage?.order_id],
    queryFn: () => base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0] || null),
    enabled: open && !!stage,
    // Always read fresh order state on open. Without this, a racking card opened right
    // after a sibling card parked its partial would serve a STALE cached order (partial
    // still null) and never load the carried partial — the core cascade bug.
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  });
  const usesStandardLots = !!wizardOrder?.uses_standard_lots;

  const { data: product } = useQuery({
    queryKey: ["wizardProduct", stage?.order_id, stage?.split_product_id],
    queryFn: async () => {
      // A split card packs the product it was split into, not the order's own product.
      const productId = stage?.split_product_id || wizardOrder?.product_id;
      if (!productId) return null;
      const products = await base44.entities.Product.filter({ id: productId });
      return products[0] || null;
    },
    enabled: open && !!stage && !!wizardOrder,
  });

  const { data: casingBuckets = [] } = useQuery({
    queryKey: ["casingBuckets"],
    queryFn: () => base44.entities.InventoryBucket.filter({ category: "casing" }),
    enabled: open && capKey === "linking",
  });

  // ── Carry-over model: ONE shared partial + single-owner CLAIM ────────────────
  // The partial rack handed between racking cards lives in exactly ONE place: the
  // order's open_partial_rack. To make the cascade reliable we use a CLAIM STAMP:
  //   • When a racking card opens and the queue holds an UNCLAIMED partial, it
  //     atomically stamps it with its own stage id (claimed_by_stage_id). From then
  //     on, only THIS card may consume that partial — no sibling can also grab it, so
  //     "B1 → B3 skipping B2" is structurally impossible.
  //   • The card pre-loads its claimed partial as Rack #1 and tops it up into full
  //     racks, leaving one trailing partial.
  //   • On completion the card clears the consumed partial and parks its OWN new
  //     trailing partial back on the queue UNCLAIMED → the next card to open claims it.
  //   • Resume is safe: a partial already stamped with MY id stays mine; one stamped
  //     for another stage is ignored.
  const isRackingStage = capKey === "racking" || capKey === "racking_product" || capKey === "fryer_rack";
  // Only expose the partial to THIS card once it is claimed by THIS stage. An unclaimed
  // or other-stage-claimed partial is hidden so the rack builder never double-loads it.
  const orderPartial = wizardOrder?.open_partial_rack || null;
  const openPartialRack = isRackingStage && orderPartial?.claimed_by_stage_id === stage?.id
    ? orderPartial
    : null;
  const rackCapacityLbs = Number(product?.tumble_lbs_per_rack) || 0;

  // Racks always run full (320 lbs) — a partial may only be released on the FINAL racking
  // card of the order (no other tumbling / racking stages still open).
  const { data: openFeederCount = 0 } = useQuery({
    queryKey: ["open_feeders", stage?.order_id, stage?.id],
    enabled: !!isRackingStage && !!stage?.order_id,
    queryFn: () => base44.entities.ProductionStage.count({
      order_id: stage.order_id,
      capability_key: { $in: ["tumbling", "racking_product", "flatten", "fryer_rack"] },
      status: { $ne: "completed" },
      id: { $ne: stage.id },
    }),
  });
  const isFinalRacking = openFeederCount === 0;

  // Atomically CLAIM the order's open partial for this racking card on open. If it is
  // unclaimed, stamp it with this stage id. If it is already claimed (by me or anyone),
  // leave it — claiming is first-come, single-owner. Re-reads live order state to avoid
  // racing a stale wizardOrder snapshot.
  useEffect(() => {
    if (!open || !isRackingStage || !stage?.id) return;
    let cancelled = false;
    (async () => {
      const live = await base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0]);
      const partial = live?.open_partial_rack;
      if (cancelled || !partial || (partial.lbs || 0) <= 0) return;
      // If unclaimed, stamp it for me. If already claimed by me (resume), keep it.
      // Either way, write the claimed partial straight into the query cache so the
      // builder sees it SYNCHRONOUSLY — never waiting on a refetch that could lose the
      // race against the operator releasing their first rack.
      const claimed = partial.claimed_by_stage_id === stage.id
        ? partial
        : (!partial.claimed_by_stage_id ? { ...partial, claimed_by_stage_id: stage.id } : null);
      if (!claimed || cancelled) return;
      if (partial.claimed_by_stage_id !== stage.id) {
        await base44.entities.ProductionOrder.update(stage.order_id, { open_partial_rack: claimed });
      }
      if (cancelled) return;
      queryClient.setQueryData(["wizardOrder", stage.order_id], (prev) =>
        prev ? { ...prev, open_partial_rack: claimed } : { ...live, open_partial_rack: claimed }
      );
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isRackingStage, stage?.id]);

  // Racks already persisted to the smokehouse for THIS racking card. Used to
  // pre-mark them as released when the operator re-opens the card, and to avoid
  // creating duplicate RackUnit records.
  const { data: persistedRacks = [] } = useQuery({
    queryKey: ["persistedRacks", stage?.id],
    queryFn: () => base44.entities.RackUnit.filter({ racking_stage_id: stage.id }),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    enabled: open && isRackingStage && !!stage?.id,
  });

  // Ensure ONE open smokehouse cooking stage exists for this order, so the operator gets a
  // card to build cook batches from released racks. Safe to call repeatedly (it dedups).
  const ensureCookingStage = async (order) => {
    if (!order?.flow_id) return;
    const rackFlow = await base44.entities.ProductFlow.filter({ id: order.flow_id }).then(r => r?.[0]);
    const cookStep = rackFlow?.steps?.find(s => s.capability_key === "cooking");
    if (!cookStep) return;
    const existingCook = await base44.entities.ProductionStage.filter({
      order_id: stage.order_id,
      capability_key: "cooking",
    });
    const openCook = existingCook.find(s => s.status === "available" || s.status === "in_progress");
    if (openCook) return;
    await base44.entities.ProductionStage.create({
      order_id: stage.order_id,
      order_number: stage.order_number,
      product_name: stage.product_name,
      step_number: cookStep.step_number,
      capability_id: cookStep.capability_id,
      capability_key: cookStep.capability_key,
      capability_name: cookStep.capability_name,
      work_profile_id: cookStep.work_profile_id || "",
      work_profile_name: cookStep.work_profile_name || "",
      status: "available",
      input_qty_lbs: 0,
    });
  };

  // Persist a single rack to the smokehouse the moment it's released in the wizard.
  const handleReleaseRack = async (rack, lotNumber) => {
    const contributions = (rack.lot_contributions || []).filter(c => (c.lbs || 0) > 0);
    const order = await base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0]);
    // Assign a GLOBALLY sequential rack number across the whole order so numbers never
    // restart per racking card (which caused the confusing "1, 2, 1" downstream). The
    // number is the highest existing rack number for this order + 1.
    const existingOrderRacks = await base44.entities.RackUnit.filter({ order_id: stage.order_id }, "-rack_number", 1);
    const nextRackNumber = (existingOrderRacks?.[0]?.rack_number || 0) + 1;
    const created = await base44.entities.RackUnit.create({
      order_id: stage.order_id,
      order_number: stage.order_number,
      product_id: order?.product_id || "",
      product_name: stage.product_name,
      racking_stage_id: stage.id,
      rack_number: nextRackNumber,
      lbs: parseFloat((rack.lbs || 0).toFixed(2)),
      lot_number: contributions.length
        ? contributions.slice().sort((a, b) => (b.lbs || 0) - (a.lbs || 0))[0].lot_number
        : (lotNumber || stage.input_lot_number || ""),
      lot_contributions: contributions.length > 1 ? contributions : undefined,
      status: "released",
      released_at: new Date().toISOString(),
    });
    // Mark stage in_progress so it isn't lost, and keep the order's open partial current.
    if (stage.status !== "in_progress") {
      await base44.entities.ProductionStage.update(stage.id, {
        status: "in_progress",
        started_at: stage.started_at || new Date().toISOString(),
      });
    }
    // Note: we do NOT clear the order's carried partial here. With the single-owner claim
    // model, the partial this card consumed is already stamped to this stage, so no sibling
    // can grab it. Clearing + parking the new trailing partial is owned solely by
    // handleComplete (one place, one time) — releasing individual racks never touches the
    // shared queue, which removes the split-timing races that broke the cascade before.
    // Spawn the smokehouse cooking card NOW (on first release) so released racks flow over
    // one at a time, instead of waiting for the whole racking stage to be completed.
    await ensureCookingStage(order);
    queryClient.invalidateQueries({ queryKey: ["persistedRacks", stage.id] });
    queryClient.invalidateQueries({ queryKey: ["releasedRacks"] });
    queryClient.invalidateQueries({ queryKey: ["allStages"] });
    return created?.id;
  };

  // Pull a released rack back from the smokehouse — only while it hasn't been cooked yet.
  const handleUnreleaseRack = async (rack) => {
    const unit = rack.unit_id ? await base44.entities.RackUnit.get(rack.unit_id) : null;
    if (!unit) throw new Error("Rack record not found");
    if (unit.status !== "released") {
      alert("This rack is already in the smokehouse and can't be unreleased.");
      return false;
    }
    await base44.entities.RackUnit.delete(unit.id);
    queryClient.invalidateQueries({ queryKey: ["persistedRacks", stage.id] });
    queryClient.invalidateQueries({ queryKey: ["releasedRacks"] });
    queryClient.invalidateQueries({ queryKey: ["allStages"] });
    return true;
  };

  const { data: cureBucket = null } = useQuery({
    queryKey: ["cureBucket", product?.cure_bucket_id],
    queryFn: async () => {
      if (!product?.cure_bucket_id) return null;
      const buckets = await base44.entities.InventoryBucket.filter({ id: product.cure_bucket_id });
      return buckets[0] || null;
    },
    enabled: open && capKey === "chopping" && !!product?.cure_bucket_id,
  });

  const { data: cureInventory = [] } = useQuery({
    queryKey: ["cureInventory", cureBucket?.id],
    queryFn: () => freeLotsForOrder(stage?.order_id, { bucket_id: cureBucket?.id }),
    staleTime: 0,
    gcTime: 0,
    enabled: open && capKey === "chopping" && !!cureBucket?.id,
  });

  // For packaging: products eligible to receive the remainder.
  // Hot dogs split within their family; everything else splits across any ACTIVE product
  // in the SAME category (e.g. a poultry/chicken product's remainder → other chicken products).
  // The original product is excluded — its cases are handled by the main FG push.
   const { data: compatibleHotdogProducts = [] } = useQuery({
     queryKey: ["compatibleSplitProducts", product?.id],
     queryFn: async () => {
       if (!product) return [];
       if (product.is_hotdog && product.hotdog_family) {
         const allProducts = await base44.entities.Product.filter({ is_hotdog: true });
         return allProducts.filter(p => p.is_hotdog && p.hotdog_family === product.hotdog_family && p.id !== product.id);
       }
       const sameCategory = await base44.entities.Product.filter({ category: product.category, status: "active" });
       return sameCategory.filter(p => p.id !== product.id);
     },
     enabled: !!(open && capKey === "packaging" && product),
   });

  // For ingredient-batch stages (blending)
  // Calculate total batches from total raw input / blend batch size
  const calcTotalBatches = () => {
    if (!usesIngredientBatches || !product || !stage) return 1;
    return calcBlendBatchCount(stage.input_qty_lbs || 0, fullChopBatchLbs(product)) || 1;
  };
  const totalBatches = usesIngredientBatches ? calcTotalBatches() : 0;
  
  const resolvedBatches = usesIngredientBatches
    ? (batches || (product !== undefined ? buildIngredientBatchesMultiple(stage, product, capKey, totalBatches) : null))
    : null;

  // For measurement stages
  const measureSteps = !usesIngredientBatches
    ? buildMeasurementSteps(stage, product, capKey, casingBuckets, usesStandardLots)
    : [];

  // ── Navigation boundaries ──
  const totalMeasureSteps = measureSteps.length;
  // step 0 = intro
  // step 1..totalBatches = batch confirmations (blending)
  // step 1..totalMeasureSteps = measurement steps (others)
  // last step = review/complete
  const lastStep = usesIngredientBatches ? totalBatches + 1 : totalMeasureSteps + 1;
  const isBatchStep = usesIngredientBatches && step >= 1 && step <= totalBatches;
  const isMeasureStep = !usesIngredientBatches && step >= 1 && step <= totalMeasureSteps;
  const isFinalStep = step === lastStep;
  const currentBatch = isBatchStep ? (resolvedBatches?.[step - 1] || null) : null;
  const currentMeasureStep = isMeasureStep ? measureSteps[step - 1] : null;

  // ── Ingredient batch helpers ──
  const updateIngredient = (batchIdx, ingIdx, field, value) => {
    // Functional update: all ingredients assign their lots at the same moment when a batch
    // opens, so each write must build on the previous one instead of a stale snapshot.
    setBatches(prev => (prev || resolvedBatches).map((b, bi) =>
      bi !== batchIdx ? b : {
        ...b,
        ingredients: b.ingredients.map((ing, ii) =>
          ii !== ingIdx ? ing : { ...ing, [field]: value }
        ),
      }
    ));
  };

  const confirmIngredient = (batchIdx, ingIdx) =>
    updateIngredient(batchIdx, ingIdx, "confirmed", true);

  const allConfirmedInBatch = (batch) =>
    batch.ingredients.length === 0 || batch.ingredients.every(ing => ing.confirmed);

  // ── Start ──
  const handleStart = async () => {
    if (stage.status !== "in_progress") {
      setSaving(true);
      await base44.entities.ProductionStage.update(stage.id, {
        status: "in_progress",
        started_at: new Date().toISOString(),
      });
      setSaving(false);
    }
    // For blending, jump directly to the specific batch if startBatchNumber is given,
    // otherwise resume at the first batch that hasn't been completed yet.
    let firstOpen = 1;
    if (usesIngredientBatches && !startBatchNumber) {
      const live = await base44.entities.ProductionStage.get(stage.id);
      const done = new Set((live?.sub_batches || [])
        .filter(sb => sb.status === "completed")
        .map(sb => parseInt(sb.label?.match(/#(\d+)/)?.[1], 10)));
      while (done.has(firstOpen) && firstOpen < totalBatches) firstOpen++;
    }
    // Random-weight packing: pick up the case weights saved before the card was last closed.
    if (capKey === "packaging" && product?.varied_weights) {
      const live = await base44.entities.ProductionStage.get(stage.id);
      if (live?.cases?.length) {
        setForm(f => f.case_weights?.length ? f : { ...f, packages_produced: live.cases.length, case_weights: live.cases });
      }
    }
    setStep(startBatchNumber ?? firstOpen);
  };

  // ── Complete ──
   const handleComplete = async () => {
     setSaving(true);
     const currentBatchIdx = step - 1;
     const currentBatch = resolvedBatches?.[currentBatchIdx];
     let isLastBatch = step === totalBatches;
     let liveStage = null;
     const today_str = localDateStr();

     try {
      // ── Standardized stage lots (new orders only) ──────────────────────────
      // When the order opted into standardized lots, every stage's output lot is
      // auto-generated in the format <DATE>-<ORDER>-<STAGE>[-B<n>] and locked.
      // We override the form's lot value here so all downstream routing (blending,
      // chopping, mixer, cooking, chilling, packaging) inherits it untouched.
      {
        // Never complete the same card twice (e.g. from a screen that hadn't refreshed yet).
        liveStage = await base44.entities.ProductionStage.get(stage.id);
        if (liveStage?.status === "completed") {
          alert("This card was already completed. Nothing was changed.");
          onCompleted?.();
          onClose();
          return;
        }
        const stdOrder = await base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0]);
        if (stdOrder?.uses_standard_lots) {
          // Determine this stage's batch number for the -B<n> suffix so multiple batches
          // of the SAME stage never collide on one lot:
          //  • blending → the ingredient batch number being completed
          //  • cooking/chilling/packaging → the cook-batch number (CB<n>) carried on the
          //    stage's cook_batch_lot, so CB1/CB2/CB3 each get their own -B1/-B2/-B3 lot
          let stdBatchNumber = null;
          if (usesIngredientBatches && currentBatch) {
            stdBatchNumber = currentBatch.batchNumber;
          } else if (!(capKey === "packaging" && (stage.sub_batches || []).length > 1)) {
            // (An order-level packing job holding several cooling batches gets no -B<n>.)
            // CB<n> (racking/sous-vide flows) or a trailing -<n> (linking cook batches,
            // e.g. COOK-…-20260923-3) so each linked cook batch gets its own lot.
            const cbMatch = (stage.cook_batch_lot || "").match(/CB(\d+)/i)
              || (stage.cook_batch_lot || "").match(/-(\d+)$/);
            // Chopping / linking: carry the blend batch number so each batch gets its own lot.
            const upstreamMatch = capKey === "flatten"
              ? (stage.batch_tag || "").match(/flatten-batch-(\d+)/)
              : (capKey === "chopping" || capKey === "linking")
              ? ((stage.batch_tag || "").match(/blend-batch-(\d+)/) || (stage.input_lot_number || "").match(/-B(\d+)/))
              // Cooling carries the number of the cook / rack batch it came from.
              : (capKey === "chilling" || capKey === "ovencooling")
              ? (stage.input_lot_number || "").match(/-B(\d+)$/)
              : null;
            const batchMatch = cbMatch || upstreamMatch;
            if (batchMatch) stdBatchNumber = parseInt(batchMatch[1], 10);
            else if (capKey === "cooking") {
              // Oven loads built from released racks: number them in the order they are cooked.
              stdBatchNumber = (await base44.entities.ProductionStage.count({
                order_id: stage.order_id, capability_key: "cooking", status: "completed",
              })) + 1;
            }
          }
          const stdLot = buildStageLot({
            orderNumber: stage.order_number,
            capabilityKey: capKey,
            batchNumber: stdBatchNumber,
          });
          if (capKey === "packaging") {
            setForm(f => ({ ...f, lot_number: stdLot }));
            form.lot_number = stdLot;
          } else {
            setForm(f => ({ ...f, output_lot_number: stdLot }));
            form.output_lot_number = stdLot;
            // Racks loaded into this oven carry the same unique cook lot.
            if (capKey === "cooking" && cookBatch && !stage.cook_batch_lot) cookBatch.lotNumber = stdLot;
          }
        }
      }

      if (usesIngredientBatches && currentBatch) {
        // For blending: complete one batch at a time w/ lot traceability
        const batchLbs = currentBatch.batchLbs;
        // Never complete the same batch twice (e.g. from a card that hadn't refreshed yet).
        const liveCheck = await base44.entities.ProductionStage.get(stage.id);
        const alreadyDone = (liveCheck?.sub_batches || []).some(
          sb => sb.status === "completed" && sb.label === `Blend Batch #${currentBatch.batchNumber}`
        );
        if (alreadyDone) {
          alert(`Batch ${currentBatch.batchNumber} was already completed. Nothing was deducted.`);
          onCompleted?.();
          onClose();
          return;
        }
        // Blending is finished only when every batch is done, whatever order they were run in.
        const doneLabels = new Set((liveCheck?.sub_batches || []).filter(sb => sb.status === "completed").map(sb => sb.label));
        isLastBatch = doneLabels.size + 1 >= totalBatches;
        const blendOutputLot = form.output_lot_number || `BLEND-${Date.now()}`;
        const subBatch = {
          sub_batch_id: `blend-${currentBatch.batchNumber}-${Date.now()}`,
          label: `Blend Batch #${currentBatch.batchNumber}`,
          qty_lbs: batchLbs,
          lot_number: blendOutputLot,
          ingredients: currentBatch.ingredients.map(ing => ({
            bucket_name: ing.bucket_name,
            lot_allocations: ing.lot_allocations,
            lot_number: ing.lot_allocations?.length === 1 ? ing.lot_allocations[0].lot_number : (ing.lot_allocations?.map(a => a.lot_number).join(", ") || ""),
            actual_lbs: ing.lot_allocations?.reduce((s, a) => s + (Number(a.actual_lbs) || 0), 0) || 0,
          })),
          status: "completed",
        };

        // Deduct raw materials for this batch FIRST, before any batch record is written.
        // Recording the sub-batch ahead of a failed/short deduction left a batch that
        // looked produced but consumed nothing.
        const batchIngredients = currentBatch.ingredients.map(ing => ({
          bucket_id: ing.bucket_id,
          bucket_name: ing.bucket_name,
          actual_lbs: ing.lot_allocations?.reduce((s, a) => s + (Number(a.actual_lbs) || 0), 0) || 0,
          lot_allocations: ing.lot_allocations,
        }));
        // Confirmed weight = what the operator actually weighed in, not the planned batch size.
        const confirmedBatchLbs = parseFloat(
          (batchIngredients.reduce((s, i) => s + (Number(i.actual_lbs) || 0), 0) || batchLbs).toFixed(2)
        );
        subBatch.qty_lbs = confirmedBatchLbs;
        const blendRes = await base44.functions.invoke("deductRawInventoryOnBatchComplete", {
          stage_id: stage.id,
          ingredients: batchIngredients,
        });
        // Shortfall guard — the chopping and tumble paths already do this. Without it a
        // blend batch could "complete" and route product downstream while the protein it
        // claims to have used was never actually deducted (phantom inventory).
        if ((blendRes?.data?.total_shortfall || 0) > 0.01) {
          setSaving(false);
          alert(`Not enough protein inventory — short by ${blendRes.data.total_shortfall} lbs. Nothing was deducted. Add stock or adjust lots, then retry.`);
          return;
        }

        // Deduction committed — now record this batch on the stage, including the EXACT
        // lots the deduction took (recall traceability back to supplier lots).
        const blendConsumed = tagConsumedLots(blendRes?.data?.consumed_lots, "protein", {
          batch_number: currentBatch.batchNumber,
          output_lot_number: blendOutputLot,
        });
        // Re-read the live stage so batch 2/3 append to batch 1's records instead of
        // overwriting them if the wizard's stage prop hasn't refreshed yet.
        const liveBlendStage = await base44.entities.ProductionStage.filter({ id: stage.id }).then(r => r?.[0]);
        await base44.entities.ProductionStage.update(stage.id, {
          sub_batches: [...(liveBlendStage?.sub_batches || stage.sub_batches || []), subBatch],
          consumed_lots: [...(liveBlendStage?.consumed_lots || []), ...blendConsumed],
          status: "in_progress",
          output_lot_number: blendOutputLot,
          completed_at: isLastBatch ? new Date().toISOString() : stage.completed_at,
        });

        // Route blending outputs: beef → chopping (step 2), pork → mixer (step 3) directly
        const order = await base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0]);
        if (order) {
          const nextFlow = await base44.entities.ProductFlow.filter({ id: order.flow_id }).then(r => r?.[0]);

          // Detect if this is a kielbasa-style flow with a mixer step
          const hasMixerStep = nextFlow?.steps?.some(s => s.capability_key === "mixer");

          // Separate pork and beef ingredients from this batch
          // Pork detection: name contains "pork", or category is "pork"
          const isPorkIngredient = (ing) =>
            ing.bucket_name?.toLowerCase().includes("pork") ||
            ing.category?.toLowerCase() === "pork";
          const porkIngredients = currentBatch.ingredients.filter(isPorkIngredient);

          const porkLbs = porkIngredients.reduce((s, ing) =>
            s + (ing.lot_allocations?.reduce((ss, a) => ss + (Number(a.actual_lbs) || 0), 0) || ing.required_lbs || 0), 0
          );
          const beefLbs = confirmedBatchLbs - porkLbs;

          const porkLotNumber = porkIngredients[0]?.lot_allocations?.[0]?.lot_number || `${blendOutputLot}-PORK`;

          if (hasMixerStep) {
            // ── Kielbasa flow: route beef to chopping, pork to mixer ──
            // Use a stable per-batch tag so chopping completion can find its paired mixer
            const batchTag = `blend-batch-${currentBatch.batchNumber}`;
            const mixerStep = nextFlow?.steps?.find(s => s.capability_key === "mixer");
            const choppingStep = nextFlow?.steps?.find(s => s.capability_key === "chopping");

            const beefLotNumber = `${blendOutputLot}-BEEF`;

            // Create independent chopping stage for this batch's beef
            if (choppingStep && beefLbs > 0) {
              await base44.entities.ProductionStage.create({
                order_id: stage.order_id,
                order_number: stage.order_number,
                product_name: stage.product_name,
                step_number: choppingStep.step_number,
                capability_id: choppingStep.capability_id,
                capability_key: choppingStep.capability_key,
                capability_name: choppingStep.capability_name,
                work_profile_id: choppingStep.work_profile_id || "",
                work_profile_name: choppingStep.work_profile_name || "",
                status: "available",
                input_qty_lbs: parseFloat(beefLbs.toFixed(2)),
                input_lot_number: beefLotNumber,
                // Tag so chopping completion can find this batch's paired mixer
                batch_tag: batchTag,
              });
            }

            // Create independent mixer stage for this batch's pork (locked until binder arrives)
            if (mixerStep && porkLbs > 0) {
              await base44.entities.ProductionStage.create({
                order_id: stage.order_id,
                order_number: stage.order_number,
                product_name: stage.product_name,
                step_number: mixerStep.step_number,
                capability_id: mixerStep.capability_id,
                capability_key: mixerStep.capability_key,
                capability_name: mixerStep.capability_name,
                work_profile_id: mixerStep.work_profile_id || "",
                work_profile_name: mixerStep.work_profile_name || "",
                status: "locked",
                pork_lot_number: porkLotNumber,
                input_qty_lbs: parseFloat(porkLbs.toFixed(2)),
                input_lot_number: porkLotNumber,
                // Tag so chopping can find this exact mixer when unlocking it
                batch_tag: batchTag,
              });
            }

            // Create the linking stage for this batch (locked — unlocked by mixer output).
            // input_qty_lbs is set to 0 here; the mixer completion fills in the real combined qty.
            // If there is no mixer for this batch (all-beef, no pork), the linking stage is
            // unlocked directly with the beef qty so the flow doesn't stall.
            const linkingStep = nextFlow?.steps?.find(s => s.capability_key === "linking");
            if (linkingStep) {
              const hasMixer = porkLbs > 0;
              await base44.entities.ProductionStage.create({
                order_id: stage.order_id,
                order_number: stage.order_number,
                product_name: stage.product_name,
                step_number: linkingStep.step_number,
                capability_id: linkingStep.capability_id,
                capability_key: linkingStep.capability_key,
                capability_name: linkingStep.capability_name,
                work_profile_id: linkingStep.work_profile_id || "",
                work_profile_name: linkingStep.work_profile_name || "",
                status: hasMixer ? "locked" : "available", // unlocked by mixer, or immediately if no mixer
                input_qty_lbs: hasMixer ? 0 : parseFloat(beefLbs.toFixed(2)),
                input_lot_number: hasMixer ? "" : beefLotNumber, // replaced by mixer output lot when mixer runs
                // Tag so mixer completion can find this stage to update
                batch_tag: batchTag,
              });
            }
          } else {
            // ── Standard flow: create independent stage per batch ──
            const sortedFlowSteps = [...(nextFlow?.steps || [])].sort((a, b) => a.step_number - b.step_number);
            const nextStep = sortedFlowSteps.find(s => s.step_number > stage.step_number);
            if (nextStep) {
              await base44.entities.ProductionStage.create({
                order_id: stage.order_id,
                order_number: stage.order_number,
                product_name: stage.product_name,
                step_number: nextStep.step_number,
                capability_id: nextStep.capability_id,
                capability_key: nextStep.capability_key,
                capability_name: nextStep.capability_name,
                work_profile_id: nextStep.work_profile_id || "",
                work_profile_name: nextStep.work_profile_name || "",
                status: "available",
                input_qty_lbs: confirmedBatchLbs,
                input_lot_number: blendOutputLot,
              });
            }
          }
        }

        // Invalidate queries
        queryClient.invalidateQueries({ queryKey: ["allStages"] });
        queryClient.invalidateQueries({ queryKey: ["orderStages", stage.order_id] });
        queryClient.invalidateQueries({ queryKey: ["productionOrders"] });
        queryClient.invalidateQueries({ queryKey: ["blendingStages"] });

        // Only close wizard after final batch completion
        if (isLastBatch) {
          // Mark the blending stage itself as completed
          await base44.entities.ProductionStage.update(stage.id, {
            status: "completed",
            completed_at: new Date().toISOString(),
          });
          // Blending is done — remove the empty locked placeholder stubs created with the
          // order. Real downstream work was spawned per batch, so these would sit orphaned.
          const leftovers = await base44.entities.ProductionStage.filter({ order_id: stage.order_id, status: "locked" });
          for (const s of leftovers) {
            if (!(Number(s.input_qty_lbs) > 0) && !s.input_lot_number && !s.batch_tag) {
              await base44.entities.ProductionStage.delete(s.id);
            }
          }
          onCompleted?.();
          onClose();
        } else {
          // Batch done — close the wizard and return to the dashboard
          onCompleted?.();
          onClose();
        }
      } else if (capKey === "linking" && cookBatch) {
        // ── Linking: complete this stage and mark all selected sibling stages as part of this cook batch ──
        cookBatch.lotNumber = await uniqueCookLot(cookBatch.lotNumber);
        // Cooking receives the weight actually linked, not just what came in.
        const ownIn = stage.output_qty_lbs || stage.input_qty_lbs || 0;
        const ownOut = Number(form.output_qty_lbs) || ownIn;
        const linkCookQty = (cookBatch.selectedStageIds || []).includes(stage.id)
          ? parseFloat((cookBatch.totalQty - ownIn + ownOut).toFixed(2))
          : cookBatch.totalQty;
        const updates = {
          status: "completed",
          completed_at: new Date().toISOString(),
          cook_batch_lot: cookBatch.lotNumber,
          output_qty_lbs: form.output_qty_lbs || stage.input_qty_lbs || 0,
          ...form,
        };
        const linkNote = linkOverrideNote(stage, form);
        if (linkNote) updates.notes = [updates.notes, linkNote].filter(Boolean).join(" · ");
        // Deduct casings BEFORE closing the stage, and stop on a shortfall — otherwise a
        // short casing bucket left the linking stage completed and the cook batch built
        // with casings that were never taken out of inventory.
        {
          const casingLbs = Number(form.casing_qty_lbs) || 0;
          if (form.casing_bucket_id && casingLbs > 0) {
            const casingRes = await base44.functions.invoke("deductRawInventoryOnBatchComplete", {
              stage_id: stage.id,
              ingredients: [{
                bucket_id: form.casing_bucket_id,
                bucket_name: form.casing_bucket_name || product?.casing_bucket_name || "Casings",
                actual_lbs: casingLbs,
              }],
            });
            if ((casingRes?.data?.total_shortfall || 0) > 0.01) {
              setSaving(false);
              alert(`Not enough casings — short by ${casingRes.data.total_shortfall} lbs. Nothing was deducted. Add casing stock and retry.`);
              return;
            }
            updates.consumed_lots = [
              ...(stage.consumed_lots || []),
              ...tagConsumedLots(casingRes?.data?.consumed_lots, "casing", { output_lot_number: cookBatch.lotNumber }),
            ];
          }
        }

        await base44.entities.ProductionStage.update(stage.id, updates);

        // Mark all other selected linking stages as merged into this cook batch
        const otherSelected = (cookBatch.selectedStageIds || []).filter(id => id !== stage.id);
        for (const sid of otherSelected) {
          await base44.entities.ProductionStage.update(sid, {
            cook_batch_lot: cookBatch.lotNumber,
            status: "completed",
            completed_at: new Date().toISOString(),
          });
        }

        // Create a single cooking stage for this cook batch
        const order = await base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0]);
        if (order) {
          const nextFlow = await base44.entities.ProductFlow.filter({ id: order.flow_id }).then(r => r?.[0]);
          const linkingStep = nextFlow?.steps?.find(s => s.capability_key === "linking");
          const cookStep = nextFlow?.steps?.find(s => s.capability_key === "cooking");
          if (cookStep) {
            // Check if a cooking stage already exists for this cook batch lot
            const existingCookStages = await base44.entities.ProductionStage.filter({
              order_id: stage.order_id,
              capability_key: "cooking",
            });
            const alreadyExists = existingCookStages.some(s => s.cook_batch_lot === cookBatch.lotNumber);
            if (!alreadyExists) {
              await base44.entities.ProductionStage.create({
                order_id: stage.order_id,
                order_number: stage.order_number,
                product_name: stage.product_name,
                step_number: cookStep.step_number,
                capability_id: cookStep.capability_id,
                capability_key: cookStep.capability_key,
                capability_name: cookStep.capability_name,
                work_profile_id: cookStep.work_profile_id,
                work_profile_name: cookStep.work_profile_name,
                status: "available",
                input_qty_lbs: linkCookQty,
                input_lot_number: cookBatch.lotNumber,
                cook_batch_lot: cookBatch.lotNumber,
                // Carry rack count from the linking step config (racks_per_batch)
                racks_count: linkingStep?.racks_per_batch || 0,
              });
            }
          }
        }

        queryClient.invalidateQueries({ queryKey: ["allStages"] });
        queryClient.invalidateQueries({ queryKey: ["orderStages", stage.order_id] });
        queryClient.invalidateQueries({ queryKey: ["productionOrders"] });
        onCompleted?.();
        onClose();
      } else if (isRackingStage && cookPlan?.racks) {
        // Guard: every rack on this card must be RESOLVED before completing — either
        // released to the smokehouse, OR (for the trailing partial) explicitly carried
        // over to the next card. A rack still holding product that is neither released
        // nor carried away would be stranded, so block completion until it's resolved.
        const unresolved = (cookPlan.racks || []).filter(
          r => !r.released && !r.persisted && !r.carried_away && (r.lbs || 0) > 0
        );
        if (unresolved.length > 0) {
          setSaving(false);
          alert(
            `${unresolved.length} rack(s) still hold product.\n\n` +
            `Release each full rack, and for the last partial rack tap "Carry Over" ` +
            `(to top it up on the next card) or "Release" (to send it to the smokehouse) ` +
            `before completing.`
          );
          return;
        }

        // ── Racking: full racks were already persisted to the smokehouse the moment the
        // operator tapped Release (handleReleaseRack). Here we finalize this card from its
        // OWN persisted racks, then hand any carried-over partial to the NEXT racking card.
        const order = await base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0]);
        const racksOnRecord = await base44.entities.RackUnit.filter({ racking_stage_id: stage.id });
        // Per-card output must reflect only THIS card's own product — not the carried-in lbs
        // from a previous card's partial (those were already deducted + accounted at that
        // batch's tumble release). A topped-up Rack #1 stores both lots in lot_contributions,
        // so sum only contributions whose lot matches this card's lot; fall back to full rack
        // lbs for single-lot racks. This keeps input≈output reconciliation correct per card.
        const myLot = cookPlan.lotNumber || stage.input_lot_number || "";
        const releasedLbs = parseFloat(racksOnRecord.reduce((s, r) => {
          const contribs = (r.lot_contributions || []);
          if (contribs.length > 1) {
            const mine = contribs.filter(c => c.lot_number === myLot).reduce((ss, c) => ss + (c.lbs || 0), 0);
            return s + mine;
          }
          return s + (r.lbs || 0);
        }, 0).toFixed(2));

        // Racking is the FIRST step of this flow (no tumbling before it), so the raw
        // protein comes out of inventory here: the weight racked, oldest lot first.
        const rawRackingUpdate = {};
        if (capKey === "racking_product" && Number(stage.step_number) === 1 && !stage.source_tumble_stage_id && releasedLbs > 0) {
          const liveRack = await base44.entities.ProductionStage.get(stage.id);
          // Never take it twice if completion is retried.
          const alreadyTaken = (liveRack?.consumed_lots || []).some(l => l.material_type === "protein");
          if (!alreadyTaken) {
            if (!form.protein_bucket_id) {
              setSaving(false);
              alert("Choose the raw protein bucket for this card before completing.");
              return;
            }
            const proteinRes = await base44.functions.invoke("deductRawInventoryOnBatchComplete", {
              stage_id: stage.id,
              ingredients: [{
                bucket_id: form.protein_bucket_id,
                bucket_name: form.protein_bucket_name || "Protein",
                actual_lbs: releasedLbs,
                // Supervisor's chosen lot, if any; otherwise oldest lot first.
                lot_allocations: form.protein_lot_id ? [{ raw_inventory_id: form.protein_lot_id, actual_lbs: releasedLbs }] : undefined,
              }],
            });
            const proteinShort = Number(proteinRes?.data?.total_shortfall) || 0;
            if (proteinShort > 0.01) {
              setSaving(false);
              alert(`Not enough protein inventory — short by ${proteinShort} lbs. Nothing was deducted. Add stock or pick another bucket, then retry.`);
              return;
            }
            rawRackingUpdate.consumed_lots = [
              ...(liveRack?.consumed_lots || []),
              ...tagConsumedLots(proteinRes?.data?.consumed_lots, "protein", { output_lot_number: myLot }),
            ];
            queryClient.invalidateQueries({ queryKey: ["rawInventory"] });
          }
        }

        // Fryer Rack: the spice mix is consumed here and tied to the same lot as the product.
        if (capKey === "fryer_rack") {
          const fry = await deductFryerSpice({ stage, form, lot: myLot });
          if (fry.error) { setSaving(false); alert(fry.error); return; }
          Object.assign(rawRackingUpdate, fry.update);
        }

        await base44.entities.ProductionStage.update(stage.id, {
          ...rawRackingUpdate,
          status: "completed",
          completed_at: new Date().toISOString(),
          output_qty_lbs: releasedLbs,
          output_lot_number: myLot,
          racks_count: racksOnRecord.length,
          notes: form.notes || stage.notes || "",
        });

        // ── Carry-over handoff (single atomic write, single owner) ──────────────
        // This is the ONLY place the shared queue is mutated on completion. We do both
        // halves of the handoff in one update so there is never an in-between state:
        //   1. The partial this card consumed was claimed by THIS stage — drop it.
        //   2. Park this card's OWN new trailing partial (if any) as the next queue
        //      entry, UNCLAIMED, so whichever racking card opens next claims it as
        //      Rack #1 and tops it up. The LAST card produces no new partial (its
        //      trailing partial was released as-is in the rack builder), leaving the
        //      queue empty. Carried lbs were already deducted at tumble — they ride
        //      forward only as lot_contributions and are never re-counted.
        const carried = cookPlan.carriedPartial;
        const nextPartial = (carried && (carried.lbs || 0) > 0)
          ? {
              lbs: parseFloat((carried.lbs || 0).toFixed(2)),
              lot_contributions: (carried.lot_contributions || []).filter(c => (c.lbs || 0) > 0),
              claimed_by_stage_id: null,
            }
          : null;
        await base44.entities.ProductionOrder.update(order.id, { open_partial_rack: nextPartial });
        queryClient.invalidateQueries({ queryKey: ["wizardOrder", stage.order_id] });

        // Safety net: ensure the smokehouse cooking stage exists (normally already created
        // on first rack release above).
        await ensureCookingStage(order);

        queryClient.invalidateQueries({ queryKey: ["allStages"] });
        queryClient.invalidateQueries({ queryKey: ["releasedRacks"] });
        queryClient.invalidateQueries({ queryKey: ["productionOrders"] });
        onCompleted?.();
        onClose();
      } else {
        // For non-blending/non-linking stages: complete the whole stage
        const today = new Date();
        const today_str = localDateStr(today);
        const updates = {
          status: "completed",
          completed_at: new Date().toISOString(),
          ...form,
        };

        // ── Food-safety temperature gates — checked FIRST, before ANY writes ──
        // Cook must reach ≥165°F; chill must drop to ≤40°F. Block completion otherwise.
        if (capKey === "cooking" || capKey === "chilling") {
          const tempF = Number(updates.temperature_f);
          const isCook = capKey === "cooking";
          if (!updates.temperature_f || isNaN(tempF)) {
            setSaving(false);
            alert(`Enter the ${isCook ? "cook" : "cooling"} temperature before completing this stage.`);
            return;
          }
          const outOfRange = isCook ? tempF < 165 : tempF > 40;
          const initials = (updates.temp_initials || "").trim();
          if (outOfRange && !initials) {
            setSaving(false);
            alert(isCook
              ? "Cook temperature is under 165°F — enter your initials to continue."
              : "Cooling temperature is above 40°F — enter your initials to continue.");
            return;
          }
          if (outOfRange) {
            const flag = `${isCook ? "Cook" : "Cooling"} temp ${tempF}°F ${isCook ? "under 165°F" : "above 40°F"} — approved by ${initials.toUpperCase()}`;
            updates.notes = [updates.notes, flag].filter(Boolean).join(" | ");
          }
          delete updates.temp_initials;
          // Auto-assign the cook / cool lot
          const ymd = today_str.replace(/-/g, "");
          if (updates.output_lot_number) {
            // keep the auto-filled lot shown in the wizard
          } else if (isCook) {
            updates.output_lot_number = cookBatch?.lotNumber || stage.cook_batch_lot || `COOK-${stage.order_number}-${ymd}`;
          } else {
            const cb = stage.cook_batch_lot?.match(/CB(\d+)/)?.[1];
            updates.output_lot_number = `CHILL-${ymd}-${cb ? `CB${cb}` : stage.order_number}`;
          }
        }

        if (capKey === "ovencooling") {
          const err = applyOvenCoolingChecks(updates);
          if (err) { setSaving(false); alert(err); return; }
          // Cook loss: output = input × product yield, so packing receives the cooked weight.
          updates.output_qty_lbs = parseFloat(((stage.input_qty_lbs || 0) * (Number(product?.yield_percent) || 100) / 100).toFixed(2));
        }

        // ── Cooking: assemble cook batch from the racks the operator selected ──
        if (capKey === "cooking" && cookBatch) {
          updates.cook_batch_lot = cookBatch.lotNumber;
          updates.input_lot_number = cookBatch.sourceLots?.join(", ") || stage.input_lot_number || "";
          updates.input_qty_lbs = cookBatch.totalLbs;
          // Cook loss: apply the product's yield (e.g. 80% → 20% weight lost in the oven), so
          // chilling receives the cooked weight, not the raw weight that went in.
          const cookYield = (Number(product?.yield_percent) || 100) / 100;
          updates.output_qty_lbs = parseFloat((cookBatch.totalLbs * cookYield).toFixed(2));
          updates.racks_count = cookBatch.racksCount ?? cookBatch.rackIds.length;
          // Mark each selected rack as cooked + tie it to this cook batch / stage.
          for (const rackId of cookBatch.rackIds) {
            await base44.entities.RackUnit.update(rackId, {
              status: "cooked",
              cook_batch_lot: cookBatch.lotNumber,
              cooking_stage_id: stage.id,
            });
          }
        }
        // Convert temperature from Fahrenheit to Celsius for storage if present
        if (capKey === "cooking" && updates.temperature_f) {
          updates.temperature_c = parseFloat(((updates.temperature_f - 32) * 5/9).toFixed(2));
          delete updates.temperature_f;
        } else if (capKey === "chilling" && updates.temperature_f) {
          updates.temperature_c = parseFloat(((updates.temperature_f - 32) * 5/9).toFixed(2));
          delete updates.temperature_f;
        }

        // For chilling: calculate and store expiry_date on the stage so packaging can carry it forward
        if (capKey === "chilling" || capKey === "ovencooling") {
          const chillOrder = await base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0]);
          if (chillOrder?.product_id) {
            const chillProduct = await base44.entities.Product.filter({ id: chillOrder.product_id }).then(r => r?.[0]);
            if (chillProduct?.shelf_life_days) {
              updates.expiry_date = addDaysStr(chillProduct.shelf_life_days, today);
            }
          }
        }

        // ── Chopping: deduct cure + spice mix consumed in the bowl ──
        // Deductions run BEFORE the stage is marked completed, so a failure or
        // shortfall leaves the stage in progress with nothing half-done.
        if (capKey === "chopping") {
          // Output can't exceed what went into the bowl unless the operator gave a reason.
          const chopWeightError = applyChopWeightOverride(updates, stage, form);
          if (chopWeightError) { setSaving(false); alert(chopWeightError); return; }
          const chopConsumed = [...(liveStage?.consumed_lots || stage.consumed_lots || [])];
          // If an earlier attempt already took cure / spice for this batch, don't take it again.
          const cureAlready = chopConsumed.some(l => l.material_type === "cure");
          const spiceAlready = chopConsumed.some(l => l.material_type === "spice");
          if (cureAlready) updates.cure_lot_number = liveStage?.cure_lot_number || "";
          if (spiceAlready) updates.spice_mix_lot_number = liveStage?.spice_mix_lot_number || "";
          const pickedCure = cureInventory.find(c => c.lot_number === form.cure_lot_number);
          const chopOutLot = updates.output_lot_number || stage.input_lot_number || "";
          // Cure: a RawInventory bucket on the product. Deduct the entered cure amount.
          const cureLbs = Number(form.cure_amount_lbs) || 0;
          if (product?.cure_bucket_id && cureLbs > 0 && !cureAlready) {
            const cureRes = await base44.functions.invoke("deductRawInventoryOnBatchComplete", {
              stage_id: stage.id,
              ingredients: [{
                bucket_id: product.cure_bucket_id,
                bucket_name: product.cure_bucket_name || "Cure",
                // Take the cure lot the operator picked first.
                lot_allocations: pickedCure ? [{ raw_inventory_id: pickedCure.id, actual_lbs: cureLbs }] : undefined,
                actual_lbs: cureLbs,
              }],
            });
            // Abort if cure inventory was short — nothing committed by the function and the
            // stage hasn't been marked completed yet, so the operator can just fix and retry.
            if ((cureRes?.data?.total_shortfall || 0) > 0.01) {
              setSaving(false);
              alert(`Not enough cure inventory — short by ${cureRes.data.total_shortfall} lbs. Nothing was deducted. Add cure stock and retry.`);
              return;
            }
            chopConsumed.push(...tagConsumedLots(cureRes?.data?.consumed_lots, "cure", { output_lot_number: chopOutLot }));
            updates.cure_lot_number = (cureRes?.data?.consumed_lots || []).map(l => l.lot_number).filter(Boolean).join(", ");
            await base44.entities.ProductionStage.update(stage.id, { consumed_lots: chopConsumed, cure_lot_number: updates.cure_lot_number });
          }
          // Spice mix: assigned SpiceMix inventory (same shape as tumble).
          if (form.spice_mix?.lots?.length && !spiceAlready) {
            const spiceRes = await base44.functions.invoke("deductSpiceMixOnComplete", {
              stage_id: stage.id,
              lots: form.spice_mix.lots,
            });
            if ((spiceRes?.data?.total_shortfall || 0) > 0.01) {
              setSaving(false);
              alert(`Not enough spice mix — short by ${spiceRes.data.total_shortfall} lbs. Nothing was deducted. Add spice stock and retry.`);
              return;
            }
            chopConsumed.push(...tagConsumedLots(spiceRes?.data?.consumed_lots, "spice", { output_lot_number: chopOutLot }));
            updates.spice_mix_lot_number = (spiceRes?.data?.consumed_lots || []).map(l => l.lot_number).filter(Boolean).join(", ");
            await base44.entities.ProductionStage.update(stage.id, { consumed_lots: chopConsumed, spice_mix_lot_number: updates.spice_mix_lot_number });
          }
          // Water: not an inventory bucket, but recorded as a traceable ingredient with its
          // source/lot so a recall can show exactly what water went into each chop batch.
          const waterLbs = Number(form.water_amount_lbs) || 0;
          if (waterLbs > 0) {
            chopConsumed.push({
              material_type: "water",
              bucket_name: "Water",
              lot_number: form.water_lot_number || `WATER-${today_str.replace(/-/g, "")}`,
              received_date: today_str,
              lbs: parseFloat(waterLbs.toFixed(2)),
              output_lot_number: chopOutLot,
            });
          }
          updates.consumed_lots = chopConsumed;
        }

        // ── Linking: deduct casings consumed ──
        if (capKey === "linking") {
          const casingLbs = Number(form.casing_qty_lbs) || 0;
          if (form.casing_bucket_id && casingLbs > 0) {
            const casingRes = await base44.functions.invoke("deductRawInventoryOnBatchComplete", {
              stage_id: stage.id,
              ingredients: [{
                bucket_id: form.casing_bucket_id,
                bucket_name: form.casing_bucket_name || product?.casing_bucket_name || "Casings",
                actual_lbs: casingLbs,
              }],
            });
            if ((casingRes?.data?.total_shortfall || 0) > 0.01) {
              setSaving(false);
              alert(`Not enough casings — short by ${casingRes.data.total_shortfall} lbs. Nothing was deducted. Add casing stock and retry.`);
              return;
            }
            updates.consumed_lots = [
              ...(stage.consumed_lots || []),
              ...tagConsumedLots(casingRes?.data?.consumed_lots, "casing", {
                output_lot_number: updates.output_lot_number || stage.input_lot_number || "",
              }),
            ];
          }
        }

        // If this is packaging: push into the FG bucket AND create an InventoryItem lot
        if (capKey === "packaging") {
          // Record what was actually packed (may differ from cooling weight) so the stage
          // shows the real packing yield gain/loss.
          applyPackYield(updates, stage, form, product);
          await pushPackagingToFinishedGoods({ stage, updates, form, queryClient });
        }

        // Flatten: take the protein out of the chosen bucket and record its lots.
        if (capKey === "flatten") {
          const flattenError = await deductFlattenProtein({ stage, liveStage, form, updates });
          if (flattenError) { setSaving(false); alert(flattenError); return; }
          queryClient.invalidateQueries({ queryKey: ["rawInventory"] });
        }

        // Everything above succeeded — only NOW mark the stage completed. Marking it
        // earlier meant a failed deduction/FG push could leave a "completed" stage with
        // no inventory movement, and could let the auto-archive fire prematurely.
        await base44.entities.ProductionStage.update(stage.id, updates);

        if (capKey === "flatten") await releaseFlattenBatch({ stage, updates });

        // ── Mixer special case: update paired linking stages with mixer output lot ──
        if (capKey === "mixer") {
          const mixerOutputLot = updates.output_lot_number || "";
          const mixerOutputQty = updates.output_qty_lbs || stage.input_qty_lbs || 0;
          if (mixerOutputLot) {
            // Find the linking stages for this order that are available/in_progress and not yet
            // assigned to a cook batch — update their input_lot_number to the mixer combined output
            const linkingStages = await base44.entities.ProductionStage.filter({
              order_id: stage.order_id,
              capability_key: "linking",
            });
            // Match by batch tag if available, else fall back to all unassigned linking stages
            const batchTagFromNotes = stage.batch_tag || stage.notes?.match(/blend-batch-\d+/)?.[0] || null;
            // Linking stages are "locked" when created by blending; mixer unlocks them
            const targetLinking = linkingStages.filter(s =>
              (s.status === "locked" || s.status === "available" || s.status === "in_progress") &&
              !s.cook_batch_lot
            );
            const pairedLinking = batchTagFromNotes
              ? targetLinking.filter(s => (s.batch_tag || s.notes || "").includes(batchTagFromNotes))
              : targetLinking;
            // If tag match found, update those; otherwise update all unassigned (single-batch flow)
            const stagesToUpdate = pairedLinking.length > 0 ? pairedLinking : targetLinking;
            for (const ls of stagesToUpdate) {
              await base44.entities.ProductionStage.update(ls.id, {
                status: "available",
                input_lot_number: mixerOutputLot,
                input_qty_lbs: parseFloat(mixerOutputQty.toFixed ? mixerOutputQty.toFixed(2) : mixerOutputQty),
              });
            }
          }
        }

        // Unlock next stage and pass lot traceability (or create it if it doesn't exist)
        const allStages = await base44.entities.ProductionStage.filter({ order_id: stage.order_id });
        let nextStage = allStages.find(s => s.step_number === stage.step_number + 1 && s.status !== "completed" && s.id !== stage.id);
        
        // For chilling, create a packaging stage if one doesn't exist for this cook batch
        if (capKey === "chilling" || capKey === "ovencooling") {
          const chillOrder = await base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0]);
          if (chillOrder?.flow_id) {
            const chillFlow = await base44.entities.ProductFlow.filter({ id: chillOrder.flow_id }).then(r => r?.[0]);
            // Find packaging step by capability_key, not step_number (robust across multi-batch flows)
            const packFlowStep = chillFlow?.steps?.find(s => s.capability_key === "packaging");
            if (packFlowStep) {
              const cooledQty = updates.output_qty_lbs || stage.input_qty_lbs || 0;
              const cooledLot = updates.output_lot_number || stage.input_lot_number || "";
              const cookBatchLotKey = stage.cook_batch_lot || cooledLot;
              // Dedup on the SOURCE chilling stage id — NOT cook_batch_lot. Operators often
              // reuse the same default cook lot (or it's empty) across multiple separate
              // cooling batches; keying on the lot would make the 2nd/3rd cooling batch find
              // the 1st batch's packaging stage already present and skip creation, silently
              // collapsing two cooling batches into one packaging stage (a lost batch).
              // All cooling batches of the order accumulate into ONE packing job.
              await addCoolingBatchToPackagingJob({
                stage,
                packFlowStep,
                cooledQty,
                cooledLot,
                cookBatchLot: cookBatchLotKey,
                expiryDate: updates.expiry_date,
              });
            }
          }
        }

        // For cooking stage, create chilling stages
         // Detect flow type by checking if stage's cook_batch_lot suggests multi-batch
         if (capKey === "cooking") {
           const cookOrder = await base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0]);
           if (cookOrder?.flow_id) {
             const cookFlow = await base44.entities.ProductFlow.filter({ id: cookOrder.flow_id }).then(r => r?.[0]);
             const chillFlowStep = cookFlow?.steps?.find(s => s.capability_key === "chilling");
             if (chillFlowStep) {
               // Detect multi-batch: if cookPlan exists OR if stage.cook_batch_lot matches CB* pattern
               const isMultiBatch = cookPlan?.cookBatches?.length > 0 || /^CB\d+/.test(stage.cook_batch_lot || "");

               if (isMultiBatch && cookPlan?.cookBatches?.length > 0) {
                 // Multi-batch with active cookPlan: save sub_batches and create per-batch chilling
                 const cookedSubBatches = cookPlan.cookBatches.map((batch) => ({
                   sub_batch_id: `cooked-batch-${batch.cookBatchNumber}-${Date.now()}`,
                   label: `Cook Batch #${batch.cookBatchNumber}`,
                   qty_lbs: parseFloat(batch.lbs.toFixed(2)),
                   status: "completed",
                   cook_batch_number: batch.cookBatchNumber,
                 }));
                 await base44.entities.ProductionStage.update(stage.id, {
                   sub_batches: cookedSubBatches,
                 });
                 for (const batch of cookPlan.cookBatches) {
                   const batchQty = parseFloat(batch.lbs.toFixed(2));
                   const lotNum = `CB${batch.cookBatchNumber}-${stage.order_number}-${today_str}`;
                   const existingChillStages = await base44.entities.ProductionStage.filter({
                     order_id: stage.order_id,
                     capability_key: "chilling",
                     cook_batch_lot: lotNum,
                   });
                   if (existingChillStages.length === 0) {
                     await base44.entities.ProductionStage.create({
                       order_id: stage.order_id,
                       order_number: stage.order_number,
                       product_name: stage.product_name,
                       step_number: chillFlowStep.step_number,
                       capability_id: chillFlowStep.capability_id,
                       capability_key: chillFlowStep.capability_key,
                       capability_name: chillFlowStep.capability_name,
                       work_profile_id: chillFlowStep.work_profile_id || "",
                       work_profile_name: chillFlowStep.work_profile_name || "",
                       status: "available",
                       input_qty_lbs: batchQty,
                       input_lot_number: lotNum,
                       cook_batch_lot: lotNum,
                     });
                   }
                 }
               } else if (isMultiBatch && /^CB\d+/.test(stage.cook_batch_lot)) {
                 // Multi-batch detected from existing stage.cook_batch_lot (cooking opened later, no cookPlan)
                 const outputQty = updates.output_qty_lbs || stage.input_qty_lbs || 0;
                 const existingChillStages = await base44.entities.ProductionStage.filter({
                   order_id: stage.order_id,
                   capability_key: "chilling",
                   cook_batch_lot: stage.cook_batch_lot,
                 });
                 if (existingChillStages.length === 0) {
                   await base44.entities.ProductionStage.create({
                     order_id: stage.order_id,
                     order_number: stage.order_number,
                     product_name: stage.product_name,
                     step_number: chillFlowStep.step_number,
                     capability_id: chillFlowStep.capability_id,
                     capability_key: chillFlowStep.capability_key,
                     capability_name: chillFlowStep.capability_name,
                     work_profile_id: chillFlowStep.work_profile_id || "",
                     work_profile_name: chillFlowStep.work_profile_name || "",
                     status: "available",
                     input_qty_lbs: parseFloat(outputQty.toFixed ? outputQty.toFixed(2) : outputQty),
                     input_lot_number: stage.cook_batch_lot,
                     cook_batch_lot: stage.cook_batch_lot,
                   });
                 }
               } else {
                 // Single cook batch per cooking stage → exactly one chilling stage.
                 // Dedup on the SOURCE cooking stage id (stored in source_cooking_stage_id),
                 // not the lot number — operators often reuse the same default cook lot
                 // (e.g. "COOK-20240101") across multiple separate cook batches, and keying
                 // on the lot would collapse 3 cook batches into a single chilling batch.
                 const outputQty = updates.output_qty_lbs || stage.input_qty_lbs || 0;
                 const cookOutputLot = updates.output_lot_number || stage.input_lot_number || `COOK-${stage.order_number}-${today_str}`;
                 const cookBatchKey = stage.cook_batch_lot || cookOutputLot;
                 const allChillForOrder = await base44.entities.ProductionStage.filter({
                   order_id: stage.order_id,
                   capability_key: "chilling",
                 });
                 const alreadyChilled = allChillForOrder.some(s => s.source_cooking_stage_id === stage.id);
                 if (!alreadyChilled) {
                   await base44.entities.ProductionStage.create({
                     order_id: stage.order_id,
                     order_number: stage.order_number,
                     product_name: stage.product_name,
                     step_number: chillFlowStep.step_number,
                     capability_id: chillFlowStep.capability_id,
                     capability_key: chillFlowStep.capability_key,
                     capability_name: chillFlowStep.capability_name,
                     work_profile_id: chillFlowStep.work_profile_id || "",
                     work_profile_name: chillFlowStep.work_profile_name || "",
                     status: "available",
                     input_qty_lbs: parseFloat(outputQty.toFixed ? outputQty.toFixed(2) : outputQty),
                     input_lot_number: cookOutputLot,
                     cook_batch_lot: cookBatchKey,
                     source_cooking_stage_id: stage.id,
                   });
                 }
               }
             }
           }
         }

        // For mixer: linking stages are already updated above — skip generic next-stage unlock
        // For chopping: create independent linking stage instead of updating one
        if (capKey === "mixer") {
          // Already handled above — no further stage routing needed
        } else if (capKey === "chopping") {
          const choppingOrder = await base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0]);
          if (choppingOrder?.flow_id) {
            const choppingFlow = await base44.entities.ProductFlow.filter({ id: choppingOrder.flow_id }).then(r => r?.[0]);
            const chopOutputQty = updates.output_qty_lbs || stage.input_qty_lbs || 0;
            const chopOutputLot = updates.output_lot_number || stage.input_lot_number || "";

            // Kielbasa flow: chopping output goes to the mixer as binder
            const mixerFlowStep = choppingFlow?.steps?.find(s => s.capability_key === "mixer");
            if (mixerFlowStep) {
              // Find the exact locked mixer stage paired with THIS chopping batch via batch tag
              const existingMixerStages = await base44.entities.ProductionStage.filter({
                order_id: stage.order_id,
                capability_key: "mixer",
              });
              const batchTagFromNotes = stage.batch_tag || stage.notes?.match(/blend-batch-\d+/)?.[0] || null;
              const lockedMixerStage = batchTagFromNotes
                ? existingMixerStages.find(s => s.status === "locked" && (s.batch_tag || s.notes || "").includes(batchTagFromNotes))
                : existingMixerStages.find(s => s.status === "locked");
              if (lockedMixerStage) {
                await base44.entities.ProductionStage.update(lockedMixerStage.id, {
                  binder_lot_number: chopOutputLot,
                  binder_qty_lbs: chopOutputQty,
                  status: "available",
                });
              }
            } else {
              // Standard non-kielbasa chopping: create the next stage (e.g. linking directly)
              const sortedSteps = [...(choppingFlow?.steps || [])].sort((a, b) => a.step_number - b.step_number);
              const nextStep = sortedSteps.find(s => s.step_number > stage.step_number);
              if (nextStep) {
                await base44.entities.ProductionStage.create({
                  order_id: stage.order_id,
                  order_number: stage.order_number,
                  product_name: stage.product_name,
                  step_number: nextStep.step_number,
                  capability_id: nextStep.capability_id,
                  capability_key: nextStep.capability_key,
                  capability_name: nextStep.capability_name,
                  work_profile_id: nextStep.work_profile_id || "",
                  work_profile_name: nextStep.work_profile_name || "",
                  status: "available",
                  input_qty_lbs: chopOutputQty,
                  input_lot_number: chopOutputLot,
                });
              }
            }
          }
        } else if (capKey === "cooking" && cookBatch) {
          // Smokehouse: after cooking this batch, if any released racks remain for the order
          // (or any order of the same product), re-spawn a fresh cooking card so the operator
          // can build the next cook batch.
          // Check if any released racks remain for this product.
          const remaining = await base44.entities.RackUnit.filter({
            product_name: stage.product_name,
            status: "released",
          });
          if (remaining.length > 0) {
            const existingCook = await base44.entities.ProductionStage.filter({
              order_id: stage.order_id,
              capability_key: "cooking",
            });
            const openCook = existingCook.find(s => s.status === "available" || s.status === "in_progress");
            if (!openCook) {
              await base44.entities.ProductionStage.create({
                order_id: stage.order_id,
                order_number: stage.order_number,
                product_name: stage.product_name,
                step_number: stage.step_number,
                capability_id: stage.capability_id,
                capability_key: stage.capability_key,
                capability_name: stage.capability_name,
                work_profile_id: stage.work_profile_id || "",
                work_profile_name: stage.work_profile_name || "",
                status: "available",
                input_qty_lbs: 0,
              });
            }
          }
          queryClient.invalidateQueries({ queryKey: ["releasedRacks"] });
        } else if (capKey !== "chilling" && capKey !== "ovencooling" && nextStage?.status === "locked") {
          // Chilling already created its own packaging card above — unlocking the order's
          // placeholder packaging stage too would create a duplicate packaging job.
          // For other stages: update existing locked stage
          const rawQty = updates.output_qty_lbs || stage.input_qty_lbs || 0;
          const productYield = product?.yield_percent;
          const yieldFraction = (productYield || 100) / 100;
          // Cooking output already has yield applied — only apply it if no output was recorded.
          const nextInputQty = capKey === "cooking" && !updates.output_qty_lbs ? parseFloat((rawQty * yieldFraction).toFixed(2)) : rawQty;
          
          let nextInputLot = "";
          if (capKey === "packaging") {
            nextInputLot = updates.lot_number || "";
          } else if (capKey === "cooking" || capKey === "chilling" || capKey === "racking" || capKey === "ovencooling") {
            nextInputLot = updates.output_lot_number || stage.cook_batch_lot || stage.input_lot_number || "";
          } else {
            nextInputLot = stage.cook_batch_lot || stage.input_lot_number || "";
          }

          await base44.entities.ProductionStage.update(nextStage.id, {
            status: "available",
            input_qty_lbs: nextInputQty,
            input_lot_number: nextInputLot,
          });
        }

        queryClient.invalidateQueries({ queryKey: ["allStages"] });
        queryClient.invalidateQueries({ queryKey: ["productionOrders"] });

        onCompleted?.();
        onClose();
      }
    } catch (err) {
      console.error("Stage completion failed:", err);
      alert(`Could not complete this stage — inventory was not fully deducted.\n\n${err?.message || err}\n\nPlease retry.`);
    } finally {
      setSaving(false);
    }
  };

  const progressPct = lastStep > 1 ? Math.round(((step - 1) / (lastStep - 1)) * 100) : 0;

  const Icon = STAGE_ICONS[capKey] || Package;
  const stageLabel = capKey ? capKey.charAt(0).toUpperCase() + capKey.slice(1) : "";

  // ── Render ──
  return (
    <StageOrderContext.Provider value={stage?.order_id || null}>
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="w-full max-w-2xl max-h-[95vh] sm:max-h-[90vh] overflow-hidden flex flex-col p-0">
        {/* ── Header ── */}
        <div className="flex items-center gap-3 px-5 py-4 border-b bg-card shrink-0">
          <div className="w-10 h-10 rounded-xl bg-chart-1/15 flex items-center justify-center shrink-0">
            <Icon className="w-5 h-5 text-chart-1" />
          </div>
          <div className="min-w-0">
            <DialogTitle className="text-base font-bold leading-tight">{stageLabel} — {stage?.product_name}</DialogTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Order <span className="font-semibold text-foreground">#{stage?.order_number}</span>
              &nbsp;·&nbsp;Step {stage?.step_number}
              &nbsp;·&nbsp;<span className="font-semibold text-foreground">{stage?.input_qty_lbs || 0} lbs</span> in
            </p>
          </div>
        </div>

        {/* ── Scrollable body ── */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          <IncomingWeightWarning stage={stage} order={wizardOrder} product={product} />
          {/* ── INTRO ── */}
          {step === 0 && (
            <IntroStep
              stage={stage}
              capKey={capKey}
              stageLabel={stageLabel}
              resolvedBatches={resolvedBatches}
              measureSteps={measureSteps}
              product={product}
              saving={saving}
              onStart={handleStart}
              usesIngredientBatches={usesIngredientBatches}
            />
          )}

          {/* ── INGREDIENT BATCH STEP (blending) ── */}
          {isBatchStep && currentBatch && (
            <BatchConfirmStep
              batch={currentBatch}
              batchIdx={step - 1}
              totalBatches={totalBatches}
              progressPct={progressPct}
              onUpdateIngredient={updateIngredient}
              onConfirmIngredient={confirmIngredient}
              allConfirmed={allConfirmedInBatch(currentBatch)}
              onBack={() => setStep(s => s - 1)}
              onComplete={handleComplete}
              saving={saving}
            />
          )}

          {/* ── MEASUREMENT STEP ── */}
          {isMeasureStep && currentMeasureStep && (
           <MeasureStep
             stepDef={currentMeasureStep}
             stepIndex={step - 1}
             totalSteps={totalMeasureSteps}
             progressPct={progressPct}
             form={form}
             setForm={setForm}
             casingBuckets={casingBuckets}
             cureInventory={cureInventory}
             compatibleHotdogProducts={compatibleHotdogProducts}
             capKey={capKey}
             stage={stage}
             product={product}
             cookBatch={cookBatch}
             setCookBatch={setCookBatch}
             cookPlan={cookPlan}
             setCookPlan={setCookPlan}
             openPartialRack={openPartialRack}
             rackCapacityLbs={rackCapacityLbs}
             isFinalRacking={isFinalRacking}
             rackDefaultLot={stage?.input_lot_number || buildStageLot({ orderNumber: stage?.order_number, capabilityKey: "racking" })}
             persistedRacks={persistedRacks}
             onReleaseRack={handleReleaseRack}
             onUnreleaseRack={handleUnreleaseRack}
             onBack={() => setStep(s => s - 1)}
             onNext={() => setStep(s => s + 1)}
             isLast={step === totalMeasureSteps}
             autoCalculatedCases={capKey === "packaging" ? Math.floor((stage?.input_qty_lbs || 0) / (caseWeightOf(product) || 1)) : 0}
           />
          )}

          {/* ── FINAL REVIEW ── */}
          {isFinalStep && (
            <FinalStep
              stage={stage}
              capKey={capKey}
              stageLabel={stageLabel}
              resolvedBatches={resolvedBatches}
              form={form}
              setForm={setForm}
              cookBatch={cookBatch}
              cookPlan={cookPlan}
              persistedRacks={persistedRacks}
              product={product}
              saving={saving}
              onBack={() => setStep(lastStep - 1)}
              onComplete={handleComplete}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
    </StageOrderContext.Provider>
  );
}