import React from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import StatusBadge from "@/components/shared/StatusBadge";
import ReceivedLotsView from "@/components/receiving/ReceivedLotsView";

// A received purchase order opened from the archive: each line with its receiving records (admins can edit them).
export default function ArchivedPODialog({ po, onClose }) {
  if (!po) return null;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{po.po_number} <StatusBadge status={po.status} /></DialogTitle>
          <DialogDescription>{po.supplier}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {(po.line_items || []).map((item, idx) => (
            <div key={idx} className="border rounded-xl p-3 space-y-3">
              <div>
                <p className="font-semibold break-words">{item.material_name}</p>
                <p className="text-xs text-muted-foreground">Ordered {item.quantity_lbs} lbs · Received {item.received_qty_lbs || 0} lbs</p>
              </div>
              <ReceivedLotsView po={po} item={item} lineIndex={idx} />
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}