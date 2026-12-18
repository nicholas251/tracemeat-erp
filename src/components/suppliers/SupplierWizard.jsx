import React, { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const EMPTY = { name: "", establishment_number: "", contact_person: "", email: "", phone: "", address: "", city: "", state: "", country: "", notes: "" };

const STEPS = [
  { title: "Company", fields: [["name", "Supplier name *", "e.g. Acme Meats"], ["establishment_number", "USDA establishment number", "e.g. M-1234"]] },
  { title: "Contact", fields: [["contact_person", "Contact person", "Who you order from"], ["email", "Order email *", "orders@supplier.com"], ["phone", "Phone", "(555) 555-5555"]] },
  { title: "Address", fields: [["address", "Street address", ""], ["city", "City", ""], ["state", "State", ""], ["country", "Country", ""], ["notes", "Notes", "Anything worth remembering"]] },
];

// Step-by-step setup for a new supplier. onCreated receives the saved supplier.
export default function SupplierWizard({ open, onClose, onCreated, existingNames = [] }) {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (open) { setStep(0); setForm(EMPTY); setError(""); } }, [open]);

  const name = form.name.trim();
  const email = form.email.trim();
  const duplicate = existingNames.some((n) => (n || "").trim().toLowerCase() === name.toLowerCase());
  const stepOk = step === 0 ? !!name && !duplicate : step === 1 ? /^\S+@\S+\.\S+$/.test(email) : true;
  const last = step === STEPS.length - 1;

  const finish = async () => {
    setSaving(true);
    setError("");
    try {
      const supplier = await base44.entities.Supplier.create({ ...form, name, email, status: "active" });
      onCreated(supplier);
    } catch (e) {
      setError(e.message || "The supplier could not be saved.");
    }
    setSaving(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New Supplier</DialogTitle>
          <p className="text-xs text-muted-foreground">Step {step + 1} of {STEPS.length}: {STEPS[step].title}</p>
        </DialogHeader>
        <div className="flex gap-1">
          {STEPS.map((s, i) => <div key={s.title} className={`h-1 flex-1 rounded-full ${i <= step ? "bg-primary" : "bg-muted"}`} />)}
        </div>
        <div className="space-y-3 py-1">
          {STEPS[step].fields.map(([key, label, placeholder]) => (
            <div key={key} className="space-y-1.5">
              <Label>{label}</Label>
              <Input value={form[key]} placeholder={placeholder} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
            </div>
          ))}
          {step === 0 && duplicate && <p className="text-xs text-destructive">A supplier with this name already exists.</p>}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={step === 0 ? onClose : () => setStep(step - 1)} disabled={saving}>
            {step === 0 ? "Cancel" : "Back"}
          </Button>
          <Button onClick={last ? finish : () => setStep(step + 1)} disabled={!stepOk || saving}>
            {last ? (saving ? "Saving..." : "Add Supplier") : "Next"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}