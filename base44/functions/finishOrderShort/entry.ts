import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';

// Supervisor action: finish a production order even though some batches were never made
// (e.g. ingredients never arrived). Batches not made are closed, materials still held for
// them go back to inventory, and whatever was made carries on to finished goods as usual.
// Call with { preview: true } to see what would happen without changing anything.

// Steps that still pull raw materials. While product sits at one of these, holds are kept.
const USES_MATERIALS = ['blending', 'chopping', 'mixer', 'linking', 'tumbling', 'tumble', 'racking_product', 'sous_vide_pack', 'flatten', 'fryer_rack'];
const r2 = (n) => parseFloat((Number(n) || 0).toFixed(2));
const isPlaceholder = (s) => s.status === 'locked' && !(Number(s.input_qty_lbs) > 0) && !s.input_lot_number && !s.batch_tag;
const madeLbs = (s) => (s.sub_batches || []).filter((b) => b.status === 'completed').reduce((t, b) => t + (Number(b.qty_lbs) || 0), 0);

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const { order_id, preview, reason, initials } = await req.json().catch(() => ({}));
    if (!order_id) return Response.json({ error: 'order_id is required' }, { status: 400 });

    const sr = base44.asServiceRole.entities;
    const profiles = await sr.WorkProfile.filter({ status: 'active' });
    const isSupervisor = user.role === 'admin' || profiles.some((p) =>
      ['Admin', 'Supervisor'].includes((p.name || '').trim()) && (p.assigned_user_ids || []).includes(user.id));
    if (!isSupervisor) return Response.json({ error: 'Only supervisors can finish a job short.' }, { status: 403 });

    const order = await sr.ProductionOrder.get(order_id).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
    if (!order) return Response.json({ error: 'Order not found' }, { status: 404 });
    if (['completed', 'cancelled'].includes(order.status)) {
      return Response.json({ error: 'This order is already closed.' }, { status: 400 });
    }

    const [stages, holds] = await Promise.all([
      sr.ProductionStage.filter({ order_id }, 'step_number', 1000),
      sr.StockHold.filter({ order_id }, 'created_date', 500),
    ]);
    const placeholders = stages.filter(isPlaceholder);
    const real = stages.filter((s) => !isPlaceholder(s));
    const firstStep = Math.min(...real.map((s) => Number(s.step_number) || 0));
    const openFirst = real.filter((s) => (Number(s.step_number) || 0) === firstStep && s.status !== 'completed');

    // A blending card holds all its batches: keep the ones made, close the rest.
    const partBlend = openFirst.filter((s) => s.capability_key === 'blending' && madeLbs(s) > 0);
    // Batch cards nobody started: nothing was used, so they are simply removed.
    const notStarted = openFirst.filter((s) => !partBlend.includes(s) && !(s.consumed_lots || []).length
      && (s.status === 'available' || s.capability_key === 'blending'));
    const closing = new Set([...partBlend, ...notStarted].map((s) => s.id));
    const stillOpen = real.filter((s) => s.status !== 'completed' && !closing.has(s.id));

    const notMadeLbs = r2(notStarted.reduce((t, s) => t + (Number(s.input_qty_lbs) || 0), 0)
      + partBlend.reduce((t, s) => t + Math.max(0, (Number(s.input_qty_lbs) || 0) - madeLbs(s)), 0));
    const releaseNow = !stillOpen.some((s) => USES_MATERIALS.includes(s.capability_key));
    const closesOrder = stillOpen.length === 0;

    const summary = {
      order_number: order.order_number,
      product_name: order.product_name,
      nothing_to_close: closing.size === 0,
      not_made_lbs: notMadeLbs,
      release_now: releaseNow,
      closes_order: closesOrder,
      held: holds.map((h) => ({ name: h.bucket_name || h.material_type || '', lot_number: h.lot_number || '', lbs: r2(h.lbs) })),
      still_open: stillOpen.map((s) => ({ name: s.capability_name || s.capability_key, status: s.status, lbs: r2(s.input_qty_lbs) })),
    };
    if (preview) return Response.json(summary);

    if (closing.size === 0) {
      return Response.json({ error: 'There are no unmade batches on this order. Finish the open cards to complete it.' }, { status: 400 });
    }
    if (!(reason || '').trim() || !(initials || '').trim()) {
      return Response.json({ error: 'A reason and your initials are required.' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const who = user.full_name || user.email;
    const note = `Finished short by ${who} on ${now.slice(0, 10)}: ${reason.trim()}`;

    for (const s of partBlend) {
      await sr.ProductionStage.update(s.id, {
        status: 'completed',
        completed_at: now,
        output_qty_lbs: r2(madeLbs(s)),
        notes: [s.notes, note].filter(Boolean).join(' · '),
      });
    }
    const removeIds = [...notStarted, ...placeholders].map((s) => s.id);
    if (removeIds.length) await sr.ProductionStage.deleteMany({ id: { $in: removeIds } });

    // Materials still set aside for the batches that will not be made go back to inventory.
    if (releaseNow && holds.length) await sr.StockHold.deleteMany({ order_id });

    await sr.ProductionOrder.update(order_id, {
      notes: [order.notes, note].filter(Boolean).join('\n'),
      ...(closesOrder ? { status: 'completed', archived: true } : {}),
    });
    if (closesOrder) {
      // Carry-over that was planned into this run is free for the next order again.
      await sr.UnfinishedCase.updateMany(
        { planned_order_id: order_id, status: 'open' },
        { $set: { planned_order_id: '', planned_order_number: '' } },
      );
    }

    await sr.AuditLog.create({
      action: 'corrected',
      area: 'Production',
      product_name: order.product_name || '',
      lot_number: order.order_number || '',
      quantity_lbs: notMadeLbs,
      details: `Order finished short: ${notMadeLbs} lbs of planned batches not made. `
        + (releaseNow
          ? `${r2(holds.reduce((t, h) => t + (Number(h.lbs) || 0), 0))} lbs of held materials returned to inventory.`
          : 'Held materials stay reserved until the open cards are finished.'),
      reason: reason.trim(),
      initials: initials.trim().toUpperCase(),
      user_name: user.full_name || '',
      user_email: user.email || '',
    });

    return Response.json({ ...summary, done: true });
  } catch (error) {
    if (error.status === 429) {
      const { headers } = error.originalError?.response ?? error.response ?? error;
      return Response.json({ error: error.message }, { status: 429, headers: { 'Retry-After': headers?.get?.('retry-after') ?? '60' } });
    }
    return Response.json({ error: error.message }, { status: 500 });
  }
}