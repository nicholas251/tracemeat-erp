import { calcBlendBatchCount } from "@/lib/blendBatchMath";

const TUMBLE_KEYS = ["tumble", "tumbling", "mixer"];

// Everything a new production order will take out of stock, so it can be set aside
// when the order is created: protein, spice mix, cure and casings.
export function orderMaterialNeeds(product, firstStepKey, rawLbs) {
  if (!product || !(rawLbs > 0)) return [];
  const needs = [];
  const ings = (product.blend_ingredients || []).filter((i) => i.bucket_id);

  if (firstStepKey === "blending") {
    const total = ings.reduce((s, i) => s + (Number(i.quantity_lbs) || 0), 0);
    const ratio = total > 0 ? rawLbs / total : 1;
    for (const i of ings) {
      needs.push({ material_type: "protein", bucket_id: i.bucket_id, bucket_name: i.bucket_name, lbs: (Number(i.quantity_lbs) || 0) * ratio });
    }
  } else {
    // Every other flow takes the whole raw weight from one protein bucket.
    const p = ings.find((i) => i.category === "protein") || ings[0];
    if (p) needs.push({ material_type: "protein", bucket_id: p.bucket_id, bucket_name: p.bucket_name, lbs: rawLbs });
  }

  const isTumble = TUMBLE_KEYS.includes(firstStepKey);
  const spiceQty = Number(product.chop_spice_qty_lbs) || 0;
  const cureQty = Number(product.chop_cure_lbs) || 0;
  const tumbleBatch = Number(product.tumble_batch_lbs) || Number(product.blend_batch_lbs) || 0;
  const chopBatch = (Number(product.blend_batch_lbs) || 0) + (Number(product.chop_water_lbs) || 0) + spiceQty + cureQty;
  const batches = isTumble
    ? (tumbleBatch ? Math.ceil(rawLbs / tumbleBatch) : 1)
    : (calcBlendBatchCount(rawLbs, chopBatch) || 1);

  if (product.chop_spice_mix_id && spiceQty > 0) {
    // Tumbling adds spice in proportion to the protein in each batch.
    const lbs = isTumble && tumbleBatch ? (rawLbs * spiceQty) / tumbleBatch : spiceQty * batches;
    needs.push({ material_type: "spice", spice_mix_id: product.chop_spice_mix_id, bucket_name: product.chop_spice_mix_name, lbs });
  }
  if (cureQty > 0 && product.cure_bucket_id) {
    needs.push({ material_type: "cure", bucket_id: product.cure_bucket_id, bucket_name: product.cure_bucket_name, lbs: cureQty * batches });
  }
  const casingQty = Number(product.casing_qty_per_batch_lbs) || 0;
  if (!product.no_casings && casingQty > 0 && product.casing_bucket_id) {
    needs.push({ material_type: "casing", bucket_id: product.casing_bucket_id, bucket_name: product.casing_bucket_name, lbs: casingQty * batches });
  }
  return needs;
}