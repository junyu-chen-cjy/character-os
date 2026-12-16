import { group } from './totals.mjs';
import { movements } from './movement.mjs';

export function solve(rows) {
  return group(movements(rows));
}

