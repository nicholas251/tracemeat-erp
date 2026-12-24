import React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Boxes, Check, TrendingDown } from "lucide-react";

// Asks the operator what the weight left after packing is: real product to park as a
// traceable "unfinished case" carry-over for a future run, or weight that isn't there
// (recorded as loss). An answer is required before the packing job can be completed.
export default function UnfinishedCaseAllocator({ remainderLbs = 0, lotContributions = [], allocated = false, isLoss = false, onAllocate, onLoss, onReset, caseWeightLbs = 0 }) {
  if (remainderLbs <= 0.001) return null;

  const contribs = (lotContributions || []).filter(c => (c.lbs || 0) > 0);
  const answered = allocated || isLoss;

  return (
    <Card className="border-amber-200 bg-amber-50/60">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-start gap-2">
          <Boxes className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-amber-900">Is the remaining weight carry-over?</p>
            <p className="text-xs text-amber-700 mt-0.5">
              {remainderLbs.toFixed(2)} lbs left over{caseWeightLbs > 0 && remainderLbs >= caseWeightLbs ? ` (~${Math.floor(remainderLbs / caseWeightLbs)} cases)` : ""}. Choose carry-over only if the product is physically there to pack later. Otherwise mark it complete and it is counted as loss in the yield.
            </p>
          </div>
        </div>

        {contribs.length > 0 && !isLoss && (
          <div className="text-xs text-amber-800 border-t border-amber-200 pt-2 space-y-0.5">
            {contribs.map((c, i) => (
              <div key={i} className="flex justify-between">
                <span className="font-mono">{c.lot_number || "—"}</span>
                <span className="font-semibold">{(c.lbs || 0).toFixed(2)} lbs</span>
              </div>
            ))}
          </div>
        )}

        {answered ? (
          <div className="flex items-center justify-between gap-2">
            <div className={`flex items-center gap-2 text-sm font-semibold ${allocated ? "text-chart-2" : "text-amber-800"}`}>
              {allocated ? <Check className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
              {allocated ? "Parked as carry-over" : `Marked complete: ${remainderLbs.toFixed(2)} lbs counted as loss in the yield`}
            </div>
            <Button size="sm" variant="ghost" onClick={onReset} className="text-amber-800 hover:bg-amber-100">Change</Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" variant="outline" onClick={onAllocate} className="gap-2 border-amber-400 text-amber-800 hover:bg-amber-100">
              <Boxes className="w-4 h-4" /> Yes, carry over
            </Button>
            <Button size="sm" variant="outline" onClick={onLoss} className="gap-2 border-amber-400 text-amber-800 hover:bg-amber-100">
              <Check className="w-4 h-4" /> Mark complete
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}