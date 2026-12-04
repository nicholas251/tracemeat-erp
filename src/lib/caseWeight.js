// Case weight used to estimate case counts at packing. Varied-weight products have no
// fixed case weight, so estimate it from pack size × packs per case.
export const caseWeightOf = (product) =>
  Number(product?.case_weight_lbs) ||
  (product?.varied_weights ? (Number(product?.package_size) || 0) * (Number(product?.packages_per_case) || 0) : 0);