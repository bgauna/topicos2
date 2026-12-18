import { randomUUID, randomInt } from 'node:crypto';
import { setInterval, clearInterval } from 'node:timers';
import { setTimeout } from 'node:timers/promises';
import { createBudget } from '@ticketera/contracts/budget';
import { waitingPositions } from '@ticketera/contracts/mass-work';
import { catalogSale } from '@ticketera/contracts/sales';
import { routePath } from '@ticketera/contracts/publication';

export function startLoop(poll, observe, operation, interval = 500) {
  const controller = new globalThis.AbortController();
  const task = (async () => {
    while (!controller.signal.aborted) {
      try {
        await poll();
      } catch {
        observe({ operation, result: 'UNAVAILABLE' });
      }
      try {
        await setTimeout(interval, undefined, { signal: controller.signal });
      } catch {
        return;
      }
    }
  })();
  return async () => {
    controller.abort();
    await task;
  };
}

export function massWorkWorker(
  store,
  { fresh, catalog, waiting, observe = () => {} },
) {
  async function once(kind = 'WORK', message) {
    const claim = await store.claim(kind, message);
    if (!claim) return false;
    const renewal = setInterval(() => store.renew(claim).catch(() => {}), 1000);
    renewal.unref();
    let options = {};
    try {
      if (kind === 'REPAIR') {
        let page = null;
        if (!(await store.repairQuota())) {
          options.debt = claim.later;
          return false;
        }
        if (!claim.knownPermit) {
          page = await waiting(waitingPositions, {
            path: routePath(waitingPositions, { id: claim.event_id }),
            query: { generation: claim.generation, from_seq: claim.next_seq },
            correlationId: randomUUID(),
            budget: createBudget(undefined, undefined, 750),
            retry: false,
          });
        }
        const advanced = await store.repair(claim, page);
        if (
          !advanced &&
          claim.later &&
          !claim.knownPermit &&
          (!page?.items.length || page.items[0].state === 'TURNED')
        )
          options.debt = true;
        if (options.debt) options.delay = randomInt(500, 5001);
        return advanced;
      }
      const work = claim.work;
      const budget = createBudget(undefined, undefined, 2000);
      let authorization = null,
        authority = null;
      try {
        const actor = await fresh(
          { sub: work.actor_id, auth_version: work.auth_version },
          { trace: { correlationId: work.correlation_id }, budget },
        );
        authorization =
          actor.role === 'CLIENT' ? actor : { rejected: 'FORBIDDEN' };
      } catch (error) {
        if (
          ['UNAUTHENTICATED', 'AUTH_VERSION_STALE', 'FORBIDDEN'].includes(
            error.code,
          )
        )
          authorization = { rejected: error.code };
      }
      if (authorization && !authorization.rejected) {
        try {
          const sale = await catalog(catalogSale, {
            path: routePath(catalogSale, { id: work.event_id }),
            correlationId: work.correlation_id,
            budget,
            retry: false,
          });
          if (sale.id === work.event_id) authority = sale;
        } catch {
          /* La fuente puede estar temporalmente inaccesible. */
        }
      }
      return Boolean(await store.execute(claim, authorization, authority));
    } catch (error) {
      options = {
        debt: kind === 'REPAIR' ? Boolean(claim.later) : true,
        delay: kind === 'REPAIR' ? randomInt(500, 5001) : randomInt(250, 2001),
        confirmedAbort: error.confirmedAbort === true,
      };
      observe({ operation: 'mass-work', result: 'RETRY', phase: claim.phase });
      return false;
    } finally {
      clearInterval(renewal);
      await store.release(claim, options).catch(() => {});
    }
  }
  function start() {
    const stops = [
      ...Array.from({ length: 2 }, () =>
        startLoop(() => once(), observe, 'mass-work-poll'),
      ),
      ...Array.from({ length: 4 }, () =>
        startLoop(() => once('REPAIR'), observe, 'mass-work-repair'),
      ),
      startLoop(
        async () =>
          observe({ operation: 'mass-work-debt', ...(await store.debt()) }),
        observe,
        'mass-work-debt',
        1000,
      ),
    ];
    return () => Promise.all(stops.map((stop) => stop()));
  }
  return { once, start };
}
