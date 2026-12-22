import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { syncItemLocations } from "@/lib/palletSync";
import SpotSelect from "./SpotSelect";
import { mergeLots } from "@/lib/palletLabel";
import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import DeleteCasesDialog from "./DeleteCasesDialog";
import { deletePalletCases } from "@/lib/warehouseDelete";

// Pallet contents, with move-to-another-spot and remove (shipped/emptied).
export default function PalletDetailDialog({ pallet, spots, onClose, onDone }) {
  const [moveTo, setMoveTo] = useState("");
  const [saving, setSaving] = useState(false);
  const [del, setDel] = useState(null); // { line } for one lot's cases, {} for the whole pallet
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => base44.auth.me() });
  const isAdmin = me?.role === "admin";
  if (!pallet) return null;
  const itemIds = (pallet.lots || []).map(l => l.inventory_item_id);

  const run = async (data) => {
    setSaving(true);
    await base44.entities.Pallet.update(pallet.id, data);
    await syncItemLocations(itemIds);
    setSaving(false);
    setMoveTo("");
    onDone();
  };
  const move = () => {
    const s = spots.find(x => x.key === moveTo);
    run({ building_id: s.building_id, building_name: s.building_name, location: s.code });
  };

  return (
    <Dialog open={!!pallet} onOpenChange={onClose}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md max-h-[90vh] overflow-y-auto overflow-x-hidden [&>*]:min-w-0">
        <DialogHeader><DialogTitle>{pallet.building_name} · {pallet.location} — {pallet.pallet_number}</DialogTitle></DialogHeader>
        <div className="space-y-2">
          {mergeLots(pallet.lots).map((l, i) => (
            <div key={i} className="bg-muted/50 rounded px-3 py-2 text-sm">
              <div className="flex justify-between items-center gap-2">
                <span className="font-medium">{l.product_name}</span>
                <span className="flex items-center gap-1 shrink-0">
                  <span className="font-semibold">{l.cases} cs</span>
                  {isAdmin && (
                    <Button size="icon" variant="ghost" className="w-7 h-7 text-destructive" onClick={() => setDel({ line: l })}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </span>
              </div>
              <p className="text-xs text-muted-foreground font-mono">{l.lot_number} · Exp {l.expiry_date || "—"}</p>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <div className="flex-1"><SpotSelect spots={spots} value={moveTo} onChange={setMoveTo} placeholder="Move to…" /></div>
          <Button disabled={!moveTo || saving} onClick={move}>Move</Button>
        </div>
        <Button variant="outline" disabled={saving}
          onClick={() => confirm(`Send pallet ${pallet.pallet_number} back to Put-Away? Its cases return to the unplaced pool.`) &&
            run({ status: "removed", removed_at: new Date().toISOString(), notes: "Returned to put-away" })}>
          Return to Put-Away
        </Button>
        <Button variant="destructive" disabled={saving}
          onClick={() => confirm(`Remove pallet from ${pallet.location}? Its lots go back to the put-away queue unless shipped.`) &&
            run({ status: "removed", removed_at: new Date().toISOString() })}>
          Remove Pallet (shipped / emptied)
        </Button>
        {isAdmin && (
          <Button variant="outline" className="gap-2 text-destructive border-destructive/40 hover:bg-destructive/10" disabled={saving} onClick={() => setDel({})}>
            <Trash2 className="w-4 h-4" /> Delete Pallet and Its Cases
          </Button>
        )}
        {del && (
          <DeleteCasesDialog
            title={del.line ? `Delete cases of ${del.line.product_name}?` : `Delete pallet ${pallet.pallet_number || ""}?`}
            description={del.line ? `Lot ${del.line.lot_number} on ${pallet.location}.` : `Every case on this pallet at ${pallet.location} is deleted with it.`}
            maxCases={del.line ? del.line.cases : undefined}
            onClose={() => setDel(null)}
            onConfirm={async ({ cases, initials, reason }) => {
              await deletePalletCases({ pallet, line: del.line, cases, initials, reason });
              setDel(null);
              onDone();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}