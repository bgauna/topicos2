import { randomInt } from 'node:crypto';
import { clearTimeout, setTimeout } from 'node:timers';
import { createBudget } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';
import {
  commandPut,
  routePath,
  saleStatus,
} from '@ticketera/contracts/publication';
import { commandFor } from './publication-store.js';

function view({ event, intent }, current = null) {
  return {
    event_id: event.id,
    operation_id: intent.operation_id,
    generation: intent.generation,
    phase: intent.results.step,
    catalog: { state: event.state, revision: event.revision },
    preparation: intent.results.preparation ?? null,
    opening: intent.results.opening ?? null,
    current,
  };
}
const invalidInventory = (error) =>
  error instanceof HttpError && error.code === 'CONFLICT';
function delayFor(attempt) {
  return 1000 + randomInt(Math.min(59_000, 1000 * 2 ** Math.min(attempt, 6)));
}
export function publicationWorkflow(store, call) {
  async function getCurrent(state, trace, budget) {
    try {
      const current = await call(saleStatus, {
        path: routePath(saleStatus, { id: state.event.id }),
        correlationId: trace.correlationId,
        budget,
        retry: false,
      });
      return view(state, current.event_id === state.event.id ? current : null);
    } catch (error) {
      if (
        !(error instanceof HttpError) ||
        !['NOT_FOUND', 'DEPENDENCY_UNAVAILABLE'].includes(error.code)
      )
        throw error;
      return view(state);
    }
  }
  async function attempt(intent) {
    const budget = createBudget();
    const phase = intent.results.step === 'PREPARING' ? 'PREPARE' : 'OPEN';
    if (intent.results.step === 'PREPARED')
      return store.advance(intent, null, budget);
    const { commandId, command } = commandFor(intent, phase);
    let reply;
    try {
      reply = await call(commandPut, {
        path: routePath(commandPut, { id: intent.event_id, commandId }),
        body: command,
        correlationId: intent.results.trace.correlationId,
        budget,
      });
    } catch (error) {
      if (phase === 'PREPARE' && invalidInventory(error))
        return store.advance(intent, null, budget);
      throw error;
    }
    return store.advance(intent, reply.receipt, budget);
  }
  async function runOnce() {
    const due = await store.due(createBudget());
    for (const intent of due) {
      try {
        await attempt(intent);
      } catch (error) {
        const code = error instanceof HttpError ? error.code : 'INTERNAL_ERROR';
        await store.defer(
          intent,
          delayFor(intent.results.attempt),
          code,
          createBudget(),
        );
      }
    }
    return due.length;
  }
  function start(interval = 1000) {
    let stopped = false;
    let timer;
    const schedule = () => {
      if (!stopped) timer = setTimeout(cycle, interval).unref();
    };
    async function cycle() {
      try {
        await runOnce();
      } catch {
        // Si la base propietaria no está disponible, el próximo ciclo vuelve a consultar.
      } finally {
        schedule();
      }
    }
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }
  return {
    async put(id, operationId, input, actor, trace, budget, onCommit) {
      const state = await store.accept(
        id,
        operationId,
        input,
        actor,
        trace,
        budget,
        onCommit,
      );
      return ['COMPLETED', 'REJECTED'].includes(state.intent.results.step)
        ? getCurrent(state, trace, budget)
        : view(state);
    },
    async get(id, operationId, actor, trace, budget) {
      return getCurrent(
        await store.read(id, operationId, actor, budget),
        trace,
        budget,
      );
    },
    authorization: store.authorization,
    runOnce,
    start,
  };
}
