// Packing yield: what actually went into inventory (cases + splits + parked carry-over)
// versus what came in from cooling (plus any carry-over pulled in). Packing weights vary
// product to product, so a gain or loss is allowed and simply reported.
// Total weight held back from racks for rework at packing (sous vide).
export const reworkTotal = (rows) => (rows || []).reduce((s, r) => s + (Number(r.rework_lbs) || 0), 0);

// Share of re-cooked rework that is lost in the second cook.
export const RECOOK_LOSS = 0.25;

// Rework by what happens to it. Re-cooked rework stays on the order and is packed here,
// less the re-cook loss; loss leaves the order; split moves to another product's card.
export function reworkBreakdown(rows) {
  const sum = (d) => parseFloat((rows || [])
    .filter(r => (r.disposition || "recook") === d)
    .reduce((s, r) => s + (Number(r.rework_lbs) || 0), 0).toFixed(2));
  const recookLbs = sum("recook");
  const lossLbs = sum("loss");
  const splitLbs = sum("split");
  const recookLossLbs = parseFloat((recookLbs * RECOOK_LOSS).toFixed(2));
  // Weight no longer available to pack on this card.
  const removedLbs = parseFloat((lossLbs + splitLbs + recookLossLbs).toFixed(2));
  return { recookLbs, lossLbs, splitLbs, recookLossLbs, removedLbs };
}

export function computePackYield(stage, form, product) {
  const carryoverLbs = (form.carryover_records || []).reduce((s, r) => s + (r.lbs || 0), 0);
  const reworkLbs = parseFloat(reworkTotal(form.rack_rework).toFixed(2));
  const rework = reworkBreakdown(form.rack_rework);
  // Weight split to another product leaves this job: it is packed and counted on that
  // product's own packing card.
  const splits = Array.isArray(form.finished_product_splits) ? form.finished_product_splits : [];
  const movedLbs = parseFloat((splits.reduce((s, raw) => {
    const sp = typeof raw === "string" ? JSON.parse(raw) : raw;
    return s + (Number(sp?.lbs) || 0);
  }, 0) + rework.splitLbs).toFixed(2));
  const cookedInLbs = (stage?.input_qty_lbs || 0) - movedLbs;
  // Re-cooked rework is still expected in inventory, less its re-cook loss.
  const expectedLbs = parseFloat(Math.max(0, cookedInLbs + carryoverLbs - rework.lossLbs - rework.recookLossLbs).toFixed(2));
  const originalLbs = (Number(form.packages_produced) || 0) * (product?.case_weight_lbs || 0);
  const unfinishedLbs = form.unfinished_allocated ? (Number(form.unfinished_remainder_lbs) || 0) : 0;
  const packedLbs = parseFloat((originalLbs + unfinishedLbs).toFixed(2));
  const diffLbs = parseFloat((packedLbs - expectedLbs).toFixed(2));
  const yieldPct = expectedLbs > 0 ? parseFloat(((packedLbs / expectedLbs) * 100).toFixed(1)) : 0;
  // Cook yield vs set point: back out the raw oven weight from the cooled weight
  // (cooled = raw × set-point yield), then compare what was actually packed from it.
  // Carry-over is excluded — it wasn't cooked in this run.
  const setYield = Number(product?.yield_percent) || 0;
  let cook = null;
  if (setYield > 0 && cookedInLbs > 0) {
    const rawLbs = cookedInLbs / (setYield / 100);
    // Re-cooked rework is already in the packed weight; rework marked as loss is real loss.
    const actualYield = ((packedLbs - carryoverLbs) / rawLbs) * 100;
    cook = {
      rawLbs: parseFloat(rawLbs.toFixed(2)),
      setYield,
      actualYield: parseFloat(actualYield.toFixed(1)),
      setLoss: parseFloat((100 - setYield).toFixed(1)),
      actualLoss: parseFloat((100 - actualYield).toFixed(1)),
      // + = better than set point (less loss), − = worse (more loss)
      deltaPts: parseFloat((actualYield - setYield).toFixed(1)),
    };
  }
  return { expectedLbs, packedLbs, diffLbs, yieldPct, cook, reworkLbs, rework, movedLbs };
}

// Stamps the actual packed weight on the stage and notes any gain/loss.
export function applyPackYield(updates, stage, form, product) {
  const y = computePackYield(stage, form, product);
  updates.output_qty_lbs = y.packedLbs;
  if (y.reworkLbs > 0) {
    const r = y.rework;
    const parts = [
      r.recookLbs > 0 && `${r.recookLbs} lbs re-cooked (${r.recookLossLbs} lbs re-cook loss)`,
      r.lossLbs > 0 && `${r.lossLbs} lbs marked as loss`,
      r.splitLbs > 0 && `${r.splitLbs} lbs split to another product`,
    ].filter(Boolean).join(", ");
    updates.notes = [updates.notes, `Rework: ${parts}`].filter(Boolean).join(" · ");
  }
  if (Math.abs(y.diffLbs) >= 0.01) {
    const note = `Packing yield ${y.diffLbs > 0 ? "gain" : "loss"}: ${y.diffLbs > 0 ? "+" : ""}${y.diffLbs} lbs (${y.yieldPct}%)`;
    updates.notes = [updates.notes, note].filter(Boolean).join(" · ");
  }
  if (y.cook && y.packedLbs > 0) {
    const c = y.cook;
    const cookNote = `Cook loss ${c.actualLoss}% vs set point ${c.setLoss}% (${c.deltaPts >= 0 ? "+" : ""}${c.deltaPts} pts yield)`;
    updates.notes = [updates.notes, cookNote].filter(Boolean).join(" · ");
    if (c.actualYield > 100 && (form.over_oven_reason || "").trim()) {
      updates.notes = `${updates.notes} · Packed more than oven weight, reason: ${form.over_oven_reason.trim()}`;
    }
  }
}