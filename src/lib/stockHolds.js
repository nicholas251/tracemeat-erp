import { createContext, useContext } from "react";
import { base44 } from "@/api/base44Client";

// The production order whose card is open. Lot pickers read it so stock held for
// OTHER orders is left out of what this card can use.
export const StageOrderContext = createContext(null);
export const useStageOrderId = () => useContext(StageOrderContext);

const keyOf = (h) => (h.spice_mix_id ? `mix:${h.spice_mix_id}` : h.raw_inventory_id);
const round = (n) => parseFloat(n.toFixed(2));

// Pounds held by every order except orderId, keyed by lot id (or "mix:<spice mix id>").
export async function fetchOtherHolds(orderId, query) {
  const holds = await base44.entities.StockHold.filter(query, "created_date", 2000);
  const held = {};
  for (const h of holds) {
    if (h.order_id !== orderId) held[keyOf(h)] = (held[keyOf(h)] || 0) + (Number(h.lbs) || 0);
  }
  return held;
}

// Raw lots with free_qty = what this order may use (on hand minus other orders' holds).
// query is { id } or { bucket_id }.
export async function lotsForOrder(orderId, query) {
  const [lots, held] = await Promise.all([
    base44.entities.RawInventory.filter(query),
    fetchOtherHolds(orderId, query.id ? { raw_inventory_id: query.id } : query),
  ]);
  return lots.map((l) => ({ ...l, free_qty: round(Math.max(0, (Number(l.available_qty) || 0) - (held[l.id] || 0))) }));
}

// Same lots, for pickers: available_qty is already cut down to what this order may use.
export async function freeLotsForOrder(orderId, query) {
  const lots = await lotsForOrder(orderId, query);
  return lots.map((l) => ({ ...l, available_qty: l.free_qty }));
}

// Spice mixes with available_qty_lbs cut down to what this order may use.
export async function freeMixesForOrder(orderId, query) {
  const [mixes, holds] = await Promise.all([
    base44.entities.SpiceMix.filter(query),
    base44.entities.StockHold.filter({ material_type: "spice" }, "created_date", 2000),
  ]);
  return mixes.map((m) => {
    const others = holds.filter((h) => h.spice_mix_id === m.id && h.order_id !== orderId);
    const held = others.reduce((s, h) => s + (Number(h.lbs) || 0), 0);
    const onHand = round(Number(m.available_qty_lbs ?? m.quantity_lbs) || 0);
    const free = round(Math.max(0, onHand - held));
    const orders = [...new Set(others.map((h) => h.order_number).filter(Boolean))].join(", ");
    return {
      ...m,
      available_qty_lbs: free,
      // Explains a low number: the stock is there, but set aside for other orders.
      held_note: held > 0.01 ? `${onHand} lbs on hand, ${free <= 0 ? "all" : `${round(held)} lbs`} held for ${orders || "other orders"}` : "",
    };
  });
}