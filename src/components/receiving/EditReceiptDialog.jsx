import React, { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { logAudit } from "@/lib/auditLog";

const FIELDS = [
  ["lotNumber", "Lot Number", "date"],
  ["qty", "Actual Received", "number"],
  ["expiry", "Expiry Date", "date"],
  ["pallets", "Pallet Count", "number"],
  ["cases", "Case/Gaylord Count", "number"],
  ["receiver", "Receiver Initials", "text"],
  ["company", "Company/Supplier", "text"],
  ["temp", "Temp on Arrival (°F)", "number"],
  ["notes", "Inspection Notes", "text"],
];

// Admin correction of one saved receipt. Every change is written to the audit log.
export default function EditReceiptDialog({ open, onClose, po, lineIndex, lot, material, info }) {
  const queryClient = useQueryClient();
  const [before, setBefore] = useState({});
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    const start = {
      lotNumber: lot.lot_number || "", qty: String(lot.quantity ?? ""), expiry: lot.expiry_date || "",
      pallets: info.Pallets || "", cases: info.Cases || "", receiver: info.Receiver || "", company: info.Company || "",
      temp: material?.temp_on_arrival_c != null ? String(material.temp_on_arrival_c) : "", notes: material?.inspection_notes || "",
    };
    setBefore(start);
    setForm({ ...start, reason: "", initials: "" });
    setError("");
  }, [open]);

  const changes = FIELDS.filter(([k]) => (form[k] ?? "") !== (before[k] ?? ""))
    .map(([k, label]) => `${label}: ${before[k] || "blank"} → ${form[k] || "blank"}`);
  const used = (Number(lot.quantity) || 0) - (Number(lot.available_qty) || 0);
  const newQty = parseFloat(form.qty);
  const canSave = changes.length > 0 && form.reason?.trim() && form.initials?.trim() && newQty > 0 && /^\d{4}-\d{2}-\d{2}$/.test(form.lotNumber || "");

  const save = async () => {
    if (newQty < used) { setError(`${used.toFixed(2)} of this lot has already been used, so the received amount cannot go below that.`); return; }
    setSaving(true);
    setError("");
    try {
      const delta = newQty - (Number(lot.quantity) || 0);
      await base44.entities.RawInventory.update(lot.id, {
        lot_number: form.lotNumber,
        quantity: newQty,
        available_qty: parseFloat(((Number(lot.available_qty) || 0) + delta).toFixed(2)),
        expiry_date: form.expiry,
        notes: `Receiver: ${form.receiver.toUpperCase()} | Pallets: ${form.pallets || 0} | Cases: ${form.cases || 0} | Company: ${form.company || "N/A"} | Date: ${info.Date || lot.received_date}`,
      });
      if (material) {
        await base44.entities.RawMaterial.update(material.id, {
          lot_number: form.lotNumber,
          expiry_date: form.expiry,
          quantity_lbs: newQty,
          available_qty_lbs: Math.max(0, parseFloat(((Number(material.available_qty_lbs) || 0) + delta).toFixed(2))),
          temp_on_arrival_c: form.temp === "" ? null : parseFloat(form.temp),
          inspection_notes: form.notes,
        });
      }
      if (delta !== 0 && po.line_items?.[lineIndex]) {
        const lineItems = [...po.line_items];
        lineItems[lineIndex] = { ...lineItems[lineIndex], received_qty_lbs: parseFloat(((Number(lineItems[lineIndex].received_qty_lbs) || 0) + delta).toFixed(2)) };
        await base44.entities.PurchaseOrder.update(po.id, { line_items: lineItems });
      }
      await logAudit({
        action: "corrected", area: "Receiving", product_name: lot.description || lot.bucket_name, lot_number: form.lotNumber,
        quantity_lbs: newQty, details: `${po.po_number} receipt edited. ${changes.join("; ")}`, reason: form.reason.trim(), initials: form.initials,
      });
      ["raw_inventory", "raw_materials", "purchase_orders"].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
      onClose();
    } catch (e) {
      setError(e.message || "The change could not be saved.");
    }
    setSaving(false);
  };

  const field = (key, label, type) => (
    <div key={key}>
      <Label className="text-xs">{label}</Label>
      <Input type={type} value={form[key] ?? ""} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Edit Receipt: {lot.description}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {FIELDS.map(([k, label, type]) => field(k, label, type))}
          {field("reason", "Reason for change *", "text")}
          {field("initials", "Your initials *", "text")}
        </div>
        {error && <p className="text-xs text-destructive">{error}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={!canSave || saving}>{saving ? "Saving..." : "Save Changes"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}