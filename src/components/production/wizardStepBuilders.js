import { fullChopBatchLbs } from "@/lib/blendBatchMath";
import { localDateStr } from "@/lib/localDate";
import { caseWeightOf } from "@/lib/caseWeight";
import { FLATTEN_BATCH_LBS } from "@/lib/flattenStage";

// ─── Build ingredient batches (blending) with multiple batches ────────────────
export function buildIngredientBatchesMultiple(stage, product, capKey, numBatches) {
  if (capKey !== "blending") return [];

  const totalLbs = stage.input_qty_lbs || 0;
  // Full chop-batch weight — shared helper so the wizard's batch count and per-batch
  // weights always match the order form and blending dashboard.
  const batchSize = fullChopBatchLbs(product);
  const ingredients = product?.blend_ingredients || [];
  const recipeTotalLbs = ingredients.reduce((s, i) => s + (i.quantity_lbs || 0), 0);

  return Array.from({ length: numBatches }, (_, i) => {
    const isLast = i === numBatches - 1;
    // Chop-batch weight (protein + water + spice + cure) for this batch…
    const chopLbs = isLast ? totalLbs - (batchSize * i) : batchSize;
    // …but blending only weighs the PROTEIN share; water/spice/cure are added at chopping.
    const proteinShare = Number(product?.blend_batch_lbs) > 0 ? Number(product.blend_batch_lbs) / batchSize : 1;
    const batchLbs = parseFloat((chopLbs * proteinShare).toFixed(2));
    const ratio = recipeTotalLbs > 0 ? batchLbs / recipeTotalLbs : 1;

    return {
      batchNumber: i + 1,
      batchLbs,
      ingredients: ingredients.map(ing => ({
        bucket_id: ing.bucket_id,
        bucket_name: ing.bucket_name,
        required_lbs: parseFloat((ing.quantity_lbs * ratio).toFixed(2)),
        lot_allocations: null, // populated by IngredientLotPicker from FIFO
        confirmed: false,
        notes: "",
      })),
    };
  });
}

// ─── Build measurement steps for cooking / chilling / linking / packaging ────
export function buildMeasurementSteps(stage, product, capKey, casingBuckets = [], usesStandardLots = false) {
  const steps = [];
  // When standardized lots are on, every stage's output lot is auto-generated and locked
  // at completion — so the operator-typed lot fields are hidden from the wizard entirely.
  const hideLotField = usesStandardLots;
  // A short (last) batch gets spice, cure and water in proportion to its protein weight.
  const r2 = n => parseFloat(n.toFixed(2));
  const fullProteinLbs = Number(product?.blend_batch_lbs) || 0;
  const rawShare = fullProteinLbs > 0 && !stage?.batch_tag ? (Number(stage?.input_qty_lbs) || 0) / fullProteinLbs : 1;
  const chopShare = rawShare > 0 && rawShare < 0.95 ? rawShare : 1;

  if (capKey === "chopping") {
    steps.push({
      id: "bowl_prep",
      label: "Bowl Preparation",
      fields: [
        { key: "input_lot_confirmed", label: `Confirm blend lot ${stage?.input_lot_number || "N/A"} added to bowl?`, type: "boolean" },
        { key: "spice_mix", label: "Spice Mix", type: "spice_mix_picker", requiredLbs: r2((product?.chop_spice_qty_lbs || 0) * chopShare), filterSpiceMixId: product?.chop_spice_mix_id },
        { key: "cure_lot_number", label: "Cure Lot #", type: "cure_select" },
        { key: "cure_amount_lbs", label: "Cure Added (lbs)", type: "number", defaultValue: product?.chop_cure_lbs ? r2(product.chop_cure_lbs * chopShare) : undefined },
        { key: "water_amount_lbs", label: "Water Amount Added (lbs)", type: "number", defaultValue: product?.chop_water_lbs ? r2(product.chop_water_lbs * chopShare) : undefined },
        { key: "water_lot_number", label: "Water Source / Lot #", type: "text", defaultValue: `WATER-${localDateStr().replace(/-/g, "")}` },
        { key: "output_qty_lbs", label: "Output Qty (lbs)", type: "number" },
        ...(hideLotField ? [] : [{ key: "output_lot_number", label: "Chopping Output Lot #", type: "text", placeholder: "e.g. CHOP-2024-001" }]),
        { key: "notes", label: "Notes / Observations", type: "textarea" },
      ],
    });
  }

  if (capKey === "linking") {
    steps.push({
      id: "linking",
      label: "Linking",
      fields: [
        { key: "casing_bucket_id", label: "Casings Used", type: "casing_select", options: casingBuckets, defaultValue: product?.casing_bucket_id || undefined },
        { key: "casing_qty_lbs", label: "Casing Qty Used (in the casing's unit)", type: "number", defaultValue: product?.casing_qty_per_batch_lbs || undefined },
        { key: "output_qty_lbs", label: "Meat Weight Linked (lbs)", type: "number", defaultValue: Number(stage?.input_qty_lbs) || undefined },
      ],
    });
    // Cook batch assembly is handled via the separate cook_batch state, not a field step
  }

  // Tumbling is handled entirely by the dedicated TumbleWizard component.

  if (capKey === "mixer") {
    const porkLot = stage?.pork_lot_number || stage?.input_lot_number || "N/A";
    const binderLot = stage?.binder_lot_number || "";
    steps.push({
      id: "mixer_inputs",
      label: "Confirm Incoming Batches",
      fields: [
        { key: "pork_lot_confirmed", label: `Confirm Pork batch lot "${porkLot}" added to mixer?`, type: "boolean" },
        { key: "pork_qty_lbs", label: "Pork Batch Qty (lbs)", type: "number", defaultValue: stage?.input_qty_lbs },
        { key: "binder_lot_confirmed", label: `Confirm Binder batch lot "${binderLot || "— awaiting bowl chopper"}" added to mixer?`, type: "boolean" },
        { key: "binder_qty_lbs", label: "Binder Batch Qty (lbs)", type: "number", defaultValue: stage?.binder_qty_lbs },
        { key: "notes", label: "Notes / Observations", type: "textarea" },
      ],
    });
    steps.push({
      id: "mixer",
      label: "Mixing",
      fields: [
        { key: "duration_minutes", label: "Mix Duration (minutes)", type: "number" },
        { key: "output_qty_lbs", label: "Combined Output Qty (lbs)", type: "number", defaultValue: r2((Number(stage?.input_qty_lbs) || 0) + (Number(stage?.binder_qty_lbs) || 0)) || undefined },
        ...(hideLotField ? [] : [{ key: "output_lot_number", label: "Linker Batch Lot #", type: "text", placeholder: "e.g. MIX-2024-001" }]),
      ],
    });
  }

  if (capKey === "flatten") {
    // The protein bucket is picked on this step; its lots are deducted at completion.
    steps.push({
      id: "flatten",
      label: "Flatten",
      fields: [
        { key: "output_qty_lbs", label: "Weight Flattened (lbs)", type: "number", defaultValue: stage?.input_qty_lbs },
        { key: "notes", label: "Notes / Observations", type: "textarea" },
      ],
    });
  }

  if (capKey === "fryer_rack") {
    // Spice mix per 600 lb flatten batch, scaled for a short batch.
    const fryShare = (Number(stage?.input_qty_lbs) || 0) / FLATTEN_BATCH_LBS;
    steps.push({
      id: "fry",
      label: "Fry & Spice Mix",
      fields: [
        { key: "spice_mix", label: "Spice Mix", type: "spice_mix_picker", requiredLbs: r2((Number(product?.chop_spice_qty_lbs) || 0) * fryShare), filterSpiceMixId: product?.chop_spice_mix_id },
        { key: "output_qty_lbs", label: "Combined Weight to Rack (lbs) — product + spice mix", type: "number", disabled: true, defaultValue: stage?.input_qty_lbs },
      ],
    });
    steps.push({
      id: "racking",
      label: "Rack Out",
      fields: [
        { key: "notes", label: "Notes / Observations", type: "textarea" },
      ],
    });
  }

  if (capKey === "racking" || capKey === "racking_product") {
    // Output qty + lot are driven entirely by the cook batch builder below — no manual
    // fields here (each cook batch carries its own lot/qty/rack count to cooking).
    steps.push({
      id: "racking",
      label: "Racking",
      fields: [
        { key: "notes", label: "Notes / Observations", type: "textarea" },
      ],
    });
  }

  if (capKey === "cooking") {
      const today = localDateStr().replace(/-/g, "");
      const cookLotDefault = stage?.cook_batch_lot
        ? `${stage.cook_batch_lot}-${today}`
        : `COOK-${today}`;
      // Racks are now selected from released racks in the SmokehouseCookBatchBuilder.
      steps.push({
        id: "cook",
        label: "Cook Parameters",
        fields: [
          { key: "temperature_f", label: "Cook End Temperature (°F) — required", type: "number" },
          { key: "temp_initials", label: "Initials (required if under 165°F)", type: "text",
            disabledWhen: f => f.temperature_f === "" || f.temperature_f == null || Number(f.temperature_f) >= 165 },
          { key: "duration_minutes", label: "Cook Time (minutes)", type: "number" },
          ...(hideLotField ? [] : [{ key: "output_lot_number", label: "Cooked Lot # (auto-assigned)", type: "text", defaultValue: cookLotDefault, disabled: true }]),
          { key: "notes", label: "Notes / Observations", type: "textarea" },
        ],
      });
    }

  if (capKey === "chilling") {
    const today = localDateStr().replace(/-/g, "");
    // Extract cooking batch number from cook_batch_lot (e.g., "CB1" from "SV-CB1-2024...")
    const cookBatchMatch = stage?.cook_batch_lot?.match(/CB(\d+)/);
    const cookBatchNumber = cookBatchMatch ? cookBatchMatch[1] : "?";
    const chillLotDefault = `CHILL-${today}-CB${cookBatchNumber}`;
    steps.push({
      id: "chill",
      label: "Chill Check",
      fields: [
        { key: "temperature_f", label: "Cooling Exit Temp (°F) — required", type: "number" },
        { key: "temp_initials", label: "Initials (required if above 40°F)", type: "text",
          disabledWhen: f => f.temperature_f === "" || f.temperature_f == null || Number(f.temperature_f) <= 40 },
        { key: "duration_minutes", label: "Chill Duration (minutes)", type: "number" },
        ...(hideLotField ? [] : [{ key: "output_lot_number", label: "Chilled Lot # (auto-assigned)", type: "text", defaultValue: chillLotDefault, disabled: true }]),
        { key: "notes", label: "Notes / Observations", type: "textarea" },
      ],
    });
  }

  if (capKey === "packaging") {
      // Gaylord products (sous vide) are built here, after cooling: the count packed is the
      // number of gaylords. Other products pack cases. Either way the remainder can be split.
      const unitWord = product?.finished_product_unit === "gaylords" ? "Gaylords" : "Cases";
      const caseWeightLbs = caseWeightOf(product) || 1;
      const totalOutputLbs = stage?.input_qty_lbs || 0;
      const maxFullCases = caseWeightLbs > 0 ? Math.floor(totalOutputLbs / caseWeightLbs) : 0;
      const remainderLbs = totalOutputLbs - (maxFullCases * caseWeightLbs);

      steps.push({
        id: "packaging",
        label: "Packaging Confirmation",
        fields: [
          { key: "output_qty_lbs", label: "Total Output Weight (lbs)", type: "number", defaultValue: stage?.input_qty_lbs, disabled: true },
          { key: "packages_produced", label: `${unitWord} to Package (Finished Product)`, type: "number", defaultValue: maxFullCases, hint: `Expected: ${maxFullCases} full ${unitWord.toLowerCase()} (${remainderLbs.toFixed(2)} lbs remainder) — enter what you actually packed` },
          ...(hideLotField ? [] : [{ key: "lot_number", label: "Finished Goods Lot #", type: "text", defaultValue: stage?.input_lot_number || "" }]),
          { key: "finished_product_splits", label: "Package Remainder as Other Product (same category)", type: "finished_product_split" },
          { key: "notes", label: "Notes / Observations", type: "textarea" },
        ],
      });
    }

  if (capKey === "ovencooling") {
    const ymd = localDateStr().replace(/-/g, "");
    steps.push({
      id: "oven_cooling",
      label: "Cook & Cool",
      fields: [
        { key: "cook_temp_f", label: "Cook End Temperature (°F) — required", type: "number" },
        { key: "cook_initials", label: "Initials (required if under 165°F)", type: "text",
          disabledWhen: f => f.cook_temp_f === "" || f.cook_temp_f == null || Number(f.cook_temp_f) >= 165 },
        { key: "cool_temp_f", label: "Cooling Exit Temp (°F) — required", type: "number" },
        { key: "cool_initials", label: "Initials (required if above 40°F)", type: "text",
          disabledWhen: f => f.cool_temp_f === "" || f.cool_temp_f == null || Number(f.cool_temp_f) <= 40 },
        { key: "output_qty_lbs", label: `Cooked Output (lbs) — ${product?.yield_percent ?? 100}% yield, auto-calculated`, type: "number", disabled: true,
          defaultValue: parseFloat(((stage?.input_qty_lbs || 0) * (Number(product?.yield_percent) || 100) / 100).toFixed(2)) },
        ...(hideLotField ? [] : [{ key: "output_lot_number", label: "Cook/Cool Lot # (auto-assigned)", type: "text", disabled: true, defaultValue: `OC-${stage?.order_number || ""}-${ymd}${stage?.cook_batch_lot?.match(/CB\d+/) ? "-" + stage.cook_batch_lot.match(/CB\d+/)[0] : ""}` }]),
        { key: "notes", label: "Notes / Observations", type: "textarea" },
      ],
    });
  }

  // Generic fallback for any capability not explicitly handled above
  const knownKeys = ["flatten", "fryer_rack", "ovencooling", "chopping", "linking", "cooking", "chilling", "packaging", "racking", "racking_product", "tumble", "tumbling", "mixer"];
  if (!knownKeys.includes(capKey)) {
    steps.push({
      id: "generic",
      label: "Stage Details",
      fields: [
        { key: "output_qty_lbs", label: "Output Qty (lbs)", type: "number" },
        { key: "output_lot_number", label: "Output Lot #", type: "text", placeholder: "e.g. STAGE-2024-001" },
      ],
    });
  }

  return steps;
}