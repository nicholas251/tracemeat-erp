import React from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";

// Shows how much of a raw lot is set aside for production orders.
export default function LotHeldNote({ lotId }) {
  const { data: holds = [] } = useQuery({
    queryKey: ["stockHolds"],
    queryFn: () => base44.entities.StockHold.list("created_date", 2000),
  });
  const mine = holds.filter((h) => h.raw_inventory_id === lotId);
  if (!mine.length) return null;
  const lbs = mine.reduce((s, h) => s + (Number(h.lbs) || 0), 0);
  const orders = [...new Set(mine.map((h) => h.order_number))].join(", ");
  return (
    <div className="text-xs font-normal text-muted-foreground">
      {lbs.toLocaleString()} held for {orders}
    </div>
  );
}