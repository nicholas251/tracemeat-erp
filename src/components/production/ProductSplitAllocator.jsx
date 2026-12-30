import React, { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import ProductSearchSelect from "@/components/production-orders/ProductSearchSelect";
import { Plus, Trash2 } from "lucide-react";

// Splitting finishes this product's packing job. The weight entered for each product
// moves to a new packing card for that product, opened when this card is completed.
export default function ProductSplitAllocator({ compatibleProducts = [], splits = [], onChange, totalLbs = 0 }) {
  const [localSplits, setLocalSplits] = useState(splits && splits.length > 0 ? splits : []);

  useEffect(() => {
    onChange(localSplits);
  }, [localSplits]);

  const movedLbs = localSplits.reduce((s, sp) => s + (Number(sp.lbs) || 0), 0);
  const leftLbs = parseFloat((totalLbs - movedLbs).toFixed(2));

  // A new split starts with all the weight that is still left.
  const addSplit = () => setLocalSplits([...localSplits, {
    product_id: compatibleProducts[0]?.id || "",
    product_name: compatibleProducts[0]?.name || "",
    lbs: Math.max(0, leftLbs),
  }]);

  const updateSplit = (idx, changes) =>
    setLocalSplits(localSplits.map((sp, i) => (i === idx ? { ...sp, ...changes } : sp)));

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label className="text-sm font-semibold">Split Remaining Weight to Another Product</Label>
        <p className="text-xs text-muted-foreground">
          Splitting finishes this product. Its cases go to inventory, and a new packing card opens for each product below with the weight you enter.
        </p>
      </div>

      {localSplits.map((split, idx) => (
        <Card key={idx}>
          <CardContent className="p-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Product</Label>
                <ProductSearchSelect
                  products={compatibleProducts}
                  value={split.product_id || ""}
                  onChange={(val) => updateSplit(idx, {
                    product_id: val,
                    product_name: compatibleProducts.find(p => p.id === val)?.name || "",
                  })}
                  className="h-9 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Weight to move (lbs)</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={split.lbs || ""}
                  onChange={(e) => updateSplit(idx, { lbs: Number(e.target.value) })}
                  className="h-9 text-sm"
                  placeholder="0"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setLocalSplits(localSplits.filter((_, i) => i !== idx))}
                className="text-destructive hover:text-destructive hover:bg-destructive/10 gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}

      <Button size="sm" variant="outline" onClick={addSplit} className="w-full gap-2">
        <Plus className="w-4 h-4" /> {localSplits.length ? "Add Another Split" : "Add Product Split"}
      </Button>

      {localSplits.length > 0 && (
        <div className={`rounded-lg border p-3 text-sm ${leftLbs < -0.01 ? "border-amber-200 bg-amber-50" : "border-chart-2/30 bg-chart-2/5"}`}>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Moving to new packing cards</span>
            <span className="font-semibold">{movedLbs.toFixed(2)} lbs</span>
          </div>
          {leftLbs >= 0.01 && (
            <p className="text-xs text-muted-foreground mt-1">{leftLbs.toFixed(2)} lbs not moved. Finish it below as carry-over or loss.</p>
          )}
          {leftLbs < -0.01 && (
            <p className="text-xs text-amber-700 mt-1">Over by {Math.abs(leftLbs).toFixed(2)} lbs compared with the weight left on this card.</p>
          )}
        </div>
      )}
    </div>
  );
}