import { base44 } from "@/api/base44Client";
import { logAudit } from "@/lib/auditLog";
import { clearItemsFromPallets, syncItemLocations } from "@/lib/palletSync";

const round = (n) => parseFloat(n.toFixed(2));
const lineKey = (l) => `${l.product_id || l.product_name}|${l.lot_number}|${l.expiry_date || ""}`;

// Take the weight and cases off the product's on-hand totals and its matching lot.
async function reduceBucket(item, lbs, cases) {
  const [bucket] = await base44.entities.FinishedGoodsBucket.filter({ product_id: item.product_id });
  if (!bucket) return;
  let leftLbs = lbs, leftCases = cases;
  const lots = (bucket.lots || []).map(l => {
    if (l.lot_number !== item.lot_number || leftLbs <= 0) return l;
    const take = Math.min(l.quantity_lbs || 0, leftLbs);
    const takeCases = Math.min(l.cases || 0, leftCases);
    leftLbs -= take;
    leftCases -= takeCases;
    return { ...l, quantity_lbs: round((l.quantity_lbs || 0) - take), cases: (l.cases || 0) - takeCases };
  }).filter(l => l.lot_number !== item.lot_number || l.quantity_lbs > 0.01);
  await base44.entities.FinishedGoodsBucket.update(bucket.id, {
    lots,
    quantity_lbs: round(Math.max(0, (bucket.quantity_lbs || 0) - lbs)),
    cases_on_hand: Math.max(0, (bucket.cases_on_hand || 0) - cases),
  });
}

// entries: [{ inventory_item_id, product_id, product_name, lot_number, cases, lbs }]
// Removes the cases from finished-goods inventory and logs each removal.
async function removeFromInventory(entries, { initials, reason, where }) {
  const deleted = [], kept = [];
  for (const e of entries) {
    const item = (await base44.entities.InventoryItem.filter({ product_id: e.product_id })).find(i => i.id === e.inventory_item_id);
    if (item) {
      const qty = round((item.quantity_lbs || 0) - e.lbs);
      if (qty <= 0.01) {
        await base44.entities.InventoryItem.delete(item.id);
        deleted.push(item.id);
      } else {
        await base44.entities.InventoryItem.update(item.id, { quantity_lbs: qty });
        kept.push(item.id);
      }
      await reduceBucket(item, e.lbs, e.cases);
    }
    await logAudit({
      action: "deleted",
      area: "Warehouse",
      product_name: e.product_name,
      lot_number: e.lot_number,
      quantity_lbs: e.lbs,
      cases: e.cases,
      initials,
      reason: reason || "",
      details: `${e.cases} cases (${e.lbs} lbs) deleted from inventory, ${where}`,
    });
  }
  await clearItemsFromPallets(deleted);
  await syncItemLocations(kept.filter(id => !deleted.includes(id)));
}

// Delete cases still waiting in the put-away queue. members = the queue rows of one product + lot.
export async function deleteQueueCases({ members, cases, initials, reason }) {
  let left = cases;
  const entries = members.map(m => {
    const take = Math.min(left, m.remainingCases);
    left -= take;
    return {
      inventory_item_id: m.id, product_id: m.product_id, product_name: m.product_name, lot_number: m.lot_number,
      cases: take, lbs: take >= m.remainingCases ? m.remainingLbs : round(take * m.caseWeight),
    };
  }).filter(e => e.cases > 0);
  await removeFromInventory(entries, { initials, reason, where: "put-away queue" });
}

// Delete cases off a pallet. Pass a line (product + lot) with a case count, or no line for the whole pallet.
export async function deletePalletCases({ pallet, line, cases, initials, reason }) {
  let left = line ? cases : Infinity;
  const entries = [], kept = [];
  for (const l of pallet.lots || []) {
    const take = !line || lineKey(l) === lineKey(line) ? Math.min(left, l.cases || 0) : 0;
    if (line && take <= 0) { kept.push(l); continue; }
    left -= take;
    const all = take >= (l.cases || 0);
    const lbs = all ? (l.lbs || 0) : round(take * ((l.lbs || 0) / l.cases));
    entries.push({ ...l, cases: take, lbs });
    if (!all) kept.push({ ...l, cases: l.cases - take, lbs: round((l.lbs || 0) - lbs) });
  }
  await base44.entities.Pallet.update(pallet.id, kept.length
    ? { lots: kept }
    : { lots: kept, status: "removed", removed_at: new Date().toISOString(), notes: `Deleted by admin (${initials.trim().toUpperCase()})` });
  await removeFromInventory(entries, { initials, reason, where: `pallet ${pallet.pallet_number || ""} at ${pallet.location}` });
}