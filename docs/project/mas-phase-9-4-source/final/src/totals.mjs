export function group(pairs) {
  const totals = new Map();
  for (const [sku, qty] of pairs) {
    totals.set(sku, (totals.get(sku) ?? 0) + qty);
  }
  return [...totals.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}
