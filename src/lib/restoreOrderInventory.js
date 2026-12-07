import { base44 } from "@/api/base44Client";

const round = (n) => Math.round(n * 100) / 100;

// Returns every raw-inventory lot an order's stages consumed back to inventory,
// then removes the order's stage cards.
// Each stage is given back on its own and its used-lot list is cleared straight after,
// so a delete that stops partway (or is run again) can never give the same stock back twice.
export async function restoreOrderInventory(orderId) {
  const page = await base44.entities.ProductionStage.filter({ order_id: orderId }, { limit: 500 });
  const stages = page.items;
  for (const s of stages) {
    const used = s.consumed_lots || [];
    if (!used.length) continue;
    const add = {};
    const mixAdd = {};
    for (const c of used) {
      if (c.raw_inventory_id && c.lbs) add[c.raw_inventory_id] = (add[c.raw_inventory_id] || 0) + c.lbs;
      if (c.spice_mix_id && c.lbs) mixAdd[c.spice_mix_id] = (mixAdd[c.spice_mix_id] || 0) + c.lbs;
    }
    for (const [id, lbs] of Object.entries(add)) {
      // A lot that has since been removed from raw inventory has nothing to restore to.
      const [lot] = await base44.entities.RawInventory.filter({ id });
      if (!lot) continue;
      const received = Number(lot.quantity) || 0;
      // A lot can never hold more than was received.
      const available = round(received > 0 ? Math.min(received, (lot.available_qty || 0) + lbs) : (lot.available_qty || 0) + lbs);
      await base44.entities.RawInventory.update(id, { available_qty: available, status: available < received ? "in_use" : "available" });
    }
    for (const [id, lbs] of Object.entries(mixAdd)) {
      const [mix] = await base44.entities.SpiceMix.filter({ id });
      if (!mix) continue;
      await base44.entities.SpiceMix.update(id, { available_qty_lbs: round((mix.available_qty_lbs || 0) + lbs) });
    }
    await base44.entities.ProductionStage.update(s.id, { consumed_lots: [] });
  }
  if (stages.length) await base44.entities.ProductionStage.deleteMany({ order_id: orderId });
  // Racks belong to the order too — left behind, they would stay on offer at the smokehouse.
  await base44.entities.RackUnit.deleteMany({ order_id: orderId });
}