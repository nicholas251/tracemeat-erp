import { useQuery } from "@tanstack/react-query";
import { orderMaterialNeeds } from "@/lib/orderMaterialNeeds";
import { freeMixesForOrder } from "@/lib/stockHolds";

// Is enough of the product's spice mix made and free for a new production order?
// Uses the same amount that gets set aside for the order when it is created.
export function useSpiceMixCheck(product, firstStepKey, rawLbs, enabled) {
  const spice = orderMaterialNeeds(product, firstStepKey, rawLbs).find((n) => n.material_type === "spice");
  const need = spice ? parseFloat(spice.lbs.toFixed(2)) : 0;
  const active = !!enabled && need > 0;

  const { data: mix, isLoading } = useQuery({
    queryKey: ["spiceMixFree", spice?.spice_mix_id],
    queryFn: () => freeMixesForOrder(undefined, { id: spice.spice_mix_id }).then((r) => r[0] || null),
    enabled: active,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const free = mix?.available_qty_lbs || 0;
  const short = active && !isLoading && free < need - 0.01;
  return {
    active,
    name: mix?.name || spice?.bucket_name || "Spice mix",
    need,
    free,
    heldNote: mix?.held_note || "",
    short,
    blocked: active && (isLoading || short),
  };
}