import React, { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import ProductSearchSelect from "@/components/production-orders/ProductSearchSelect";
import { Plus, Trash2 } from "lucide-react";

export default function ProductSplitAllocator({ compatibleProducts = [], splits = [], onChange, totalLbs = 0, remainingCases = 0 }) {
  const [localSplits, setLocalSplits] = useState(splits && splits.length > 0 ? splits : []);

  useEffect(() => {
    onChange(localSplits);
  }, [localSplits]);

  const addSplit = () => {
    const newSplit = {
      product_id: compatibleProducts[0]?.id || "",
      product_name: compatibleProducts[0]?.name || "",
      case_weight_lbs: compatibleProducts[0]?.case_weight_lbs || 0,
      quantity_cases: 0,
    };
    setLocalSplits([...localSplits, newSplit]);
  };

  const updateSplit = (idx, field, value) => {
    const updated = [...localSplits];
    updated[idx] = { ...updated[idx], [field]: value };
    if (field === "product_id") {
      const product = compatibleProducts.find(p => p.id === value);
      updated[idx].product_name = product?.name || "";
      // Persist case weight so downstream allocation guards can convert cases→lbs
      updated[idx].case_weight_lbs = product?.case_weight_lbs || 0;
    }
    setLocalSplits(updated);
  };

  const removeSplit = (idx) => {
    setLocalSplits(localSplits.filter((_, i) => i !== idx));
  };

  // Calculate total lbs from cases for validation
  const totalAllocatedLbs = localSplits.reduce((s, sp) => {
    const product = compatibleProducts.find(p => p.id === sp.product_id);
    const caseWeightLbs = product?.case_weight_lbs || 0;
    return s + ((Number(sp.quantity_cases) || 0) * caseWeightLbs);
  }, 0);
  // A split does not have to use all the weight: what is left is finished off below
  // as carry-over or loss. Only going over the available weight is a problem.
  const isBalanced = totalAllocatedLbs > 0 && totalAllocatedLbs - totalLbs < 0.01;
  const leftOverLbs = Math.max(0, totalLbs - totalAllocatedLbs);

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
         <Label className="text-sm font-semibold">Split Packaging Output</Label>
         <p className="text-xs text-muted-foreground">Allocate remaining {remainingCases} cases across compatible products</p>
       </div>

      {localSplits.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-4 text-center">
          <p className="text-sm text-muted-foreground mb-3">No splits configured yet</p>
          <Button size="sm" variant="outline" onClick={addSplit} className="gap-2">
            <Plus className="w-4 h-4" /> Add Product Split
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {localSplits.map((split, idx) => {
        const product = compatibleProducts.find(p => p.id === split.product_id);
        const caseWeightLbs = product?.case_weight_lbs || 0;
        const splitLbs = (Number(split.quantity_cases) || 0) * caseWeightLbs;
        return (
          <Card key={idx}>
            <CardContent className="p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Product</Label>
                  <ProductSearchSelect
                    products={compatibleProducts}
                    value={split.product_id || ""}
                    onChange={(val) => updateSplit(idx, "product_id", val)}
                    className="h-9 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Cases</Label>
                  <Input
                    type="number"
                    step="1"
                    value={split.quantity_cases || ""}
                    onChange={(e) => updateSplit(idx, "quantity_cases", Number(e.target.value))}
                    className="h-9 text-sm"
                    placeholder="0"
                  />
                </div>
              </div>
              {caseWeightLbs > 0 && (
                <div className="text-xs text-muted-foreground pt-1 border-t">
                  {split.quantity_cases} cases × {caseWeightLbs} lbs = <span className="font-semibold text-foreground">{splitLbs.toFixed(2)} lbs</span>
                </div>
              )}
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => removeSplit(idx)}
                  className="text-destructive hover:text-destructive hover:bg-destructive/10 gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove
                </Button>
              </div>
            </CardContent>
          </Card>
        );
      })}

          <Button
            size="sm"
            variant="outline"
            onClick={addSplit}
            className="w-full gap-2"
          >
            <Plus className="w-4 h-4" /> Add Another Split
          </Button>
        </div>
      )}

      {localSplits.length > 0 && totalLbs > 0 && (
        <div className={`rounded-lg border p-3 space-y-2 ${isBalanced ? "border-chart-2/30 bg-chart-2/5" : "border-amber-200 bg-amber-50"}`}>
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">Total Allocated</span>
            <span className={`font-semibold ${isBalanced ? "text-chart-2" : "text-amber-700"}`}>
              {totalAllocatedLbs.toFixed(2)} / {totalLbs.toFixed(2)} lbs
            </span>
          </div>
          {leftOverLbs >= 0.01 && (
            <p className="text-xs text-muted-foreground">
              {leftOverLbs.toFixed(2)} lbs left over. The split does not have to use it all: mark the left over as complete below.
            </p>
          )}
          {totalAllocatedLbs - totalLbs >= 0.01 && (
            <p className="text-xs text-amber-700">Over by: {(totalAllocatedLbs - totalLbs).toFixed(2)} lbs</p>
          )}
        </div>
      )}
    </div>
  );
}