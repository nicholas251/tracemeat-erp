import React, { useState } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { generateBillOfLading } from "@/lib/billOfLading";
import ShipFromPicker from "./ShipFromPicker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { localDateStr } from "@/lib/localDate";

export default function BolPromptDialog({ orderId, reprint, onClose }) {
  const [busy, setBusy] = useState(false);
  const [shipFrom, setShipFrom] = useState(null);
  const [shipDate, setShipDate] = useState(localDateStr());
  const create = async () => {
    setBusy(true);
    await generateBillOfLading(orderId, shipFrom, shipDate).finally(() => setBusy(false));
    onClose();
  };
  return (
    <AlertDialog open={!!orderId}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{reprint ? "Bill of lading" : "Order fulfilled"}</AlertDialogTitle>
          <AlertDialogDescription>
            {reprint ? "Choose the ship-from address to print a bill of lading for this order." : "Would you like to create a bill of lading for this shipment?"}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ShipFromPicker value={shipFrom} onChange={setShipFrom} />
        <div className="space-y-1.5">
          <Label>Ship date</Label>
          <Input type="date" value={shipDate} onChange={(e) => setShipDate(e.target.value)} />
        </div>
        <AlertDialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>{reprint ? "Cancel" : "No thanks"}</Button>
          <Button onClick={create} disabled={busy || !shipFrom || !shipDate}>
            {busy && <Loader2 className="w-4 h-4 mr-1 animate-spin" />} Create Bill of Lading
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}