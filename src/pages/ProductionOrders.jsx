import React, { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Plus, Eye, Pencil, Trash2, ArchiveRestore } from "lucide-react";
import PageHeader from "@/components/shared/PageHeader";
import StatusBadge from "@/components/shared/StatusBadge";
import ProductionOrderFormDialog from "@/components/production-orders/ProductionOrderFormDialog";
import OrderStagesPanel from "@/components/production/OrderStagesPanel";
import OrderYieldLine from "@/components/production-orders/OrderYieldLine";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { isUserAdminOrSupervisor } from "@/lib/accessControl";
import { useEntitySync } from "@/hooks/useEntitySync";
import { restoreOrderInventory } from "@/lib/restoreOrderInventory";
import FinishShortButton from "@/components/production-orders/FinishShortButton";
import { orderMaterialNeeds } from "@/lib/orderMaterialNeeds";
import { flattenBatchSizes } from "@/lib/flattenStage";

export default function ProductionOrders() {
  const [showForm, setShowForm] = useState(false);
  const [editingOrder, setEditingOrder] = useState(null);
  const [viewingOrder, setViewingOrder] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [deletingOrderId, setDeletingOrderId] = useState(null);
  const [tab, setTab] = useState("active");
  const queryClient = useQueryClient();

  useEffect(() => {
    base44.auth.me().then(setCurrentUser).catch(() => setCurrentUser(null));
  }, []);

  const { data: allProfiles = [] } = useQuery({
    queryKey: ["allWorkProfiles"],
    queryFn: () => base44.entities.WorkProfile.filter({ status: "active" }),
    enabled: !!currentUser,
  });

  // Live oversight: order + stage changes anywhere refresh this list without a manual reload.
  useEntitySync(["ProductionOrder", "ProductionStage"]);

  // Compute allowed capability keys and admin status based on work profiles
  const userProfiles = allProfiles.filter(p => (p.assigned_user_ids || []).includes(currentUser?.id));
  const allowedCapabilityKeys = userProfiles.flatMap(p => p.capability_keys || []);
  const isAdminOrSupervisor = isUserAdminOrSupervisor(userProfiles);
  // null means no restriction (admin sees all); array restricts to specific capabilities
  const capabilityKeyFilter = isAdminOrSupervisor ? null : (allowedCapabilityKeys.length > 0 ? allowedCapabilityKeys : []);

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ["productionOrders"],
    queryFn: () => base44.entities.ProductionOrder.list("-created_date"),
  });

  const { data: products = [] } = useQuery({
    queryKey: ["products"],
    queryFn: () => base44.entities.Product.list(),
  });

  const { data: flows = [] } = useQuery({
    queryKey: ["productFlows"],
    queryFn: () => base44.entities.ProductFlow.filter({ status: "active" }),
  });

  const { data: suppliers = [] } = useQuery({
    queryKey: ["suppliers"],
    queryFn: () => base44.entities.Supplier.list(),
  });

  const createMutation = useMutation({
    mutationFn: async (data) => {
      const { carryover_decisions = [], ...orderFields } = data;
      const orderData = {
        ...orderFields,
        flow_id: data.flow_id || "",
        flow_name: data.flow_name || "",
      };
      const order = await base44.entities.ProductionOrder.create(orderData);
      // Record what the creator decided for each open carry-over: claimed for this run
      // (packing pre-selects it) or pushed off (hidden at this order's packing).
      for (const c of carryover_decisions) {
        await base44.entities.UnfinishedCase.update(c.id, c.decision === "use"
          ? { planned_order_id: order.id, planned_order_number: order.order_number }
          : { deferred_order_ids: [...c.deferred_order_ids, order.id] });
      }
      // Create locked stages from flow
      if (data.flow_id) {
        const flow = flows.find(f => f.id === data.flow_id);
        if (flow?.steps) {
            const sorted = [...flow.steps].sort((a, b) => a.step_number - b.step_number);
            // Calculate total raw input needed — supports both blending-based and tumble-based flows
            const product = products.find(p => p.id === data.product_id);
            let totalRawInputLbs = data.quantity_to_produce; // fallback
            const firstStepKey = sorted[0]?.capability_key;
            const yieldPct = product?.yield_percent;
            // Raw input = finished ÷ yield
            const rawNeeded = yieldPct ? parseFloat((data.quantity_to_produce / (yieldPct / 100)).toFixed(2)) : data.quantity_to_produce;

            if (firstStepKey === "blending" && product?.blend_batch_lbs && yieldPct) {
              totalRawInputLbs = rawNeeded;
            } else if (firstStepKey === "tumble" || firstStepKey === "tumbling" || firstStepKey === "mixer" || firstStepKey === "flatten" || firstStepKey === "racking_product") {
              totalRawInputLbs = rawNeeded;
            }

            // Detect flow type
            const isSousVideFlow = sorted.some(s => s.capability_key === "sous_vide_pack");
            const hasTumblingStep = sorted.some(s => s.capability_key === "tumbling" || s.capability_key === "tumble");

            // Create stages — tumbling steps get split into individual 800 lb batch stages.
            // For tumbling flows: only create the tumbling stages upfront; cooking/chilling/packaging
            // are created dynamically by the wizard as each tumble batch completes (same pattern as sous vide).
            for (let i = 0; i < sorted.length; i++) {
              const step = sorted[i];
              const isTumblingStep = step.capability_key === "tumbling" || step.capability_key === "tumble";
              const isSousVidePackStep = step.capability_key === "sous_vide_pack";

              // For sous vide flows: only create the sous_vide_pack stage upfront.
              if (isSousVideFlow && !isSousVidePackStep) {
                continue;
              }

              // For tumbling flows: only create the tumbling stages upfront.
              // Downstream stages (cooking, chilling, packaging) are created by the wizard per cook batch.
              if (hasTumblingStep && !isTumblingStep) {
                continue;
              }

              // Fryer flows: only the 600 lb flatten batches are created upfront. Each one
              // opens its own Fryer Rack card when completed; cooking onward follows the racks.
              if (firstStepKey === "flatten") {
                if (step.capability_key !== "flatten") continue;
                const flattenSizes = flattenBatchSizes(totalRawInputLbs);
                for (let t = 0; t < flattenSizes.length; t++) {
                  await base44.entities.ProductionStage.create({
                    order_id: order.id,
                    order_number: order.order_number,
                    product_name: data.product_name,
                    step_number: step.step_number,
                    capability_id: step.capability_id,
                    capability_key: step.capability_key,
                    capability_name: step.capability_name,
                    work_profile_id: step.work_profile_id || "",
                    work_profile_name: step.work_profile_name || "",
                    status: "available",
                    input_qty_lbs: flattenSizes[t],
                    batch_tag: `flatten-batch-${t + 1}`,
                    sub_batches: [],
                    notes: flattenSizes.length > 1 ? `Flatten Batch ${t + 1} of ${flattenSizes.length}` : "",
                  });
                }
                continue;
              }

              if (isTumblingStep) {
                // Same batch size the tumble wizard and order form use.
                // Racks and cook batches are assembled later at the racking stage.
                const tumblingBatchSize = Number(product?.tumble_batch_lbs) || Number(product?.blend_batch_lbs) || totalRawInputLbs;
                const numTumbleBatches = Math.ceil(totalRawInputLbs / tumblingBatchSize);
                // Build batch sizes with full batches first and the smaller (partial) batch at the end
                const numFullBatches = Math.floor(totalRawInputLbs / tumblingBatchSize);
                const remainder = parseFloat((totalRawInputLbs - numFullBatches * tumblingBatchSize).toFixed(2));
                const batchSizes = Array(numFullBatches).fill(tumblingBatchSize);
                if (remainder > 0) batchSizes.push(remainder);
                for (let t = 0; t < batchSizes.length; t++) {
                  const batchLbs = batchSizes[t];
                  await base44.entities.ProductionStage.create({
                    order_id: order.id,
                    order_number: order.order_number,
                    product_name: data.product_name,
                    step_number: step.step_number,
                    capability_id: step.capability_id,
                    capability_key: step.capability_key,
                    capability_name: step.capability_name,
                    work_profile_id: step.work_profile_id || "",
                    work_profile_name: step.work_profile_name || "",
                    status: "available",
                    input_qty_lbs: parseFloat(batchLbs.toFixed(2)),
                    spice_mix_id: product?.chop_spice_mix_id || "",
                    spice_mix_name: product?.chop_spice_mix_name || "",
                    spice_mix_qty_lbs: product?.chop_spice_qty_lbs || 0,
                    sub_batches: [],
                    notes: numTumbleBatches > 1 ? `Tumble Batch ${t + 1} of ${numTumbleBatches}` : "",
                  });
                }
              } else {
                // Non-tumbling, non-sous-vide flows (e.g. blending): first step available, rest locked
                const isFirstStep = i === 0;
                await base44.entities.ProductionStage.create({
                  order_id: order.id,
                  order_number: order.order_number,
                  product_name: data.product_name,
                  step_number: step.step_number,
                  capability_id: step.capability_id,
                  capability_key: step.capability_key,
                  capability_name: step.capability_name,
                  work_profile_id: step.work_profile_id || "",
                  work_profile_name: step.work_profile_name || "",
                  status: isFirstStep ? "available" : "locked",
                  input_qty_lbs: isFirstStep ? totalRawInputLbs : 0,
                  sub_batches: [],
                });
              }
            }
            // Set this order's raw materials aside so no other order can use them.
            const needs = orderMaterialNeeds(product, firstStepKey, totalRawInputLbs);
            if (needs.length) {
              await base44.functions.invoke("orderStockHolds", { action: "reserve", order_id: order.id, needs });
            }
          }
      }
      return order;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["productionOrders"] });
      queryClient.invalidateQueries({ queryKey: ["productionStages"] });
      setShowForm(false);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }) => base44.entities.ProductionOrder.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["productionOrders"] });
      setShowForm(false);
      setEditingOrder(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id) => {
      await restoreOrderInventory(id);
      // Free any carry-over that was claimed for this order so the next order is asked again.
      await base44.entities.UnfinishedCase.updateMany(
        { planned_order_id: id, status: "open" },
        { $set: { planned_order_id: "", planned_order_number: "" } }
      );
      await base44.entities.ProductionOrder.delete(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["productionOrders"] });
      setDeletingOrderId(null);
    },
  });

  const archiveMutation = useMutation({
    mutationFn: ({ id, archived }) => base44.entities.ProductionOrder.update(id, { archived }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["productionOrders"] });
    },
  });

  const activeOrders = orders.filter(o => !o.archived);
  const archivedOrders = orders.filter(o => o.archived);
  const visibleOrders = tab === "archived" ? archivedOrders : activeOrders;

  // Oven and packing weights for archived orders, to show each one's actual yield.
  const archivedIds = archivedOrders.map(o => o.id);
  const { data: yieldStages = [] } = useQuery({
    queryKey: ["archivedYieldStages", archivedIds.length],
    queryFn: () => base44.entities.ProductionStage.filter(
      { order_id: { $in: archivedIds }, status: "completed", capability_key: { $regex: "cook|ovencooling|pack" } }, "created_date", 2000
    ),
    enabled: tab === "archived" && archivedIds.length > 0,
  });
  const { data: carryIns = [] } = useQuery({
    queryKey: ["archivedYieldCarryIns", archivedIds.length],
    queryFn: () => base44.entities.UnfinishedCase.filter({ consumed_order_id: { $in: archivedIds } }),
    enabled: tab === "archived" && archivedIds.length > 0,
  });
  const carryInLbs = (orderId) => carryIns
    .filter(c => c.consumed_order_id === orderId && c.source_order_id !== orderId)
    .reduce((s, c) => s + (c.lbs || 0), 0);

  const handleSave = (data) => {
    if (editingOrder) {
      // When updating, ensure flow info is preserved
      updateMutation.mutate({ id: editingOrder.id, data: { ...data, flow_id: data.flow_id, flow_name: data.flow_name } });
    } else {
      createMutation.mutate(data);
    }
  };

  const STATUS_COLORS = {
    pending: "bg-muted text-muted-foreground",
    in_progress: "bg-chart-1/15 text-chart-1",
    completed: "bg-chart-2/15 text-chart-2",
    paused: "bg-accent/15 text-accent",
    cancelled: "bg-destructive/15 text-destructive",
  };

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Production Orders"
        subtitle="Create and track production orders through each stage of the flow"
        actions={
          isAdminOrSupervisor && (
            <Button onClick={() => { setEditingOrder(null); setShowForm(true); }} className="gap-2">
              <Plus className="w-4 h-4" /> New Order
            </Button>
          )
        }
      />

      <Tabs value={tab} onValueChange={setTab} className="mb-4">
        <TabsList>
          <TabsTrigger value="active">Active ({activeOrders.length})</TabsTrigger>
          <TabsTrigger value="archived">Archived ({archivedOrders.length})</TabsTrigger>
        </TabsList>
      </Tabs>

      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading...</div>
      ) : visibleOrders.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          {tab === "archived" ? "No archived orders." : "No production orders yet."}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleOrders.map(order => (
            <Card key={order.id} className={viewingOrder?.id === order.id ? "border-primary" : ""}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div>
                      <CardTitle className="text-base">{order.product_name}</CardTitle>
                      <p className="text-xs text-muted-foreground">Order #{order.order_number} · {order.quantity_to_produce} lbs · {order.flow_name || "No flow"}</p>
                      {order.archived && (
                        <OrderYieldLine
                          stages={yieldStages.filter(s => s.order_id === order.id)}
                          carryInLbs={carryInLbs(order.id)}
                          setYield={products.find(p => p.id === order.product_id)?.yield_percent}
                        />
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    <Badge variant="outline" className={`capitalize text-xs ${STATUS_COLORS[order.status]}`}>
                      {order.status?.replace("_", " ")}
                    </Badge>
                    {isAdminOrSupervisor && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setViewingOrder(viewingOrder?.id === order.id ? null : order)} className="gap-1 h-8">
                          <Eye className="w-3.5 h-3.5" /> {viewingOrder?.id === order.id ? "Hide" : "Stages"}
                        </Button>
                        {order.archived && (
                          <Button size="sm" variant="outline" onClick={() => archiveMutation.mutate({ id: order.id, archived: false })} className="gap-1 h-8">
                            <ArchiveRestore className="w-3.5 h-3.5" /> Restore
                          </Button>
                        )}
                        <FinishShortButton order={order} />
                        <Button size="sm" variant="outline" onClick={() => { setEditingOrder(order); setShowForm(true); }} className="h-8 w-8 p-0">
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                        <AlertDialog open={deletingOrderId === order.id} onOpenChange={(open) => setDeletingOrderId(open ? order.id : null)}>
                          <AlertDialogTrigger asChild>
                            <Button size="sm" variant="outline" className="h-8 w-8 p-0 text-destructive hover:text-destructive">
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogTitle>Delete Production Order</AlertDialogTitle>
                            <AlertDialogDescription>
                              Are you sure you want to delete order #{order.order_number}? This action cannot be undone.
                            </AlertDialogDescription>
                            <div className="flex gap-2 justify-end">
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={deleteMutation.isPending} onClick={() => deleteMutation.mutate(order.id)}>
                                {deleteMutation.isPending ? "Deleting..." : "Delete"}
                              </AlertDialogAction>
                            </div>
                          </AlertDialogContent>
                        </AlertDialog>
                      </>
                    )}
                  </div>
                </div>
              </CardHeader>

              {viewingOrder?.id === order.id && (
                <CardContent>
                  <OrderStagesPanel orderId={order.id} allowedCapabilityKeys={capabilityKeyFilter} />
                </CardContent>
              )}
            </Card>
          ))}
        </div>
      )}

      {showForm && (
        <ProductionOrderFormDialog
          open={showForm}
          onClose={() => { setShowForm(false); setEditingOrder(null); }}
          onSave={handleSave}
          saving={createMutation.isPending || updateMutation.isPending}
          order={editingOrder}
          products={products}
          flows={flows}
          suppliers={suppliers}
        />
      )}
    </div>
  );
}