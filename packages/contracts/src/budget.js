import { hrtime } from 'node:process';
import { HttpError } from './http-adapter.js';

export const limits = Object.freeze({
  total: 3000,
  connect: 300,
  read: 800,
  lock: 300,
  sql: 700,
});
export const budgetHeader = 'x-core-budget-ms';

export function createBudget(
  clock = hrtime.bigint,
  started = clock(),
  duration = limits.total,
) {
  const deadline = started + BigInt(duration) * 1_000_000n;
  const remaining = () =>
    Math.max(0, Math.floor(Number(deadline - clock()) / 1e6));
  return {
    remaining,
    require(cap = limits.total) {
      const available = Math.min(cap, remaining());
      if (available < 1) throw new HttpError('DEPENDENCY_UNAVAILABLE');
      return available;
    },
  };
}
