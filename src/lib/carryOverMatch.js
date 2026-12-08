import { base44 } from "@/api/base44Client";

// Link size as a plain number, so "6", '6"' and "6 inch" all match.
const linkSize = (p) => (String(p?.hotdog_length || "").match(/[\d.]+/) || [""])[0];

// Products whose carry-over may go into a run of this product: the product itself, plus,
// for hot dogs, other hot dogs of the same family and the same link size. Nothing else.
export async function carryOverProductIds(product) {
  if (!product?.id) return [];
  if (!product.is_hotdog || !product.hotdog_family || !linkSize(product)) return [product.id];
  const family = await base44.entities.Product.filter({ is_hotdog: true, hotdog_family: product.hotdog_family });
  return [...new Set([product.id, ...family.filter(p => linkSize(p) === linkSize(product)).map(p => p.id)])];
}