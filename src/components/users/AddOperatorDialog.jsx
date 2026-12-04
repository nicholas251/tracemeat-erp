import React, { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";

export default function AddOperatorDialog({ open, onClose }) {
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    if (open) { setEmail(""); setError(""); setDone(""); }
  }, [open]);

  const loginEmail = email.trim().toLowerCase();
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginEmail);

  const submit = async () => {
    setSaving(true);
    setError("");
    try {
      await base44.users.inviteUser(loginEmail, "user");
      setDone(loginEmail);
    } catch (e) {
      setError(e.message || "Could not send the invite");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Add operator</DialogTitle></DialogHeader>
        {done ? (
          <div className="space-y-2 text-sm">
            <p>Invite sent to <span className="font-mono font-semibold">{done}</span></p>
            <p className="text-muted-foreground">They open the email, set their own password, and sign in with that address. Assign their work profile here once they appear in the list.</p>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <Label>Operator's email address</Label>
              <Input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@company.com" />
              <p className="text-xs text-muted-foreground mt-1">The login setup email goes to this exact address.</p>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          {!done && (
            <Button onClick={submit} disabled={!valid || saving}>
              {saving && <Loader2 className="w-4 h-4 mr-1 animate-spin" />} Send invite
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}