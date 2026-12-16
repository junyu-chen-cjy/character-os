export function* movements(rows) {
  for (const [sku, kind, qty] of rows) {
    if (kind === 'void') continue;
    yield [sku, kind === 'out' ? -qty : qty];
  }
}
