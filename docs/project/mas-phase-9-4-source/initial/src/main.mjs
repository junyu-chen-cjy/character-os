import { group } from './group.mjs';

export function solve(rows) {
  return group(rows.map(([sku, , qty]) => [sku, qty]));
}

