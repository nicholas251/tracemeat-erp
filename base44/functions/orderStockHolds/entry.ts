import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { reserveForOrder, consumeHolds } from "../../shared/stockHolds.ts";

/**
 * Stock held for a production order.
 *   { action: "reserve", order_id, needs: [{ material_type, bucket_id, bucket_name, spice_mix_id, lbs }] }
 *       sets aside what a new order needs (oldest lots first).
 *   { action: "use", order_id, used: [{ raw_inventory_id, bucket_id, lbs }] }
 *       the order used stock, so its hold shrinks by that much.
 */
export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const { action, order_id, needs, used } = await req.json().catch(() => ({}));
    if (!order_id) return Response.json({ error: 'order_id is required' }, { status: 400 });

    if (action === 'use') {
      await consumeHolds(base44, order_id, Array.isArray(used) ? used : []);
      return Response.json({ success: true });
    }
    if (action === 'reserve') {
      const order = await base44.asServiceRole.entities.ProductionOrder.get(order_id)
        .catch((e) => (e.status === 404 ? null : Promise.reject(e)));
      if (!order) return Response.json({ error: 'Order not found' }, { status: 404 });
      const short = await reserveForOrder(base44, order, Array.isArray(needs) ? needs : []);
      return Response.json({ success: true, short });
    }
    return Response.json({ error: 'Unknown action' }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}