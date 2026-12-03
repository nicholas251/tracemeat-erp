import { base44 } from "@/api/base44Client";

// The racks behind a sous vide packing job: every rack of the cook batches whose
// cooling batches feed this packaging stage. Other flows have no such racks → [].
export async function loadPackingRacks(stage) {
  const stages = await base44.entities.ProductionStage.filter({ order_id: stage.order_id });
  const rackingStage = stages.find(s => s.capability_key === "sous_vide_pack");
  if (!rackingStage) return [];

  const chillIds = [...(stage.sub_batches || []).map(sb => sb.sub_batch_id), stage.source_chilling_stage_id];
  const cookLots = [...stages.filter(s => chillIds.includes(s.id)).map(s => s.cook_batch_lot), stage.cook_batch_lot];
  const batchNumbers = new Set(
    cookLots.map(lot => Number((lot || "").match(/CB(\d+)/i)?.[1])).filter(Boolean)
  );

  return (rackingStage.sub_batches || [])
    .filter(sb => batchNumbers.has(sb.cook_batch_number))
    .sort((a, b) => a.rack_number - b.rack_number)
    .map(sb => ({
      rack_number: sb.rack_number,
      lot_number: sb.lot_number || "",
      rack_lbs: sb.qty_lbs ?? sb.lbs ?? 0,
      cook_batch_number: sb.cook_batch_number,
    }));
}