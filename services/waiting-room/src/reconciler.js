import { randomUUID } from 'node:crypto';
import { clearTimeout, setTimeout } from 'node:timers';
import { createBudget } from '@ticketera/contracts/budget';
import { routePath } from '@ticketera/contracts/publication';
import {
  massRead,
  massWrite,
  permitRead,
  permitWrite,
  modeDigest,
  permitDigest,
} from '@ticketera/contracts/mass-sale';

export function waitingReconciler(store, call, observe = () => {}) {
  let stopped = false,
    timer,
    run;
  async function contact(id, correlationId, round, op, body) {
    if (!(await store.quota())) return undefined;
    return call(op, {
      path: routePath(op, { id }),
      body,
      correlationId,
      budget: createBudget(undefined, undefined, round.require(750)),
      retry: false,
    });
  }
  async function event({ event_id: id, fence }) {
    const correlationId = randomUUID();
    const round = createBudget(undefined, undefined, 2000);
    let delay = 500;
    try {
      for (let step = 0; step < 4 && round.remaining() > 250; step++) {
        let plan = await store.plan(id, fence);
        if (plan?.type === 'probe') {
          const remote = await contact(id, correlationId, round, massRead);
          if (!remote) return;
          plan = await store.plan(id, fence, remote);
        }
        if (!plan) return;
        if (plan.type === 'mode') {
          const ack = await contact(id, correlationId, round, massWrite, {
            ...plan.body,
            digest: modeDigest(id, plan.body),
          });
          if (!ack) return;
          await store.applyMode(id, fence, plan.body, ack);
        } else if (plan.type === 'permit') {
          const ack = await contact(id, correlationId, round, permitWrite, {
            ...plan.body,
            digest: permitDigest(id, plan.body),
          });
          if (!ack) return;
          await store.applyPermits(id, fence, [ack]);
        } else {
          const outcomes = await contact(id, correlationId, round, permitRead, {
            turn_ids: plan.turns,
          });
          if (!outcomes) return;
          await store.applyPermits(id, fence, outcomes, plan.turns);
        }
        observe({
          operation: 'waiting-reconcile',
          phase: plan.type,
          result: 'ACK_CHECKED',
        });
        // Cada nuevo paso revalida el fence y vuelve a priorizar la reparación.
        if (plan.type === 'mode') return;
      }
    } catch (error) {
      delay = 1_000;
      observe({
        operation: 'waiting-reconcile',
        result: error.code ?? 'INTERNAL_ERROR',
      });
    } finally {
      await store.release(id, fence, delay);
    }
  }
  async function once() {
    const claims = await store.claim();
    const outcomes = await Promise.allSettled(claims.map(event));
    for (const outcome of outcomes)
      if (outcome.status === 'rejected')
        observe({
          operation: 'waiting-reconcile',
          result: 'DEPENDENCY_UNAVAILABLE',
        });
    const debt = await store.debt();
    if (debt.due) observe({ operation: 'waiting-repair-debt', ...debt });
    return claims.length;
  }
  function start() {
    const tick = () => {
      run = once()
        .then(() => store.prune())
        .catch(() =>
          observe({
            operation: 'waiting-reconcile',
            result: 'DEPENDENCY_UNAVAILABLE',
          }),
        )
        .finally(() => {
          if (!stopped) timer = setTimeout(tick, 500).unref();
        });
    };
    timer = setTimeout(tick, 500).unref();
    return async () => {
      stopped = true;
      clearTimeout(timer);
      await run;
    };
  }
  return { once, start };
}
