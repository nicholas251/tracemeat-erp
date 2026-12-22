import React, { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import DeleteLotFields from "@/components/inventory/DeleteLotFields";

// Admin confirmation for deleting cases from inventory. Leave maxCases out to delete everything (a whole pallet).
export default function DeleteCasesDialog({ title, description, maxCases, onClose, onConfirm }) {
  const [cases, setCases] = useState(maxCases ?? 0);
  const [initials, setInitials] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const count = Math.min(maxCases ?? 0, Math.max(0, Math.floor(Number(cases) || 0)));
  const valid = initials.trim() && (maxCases === undefined || count > 0);

  const submit = async () => {
    setBusy(true);
    await onConfirm({ cases: count, initials, reason });
  };

  return (
    <Dialog open onOpenChange={() => !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description} This takes the cases out of finished-goods inventory and is recorded in the audit log.</DialogDescription>
        </DialogHeader>
        {maxCases !== undefined && (
          <div className="space-y-1">
            <Label>Cases to delete (of {maxCases})</Label>
            <Input type="number" className="w-32" value={cases} max={maxCases} onChange={e => setCases(e.target.value)} />
          </div>
        )}
        <DeleteLotFields initials={initials} setInitials={setInitials} reason={reason} setReason={setReason} />
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="destructive" disabled={busy || !valid} onClick={submit}>{busy ? "Deleting..." : "Delete"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}