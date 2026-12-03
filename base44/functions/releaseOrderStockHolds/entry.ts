import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';

// Called by a workflow when a production order is completed, cancelled or deleted:
// frees whatever stock was still being held for it.
export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (user.role !== 'admin') return Response.json({ error: 'Forbidden' }, { status: 403 });

    const { order_id } = await req.json().catch(() => ({}));
    if (!order_id) return Response.json({ error: 'order_id is required' }, { status: 400 });

    const order = await base44.asServiceRole.entities.ProductionOrder.get(order_id)
      .catch((e) => (e.status === 404 ? null : Promise.reject(e)));
    if (order && !['completed', 'cancelled'].includes(order.status)) {
      return Response.json({ released: 0, reason: 'order still open' });
    }
    const res = await base44.asServiceRole.entities.StockHold.deleteMany({ order_id });
    return Response.json({ released: res?.deleted ?? 0 });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}