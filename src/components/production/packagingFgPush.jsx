import { base44 } from "@/api/base44Client";
import { localDateStr, addDaysStr } from "@/lib/localDate";
import { openSplitPackagingJobs } from "./splitPackagingJobs";

// ── Packaging → Finished Goods push ──────────────────────────────────────────
// Extracted from StageWizard.handleComplete to keep that file editable. Pushes the
// packaged output into FinishedGoodsBucket + InventoryItem records, including any
// "package remainder as other product" splits. Behavior is unchanged from the
// original inline implementation.
export async function pushPackagingToFinishedGoods({ stage, updates, form, queryClient }) {
  const today = new Date();
  const today_str = localDateStr(today);

  const order = await base44.entities.ProductionOrder.filter({ id: stage.order_id }).then(r => r?.[0]);
  if (!order) return;

  const datePart = today_str.replace(/-/g, "");
  const rand = Math.floor(Math.random() * 900 + 100);
  let baseFgLot = updates.lot_number || `FG-${datePart}-${(order.order_number || "").replace(/\D/g, "").slice(-4)}-${rand}`;

  const packagesProduced = updates.packages_produced || 0;

  // ── Recall traceability: what is physically inside the FG lots this stage makes ──
  // The cook batch that fed this packaging stage, plus every carry-over lot the operator
  // pulled in. Stamped on each InventoryItem / FG bucket lot so a recall on any upstream
  // lot can reach the exact finished-goods lots (and from there, the customers).
  const cookBatchLot = stage.cook_batch_lot || stage.input_lot_number || "";
  const componentLots = [];
  // An order-level packing job holds several cooling batches — credit each one with its
  // own lbs instead of attributing the whole total to a single batch.
  const coolingBatches = (stage.sub_batches || []).filter(sb => (sb.qty_lbs || 0) > 0);
  if (coolingBatches.length) {
    for (const sb of coolingBatches) {
      componentLots.push({ lot_number: sb.lot_number, lbs: parseFloat(sb.qty_lbs.toFixed(2)), source: "cooling_batch" });
    }
  } else if (cookBatchLot) {
    componentLots.push({ lot_number: cookBatchLot, lbs: parseFloat((stage.input_qty_lbs || 0).toFixed(2)), source: "cook_batch" });
  }
  for (const id of (form.carryover_ids || [])) {
    const co = await base44.entities.UnfinishedCase.filter({ id }).then(r => r?.[0]);
    for (const c of (co?.lot_contributions || [])) {
      if ((c.lbs || 0) > 0) componentLots.push({ lot_number: c.lot_number, lbs: parseFloat(c.lbs.toFixed(2)), source: "carry_over" });
    }
  }
  const fgLink = { source_stage_id: stage.id, cook_batch_lot: cookBatchLot };

  // Check if splits are defined (hot dog multi-product flow)
  const splits = form.finished_product_splits && form.finished_product_splits.length > 0 ? form.finished_product_splits : null;

  // Try to carry expiry date from the chilling stage that produced this packaging stage.
  // Prefer the DIRECT link (source_chilling_stage_id) — cook lot numbers are often reused
  // across batches, so matching on the lot could pick up ANOTHER batch's expiry date.
  // A multi-batch packing job already carries the earliest expiry of its cooling batches.
  let expiryDate = stage.expiry_date || null;
  if (!expiryDate && (stage.source_chilling_stage_id || stage.cook_batch_lot)) {
    const allOrderStages = await base44.entities.ProductionStage.filter({ order_id: stage.order_id });
    const chillingStage =
      (stage.source_chilling_stage_id
        ? allOrderStages.find(s => s.id === stage.source_chilling_stage_id)
        : null) ||
      (stage.cook_batch_lot
        ? allOrderStages.find(
            s => s.capability_key === "chilling" && s.cook_batch_lot === stage.cook_batch_lot && s.status === "completed"
          )
        : null);
    expiryDate = chillingStage?.expiry_date || null;
  }

  // A split card packs the product it was split into; otherwise the order's own product.
  const targetProductId = stage.split_product_id || order.product_id;
  const productData = await base44.entities.Product.filter({ id: targetProductId }).then(r => r?.[0]);
  const shelfLifeDays = productData?.shelf_life_days || null;
  const caseWeightLbs = productData?.case_weight_lbs || 1;

  if (!expiryDate && shelfLifeDays) {
    expiryDate = addDaysStr(shelfLifeDays, today);
  }

  // Lot number = expiry date (MMDDYY, from the product's shelf life) + order number.
  if (shelfLifeDays) {
    // Use the real expiry (set at cooling) so the lot code always matches the expiry date.
    const shelfExpiry = expiryDate || addDaysStr(shelfLifeDays, today);
    const [y, m, d] = shelfExpiry.split("-");
    const orderDigits = (order.order_number || "").replace(/\D/g, "").slice(-4).padStart(4, "0");
    baseFgLot = `${m}${d}${y.slice(2)}-${orderDigits}`;
  }
  // A split product's lot is kept apart from the original product's lot on the same order.
  if (stage.split_product_id) baseFgLot = `${baseFgLot}-${productData?.sku || "SPLIT"}`.slice(0, 50);
  const fgNote = `${stage.split_product_id ? "Split from packaging stage" : "Created from packaging stage"}. Cook batch: ${stage.cook_batch_lot || stage.input_lot_number || ""}`;

  const casesProduced = Number(packagesProduced) || 0;
  const actualOutputLbs = casesProduced * caseWeightLbs;

  // Push original product to FG bucket — only when it actually produced cases. If the
  // whole output was split into other products or carried over, skip creating an
  // empty 0-lb lot and inventory record for the original product.
  if (casesProduced > 0) {
  const existingBuckets = await base44.entities.FinishedGoodsBucket.filter({ product_id: targetProductId });
  const bucket = existingBuckets[0];

  if (bucket) {
    const newLots = [...(bucket.lots || []), {
      lot_number: baseFgLot,
      production_date: today_str,
      expiry_date: expiryDate,
      quantity_lbs: parseFloat(actualOutputLbs.toFixed(2)),
      cases: casesProduced,
      order_number: order.order_number || "",
      ...fgLink,
      status: "available",
    }];
    await base44.entities.FinishedGoodsBucket.update(bucket.id, {
      quantity_lbs: parseFloat(((bucket.quantity_lbs || 0) + actualOutputLbs).toFixed(2)),
      cases_on_hand: (bucket.cases_on_hand || 0) + casesProduced,
      lots: newLots,
    });
  } else {
    await base44.entities.FinishedGoodsBucket.create({
      product_id: targetProductId || "",
      product_name: productData?.name || stage.product_name || order.product_name || "",
      sku: productData?.sku || "",
      product_number: productData?.product_number || "",
      category: productData?.category || "",
      quantity_lbs: parseFloat(actualOutputLbs.toFixed(2)),
      cases_on_hand: casesProduced,
      case_weight_lbs: caseWeightLbs,
      lots: [{
        lot_number: baseFgLot,
        production_date: today_str,
        expiry_date: expiryDate,
        quantity_lbs: parseFloat(actualOutputLbs.toFixed(2)),
        cases: casesProduced,
        order_number: order.order_number || "",
        ...fgLink,
        status: "available",
      }],
      status: "active",
    });
  }

  await base44.entities.InventoryItem.create({
    product_id: targetProductId || "",
    product_name: productData?.name || stage.product_name || order.product_name || "",
    sku: productData?.sku || "",
    batch_id: stage.order_id,
    batch_number: order.order_number || "",
    lot_number: baseFgLot,
    ...fgLink,
    component_lots: componentLots,
    quantity_lbs: parseFloat(actualOutputLbs.toFixed(2)),
    original_quantity_lbs: parseFloat(actualOutputLbs.toFixed(2)),
    status: "available",
    production_date: today_str,
    expiry_date: expiryDate,
    notes: fgNote,
  });
  }

  // A split finishes this product's job: open a packing card for each product it was
  // split into, carrying the weight and the lots it came from.
  // Rework split to another product moves the same way.
  const reworkSplits = (form.rack_rework || [])
    .filter(r => r.disposition === "split" && r.split_product_id && r.rework_lbs > 0)
    .map(r => ({ product_id: r.split_product_id, product_name: r.split_product_name, lbs: r.rework_lbs }));
  const parsedSplits = [...(splits || []).map(s => typeof s === 'string' ? JSON.parse(s) : s), ...reworkSplits];
  if (parsedSplits.length > 0) {
    await openSplitPackagingJobs({ stage, mainProduct: productData, splits: parsedSplits, expiryDate, componentLots });
  }

  // ── Unfinished case carry-over ──────────────────────────────────────────────
  // If the operator parked a leftover remainder, create an OPEN UnfinishedCase record
  // carrying its lot contributions + the original run's expiry (preserved when added back).
  if (form.unfinished_allocated && (form.unfinished_remainder_lbs || 0) > 0.001) {
    await base44.entities.UnfinishedCase.create({
      product_id: targetProductId || "",
      product_name: productData?.name || stage.product_name || order.product_name || "",
      sku: productData?.sku || "",
      category: productData?.category || "",
      lbs: parseFloat((form.unfinished_remainder_lbs || 0).toFixed(2)),
      lot_contributions: (form.unfinished_remainder_lots || []).filter(c => (c.lbs || 0) > 0),
      source_order_id: stage.order_id,
      source_order_number: order.order_number || "",
      source_stage_id: stage.id,
      production_date: today_str,
      expiry_date: expiryDate,
      status: "open",
    });
  }

  // ── Consume carry-overs pulled into this run ────────────────────────────────
  // Carry-overs the operator selected at packing are now packed — mark them consumed,
  // stamping which order absorbed them. Their original expiry on the record is untouched.
  // Re-read each one first and only consume those still OPEN, so a carry-over already
  // absorbed by another run (stale selection) is skipped instead of double-stamped.
  for (const id of (form.carryover_ids || [])) {
    const current = await base44.entities.UnfinishedCase.filter({ id }).then(r => r?.[0]);
    if (!current || current.status !== "open") continue;
    await base44.entities.UnfinishedCase.update(id, {
      status: "consumed",
      consumed_order_id: stage.order_id,
      consumed_order_number: order.order_number || "",
      consumed_at: new Date().toISOString(),
    });
  }

  queryClient.invalidateQueries({ queryKey: ["inventory"] });
  queryClient.invalidateQueries({ queryKey: ["fg_buckets"] });
  // Carry-over lists: the dashboard tab reads ["allCarryOvers"]; the packing picker reads
  // ["openCarryOvers", productId]. Prefix-invalidate both so consumed items drop off and
  // any newly-parked remainder appears, without a manual refresh.
  queryClient.invalidateQueries({ queryKey: ["openCarryOvers"] });
  queryClient.invalidateQueries({ queryKey: ["allCarryOvers"] });
  queryClient.refetchQueries({ queryKey: ["allCarryOvers"] });
}