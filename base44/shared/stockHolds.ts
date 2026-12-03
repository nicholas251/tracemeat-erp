// Stock set aside for production orders. One StockHold record per order per raw lot
// (or per spice mix). Other orders may only use what is left after these holds.

const keyOf = (r) => (r.spice_mix_id ? `mix:${r.spice_mix_id}` : r.raw_inventory_id);
const round = (n) => parseFloat(Number(n).toFixed(2));

// Pounds held by every order EXCEPT orderId, keyed by lot id (or "mix:<spice mix id>").
export async function heldByOthers(base44, orderId, query) {
  const rows = await base44.asServiceRole.entities.StockHold.filter(query, 'created_date', 2000);
  const held = {};
  for (const r of rows) {
    if (r.order_id === orderId) continue;
    held[keyOf(r)] = round((held[keyOf(r)] || 0) + (Number(r.lbs) || 0));
  }
  return held;
}

// Sets aside what a new order needs: oldest lots first, skipping stock other orders hold.
// Returns the materials that could not be fully covered.
export async function reserveForOrder(base44, order, needs) {
  const sr = base44.asServiceRole.entities;
  const existing = await sr.StockHold.filter({ order_id: order.id }, 'created_date', 1);
  if (existing.length) return [];

  const rows = [];
  const short = [];
  const mine = {};
  const take = (key, onHand, held, need) => {
    const free = Math.max(0, onHand - (held[key] || 0) - (mine[key] || 0));
    const lbs = round(Math.min(free, need));
    if (lbs > 0) mine[key] = round((mine[key] || 0) + lbs);
    return lbs;
  };

  for (const n of needs) {
    let need = round(n.lbs);
    if (!(need > 0)) continue;
    const base = {
      order_id: order.id,
      order_number: order.order_number || "",
      product_name: order.product_name || "",
      material_type: n.material_type,
      bucket_name: n.bucket_name || "",
    };
    if (n.spice_mix_id) {
      const mix = await sr.SpiceMix.get(n.spice_mix_id).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
      const held = await heldByOthers(base44, order.id, { spice_mix_id: n.spice_mix_id });
      const lbs = mix ? take(`mix:${mix.id}`, Number(mix.available_qty_lbs ?? mix.quantity_lbs) || 0, held, need) : 0;
      if (lbs > 0) rows.push({ ...base, bucket_name: mix.name, spice_mix_id: mix.id, lbs, reserved_lbs: lbs });
      need = round(need - lbs);
    } else if (n.bucket_id) {
      const held = await heldByOthers(base44, order.id, { bucket_id: n.bucket_id });
      const lots = (await sr.RawInventory.filter({ bucket_id: n.bucket_id }, 'received_date', 500))
        .filter((l) => l.status === 'available' || l.status === 'in_use')
        .sort((a, b) => ((a.received_date || a.created_date || "") < (b.received_date || b.created_date || "") ? -1 : 1));
      for (const lot of lots) {
        if (need <= 0.001) break;
        const lbs = take(lot.id, Number(lot.available_qty) || 0, held, need);
        if (lbs <= 0) continue;
        rows.push({ ...base, bucket_id: n.bucket_id, raw_inventory_id: lot.id, lot_number: lot.lot_number || "", lbs, reserved_lbs: lbs });
        need = round(need - lbs);
      }
    }
    if (need > 0.01) short.push({ name: n.bucket_name || "", lbs: need });
  }
  if (rows.length) await sr.StockHold.bulkCreate(rows);
  return short;
}

// The order used stock: shrink its holds by the same amount. The lot actually used
// comes down first; anything taken from elsewhere comes off its newest hold on that material.
// used: [{ raw_inventory_id, bucket_id, lbs }] or [{ spice_mix_id, lbs }]
export async function consumeHolds(base44, orderId, used) {
  if (!orderId || !used?.length) return;
  const H = base44.asServiceRole.entities.StockHold;
  const holds = await H.filter({ order_id: orderId }, 'created_date', 500);
  if (!holds.length) return;
  const left = new Map(holds.map((h) => [h.id, Number(h.lbs) || 0]));

  for (const u of used) {
    let lbs = Number(u.lbs) || 0;
    const key = keyOf(u);
    const sameMaterial = (h) => (u.spice_mix_id ? h.spice_mix_id === u.spice_mix_id : !!u.bucket_id && h.bucket_id === u.bucket_id);
    const queue = [
      ...holds.filter((h) => keyOf(h) === key),
      ...holds.filter((h) => keyOf(h) !== key && sameMaterial(h)).reverse(),
    ];
    for (const h of queue) {
      if (lbs <= 0.001) break;
      const off = Math.min(left.get(h.id), lbs);
      left.set(h.id, round(left.get(h.id) - off));
      lbs = round(lbs - off);
    }
  }

  for (const h of holds) {
    const now = left.get(h.id);
    if (now === (Number(h.lbs) || 0)) continue;
    if (now <= 0.01) await H.delete(h.id);
    else await H.update(h.id, { lbs: now });
  }
}