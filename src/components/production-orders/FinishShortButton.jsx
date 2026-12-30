import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Flag } from "lucide-react";
import FinishShortSummary from "./FinishShortSummary";

// Supervisor action: finish an order even though some batches were never made.
export default function FinishShortButton({ order }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [initials, setInitials] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const { data: summary, isLoading } = useQuery({
    queryKey: ["finishShortPreview", order.id],
    queryFn: () => base44.functions.invoke("finishOrderShort", { order_id: order.id, preview: true }).then(r => r.data),
    enabled: open,
    gcTime: 0,
  });

  if (order.archived || ["completed", "cancelled"].includes(order.status)) return null;

  const handleConfirm = async () => {
    setSaving(true);
    setError("");
    try {
      await base44.functions.invoke("finishOrderShort", { order_id: order.id, reason, initials });
      queryClient.invalidateQueries({ queryKey: ["productionOrders"] });
      queryClient.invalidateQueries({ queryKey: ["orderStages", order.id] });
      queryClient.invalidateQueries({ queryKey: ["productionStages"] });
      setOpen(false);
      setReason("");
      setInitials("");
    } catch (e) {
      setError(e.response?.data?.error || e.message);
    }
    setSaving(false);
  };

  const canConfirm = summary && !summary.nothing_to_close && reason.trim() && initials.trim() && !saving;

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} className="gap-1 h-8">
        <Flag className="w-3.5 h-3.5" /> Finish short
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Finish order #{order.order_number} short</DialogTitle>
          </DialogHeader>
          {isLoading || !summary ? (
            <p className="text-sm text-muted-foreground">Checking this order...</p>
          ) : (
            <div className="space-y-4">
              <FinishShortSummary summary={summary} />
              {!summary.nothing_to_close && (
                <>
                  <div className="space-y-1.5">
                    <Label>Reason</Label>
                    <Textarea value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Ingredients never arrived" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Your initials</Label>
                    <Input value={initials} onChange={e => setInitials(e.target.value)} maxLength={4} className="w-24 uppercase" />
                  </div>
                </>
              )}
              {error && <p className="text-sm text-destructive">{error}</p>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={handleConfirm} disabled={!canConfirm}>{saving ? "Finishing..." : "Finish short"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}