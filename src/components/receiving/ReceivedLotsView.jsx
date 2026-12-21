import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import EditReceiptDialog from "@/components/receiving/EditReceiptDialog";

// "Receiver: JMD | Pallets: 2 | ..." -> { Receiver: "JMD", Pallets: "2", ... }
const parseNotes = (notes = "") =>
  Object.fromEntries(notes.split(" | ").map((part) => part.split(": ")).filter((p) => p.length === 2));

// Shows what was recorded each time this purchase order line was received.
export default function ReceivedLotsView({ po, item, lineIndex }) {
  const [editing, setEditing] = useState(null);
  const { data: me } = useQuery({ queryKey: ["currentUser"], queryFn: () => base44.auth.me() });
  const { data: lots = [], isLoading } = useQuery({
    queryKey: ["raw_inventory", "po", po.po_number],
    queryFn: () => base44.entities.RawInventory.filter({ po_number: po.po_number }),
  });
  const { data: materials = [] } = useQuery({
    queryKey: ["raw_materials", "po", po.id],
    queryFn: () => base44.entities.RawMaterial.filter({ po_id: po.id }),
  });

  const receipts = lots.filter((l) => l.description === item.material_name);
  if (isLoading) return <p className="text-xs text-muted-foreground">Loading receiving records...</p>;
  if (receipts.length === 0) return null;

  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">Receiving records</p>
      {receipts.map((lot) => {
        const info = parseNotes(lot.notes);
        const material = materials.find((m) => m.id === lot.raw_material_id);
        const rows = [
          ["Lot number", lot.lot_number],
          ["Received", `${lot.quantity} ${lot.unit || "lbs"}`],
          ["Received date", lot.received_date],
          ["Expiry date", lot.expiry_date],
          ["Bucket", lot.bucket_name],
          ["Receiver", info.Receiver],
          ["Pallets", info.Pallets],
          ["Cases/Gaylords", info.Cases],
          ["Company", info.Company],
          ["Temp on arrival", material?.temp_on_arrival_c != null ? `${material.temp_on_arrival_c} °F` : ""],
        ];
        return (
          <div key={lot.id} className="rounded-lg border bg-muted/30 p-3">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-x-4 gap-y-2">
              {rows.map(([label, value]) => (
                <div key={label}>
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="text-sm font-medium break-words">{value || "—"}</p>
                </div>
              ))}
            </div>
            {material?.inspection_notes && (
              <p className="text-xs mt-2"><span className="text-muted-foreground">Inspection notes: </span>{material.inspection_notes}</p>
            )}
            {me?.role === "admin" && (
              <Button variant="outline" size="sm" className="mt-3" onClick={() => setEditing({ lot, material, info })}>
                <Pencil className="w-3.5 h-3.5" /> Edit
              </Button>
            )}
          </div>
        );
      })}
      {editing && (
        <EditReceiptDialog open onClose={() => setEditing(null)} po={po} lineIndex={lineIndex} {...editing} />
      )}
    </div>
  );
}