import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";

// Actual yield per product across its finished orders: weight packed out vs raw weight
// into the oven. Carry-over pulled in from another run is left out, since it was not
// cooked in that run. Returns { [product_id]: { yieldPct, runs } }.
async function loadActualYields() {
  const orders = await base44.entities.ProductionOrder.filter({ status: "completed" });
  const ids = orders.map(o => o.id);
  if (!ids.length) return {};
  const done = { order_id: { $in: ids }, status: "completed" };
  const [cook, pack, carryIns] = await Promise.all([
    base44.entities.ProductionStage.aggregate({ query: { ...done, capability_key: { $regex: "cook|ovencooling" } }, groupBy: "order_id", sum: ["input_qty_lbs"] }),
    base44.entities.ProductionStage.aggregate({ query: { ...done, capability_key: { $regex: "pack", $ne: "sous_vide_pack" } }, groupBy: "order_id", sum: ["output_qty_lbs"] }),
    base44.entities.UnfinishedCase.filter({ consumed_order_id: { $in: ids } }),
  ]);
  const raw = Object.fromEntries(cook.rows.map(r => [r.order_id, r.sum_input_qty_lbs || 0]));
  const packed = Object.fromEntries(pack.rows.map(r => [r.order_id, r.sum_output_qty_lbs || 0]));
  for (const c of carryIns) {
    if (c.source_order_id !== c.consumed_order_id) packed[c.consumed_order_id] = (packed[c.consumed_order_id] || 0) - (c.lbs || 0);
  }

  const totals = {};
  for (const o of orders) {
    if (!(raw[o.id] > 0) || !(packed[o.id] > 0)) continue;
    const t = (totals[o.product_id] ||= { raw: 0, packed: 0, runs: 0 });
    t.raw += raw[o.id];
    t.packed += packed[o.id];
    t.runs += 1;
  }
  return Object.fromEntries(Object.entries(totals).map(([id, t]) => [id, { yieldPct: (t.packed / t.raw) * 100, runs: t.runs }]));
}

export default function useActualYields() {
  const { data = {} } = useQuery({ queryKey: ["actualYields"], queryFn: loadActualYields });
  return data;
}