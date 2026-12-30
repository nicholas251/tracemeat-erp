import { base44 } from "@/api/base44Client";
import { addDaysStr } from "@/lib/localDate";

const r2 = (n) => parseFloat((Number(n) || 0).toFixed(2));

// Splitting at packing finishes the original product's job. Each product it was split
// into gets its own packing card, carrying its share of the weight, the lots that weight
// came from, and its own shelf life counted from the day the run was cooled.
export async function openSplitPackagingJobs({ stage, mainProduct, splits, expiryDate, componentLots }) {
  // One card per product, even if the same product was added twice.
  const byProduct = {};
  for (const s of splits) {
    if (!s.product_id || !(Number(s.lbs) > 0)) continue;
    byProduct[s.product_id] = { ...s, lbs: (byProduct[s.product_id]?.lbs || 0) + Number(s.lbs) };
  }
  const active = Object.values(byProduct);
  if (!active.length) return;

  // Safe to retry: a card already opened from this job is not opened again.
  const existing = await base44.entities.ProductionStage.filter({ split_from_stage_id: stage.id });
  const sourceLots = componentLots.filter(l => (l.lbs || 0) > 0);
  const sourceTotal = sourceLots.reduce((s, l) => s + l.lbs, 0);
  const mainDays = Number(mainProduct?.shelf_life_days) || 0;
  const fromName = mainProduct?.name || stage.product_name || "";

  for (const split of active) {
    if (existing.some(s => s.split_product_id === split.product_id)) continue;
    const target = await base44.entities.Product.get(split.product_id);
    const lbs = r2(split.lbs);
    const days = Number(target?.shelf_life_days) || 0;
    // Own shelf life from the same start day as the original; the run's expiry if none is set.
    const splitExpiry = !days ? expiryDate
      : expiryDate && mainDays ? addDaysStr(days - mainDays, new Date(`${expiryDate}T00:00:00`))
      : addDaysStr(days);

    await base44.entities.ProductionStage.create({
      order_id: stage.order_id,
      order_number: stage.order_number,
      product_name: target?.name || split.product_name || "",
      step_number: stage.step_number,
      capability_id: stage.capability_id,
      capability_key: stage.capability_key,
      capability_name: stage.capability_name,
      work_profile_id: stage.work_profile_id || "",
      work_profile_name: stage.work_profile_name || "",
      status: "available",
      input_qty_lbs: lbs,
      input_lot_number: stage.input_lot_number || "",
      cook_batch_lot: stage.cook_batch_lot || "",
      // The same upstream lots, each with its share of the weight that moved over.
      sub_batches: sourceLots.map((l, i) => ({
        sub_batch_id: `${stage.id}-split-${split.product_id}-${i}`,
        label: `Split from ${fromName}`,
        lot_number: l.lot_number,
        qty_lbs: r2((l.lbs / sourceTotal) * lbs),
        status: "active",
      })),
      split_product_id: split.product_id,
      split_from_stage_id: stage.id,
      split_from_product_name: fromName,
      ...(splitExpiry ? { expiry_date: splitExpiry } : {}),
    });
  }
}