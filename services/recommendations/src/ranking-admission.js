import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import pg from 'pg';
import { HttpError } from '@ticketera/contracts/http';

const unavailable = () => new HttpError('DEPENDENCY_UNAVAILABLE');
const executionNamespace = 710024004;
const sqlBudgetMs = 300;

export function openRankingPool(database) {
  const pool = new pg.Pool({
    ...database,
    database: 'recommendations_db',
    max: 8,
    idleTimeoutMillis: 250,
    connectionTimeoutMillis: 100,
    statement_timeout: 100,
    lock_timeout: 80,
    application_name: 'recommendations-rank',
  });
  pool.on('error', () => {});
  return pool;
}

export function rankingAdmission(pool, observe = () => {}) {
  return async (budget, work) => {
    budget.require();
    observe('projection_admissions_total', { resultado: 'requested' });
    const client = await pool.connect().catch(() => {
      observe('projection_admissions_total', { resultado: 'denied' });
      throw unavailable();
    });
    let slot,
      failed = true,
      executed = false;
    let spent = 0;
    const statements = new Set();
    const send = async (clase, sql, bind) => {
      const started = performance.now();
      let resultado = 'success';
      try {
        return await client.query(sql, bind);
      } catch (error) {
        resultado = 'error';
        throw error;
      } finally {
        const ms = performance.now() - started;
        observe('projection_sql_statements_total', { clase, resultado }, ms);
        if (clase !== 'control') spent += ms;
      }
    };
    const business = async (clase, sql, bind) => {
      const allowed = Math.floor(
        Math.min(sqlBudgetMs - spent, budget.require()),
      );
      if (allowed < 1) throw unavailable();
      await send('control', "SELECT set_config('statement_timeout',$1,false)", [
        String(allowed),
      ]);
      const sent = performance.now();
      if (clase === 'guard')
        observe('projection_guard_reads_total', { resultado: 'sent' });
      if (
        statements.has(clase) ||
        (clase === 'data' && !statements.has('guard'))
      )
        throw unavailable();
      statements.add(clase);
      executed = true;
      let rows;
      let received;
      try {
        ({ rows } = await send(clase, sql, bind));
        received = performance.now();
        if (spent > sqlBudgetMs) throw unavailable();
      } finally {
        // Restore the independent control budget before release, even after a timed-out query.
        await send(
          'control',
          "SELECT set_config('statement_timeout','100',false)",
        );
      }
      return { row: rows[0], sent, received };
    };
    try {
      const { rows } = await send(
        'control',
        'SELECT app.admit_ranking($1) AS slot',
        [randomUUID()],
      );
      [{ slot }] = rows;
      observe('projection_admissions_total', {
        resultado: slot === null ? 'denied' : 'granted',
      });
      if (slot === null) {
        failed = false;
        throw unavailable();
      }
      observe('projection_in_flight', { cambio: 'acquire' });
      const result = await work(business);
      failed = false;
      return result;
    } finally {
      try {
        if (Number.isInteger(slot)) {
          if (!executed)
            observe('projection_admissions_total', {
              resultado: 'granted_without_execution',
            });
          if (!failed) {
            const { rows } = await send(
              'control',
              'SELECT pg_advisory_unlock($1,$2) AS released',
              [executionNamespace, slot],
            );
            failed = !rows[0]?.released;
          }
        }
      } catch {
        failed = true;
      } finally {
        // On interruption discard the socket. PostgreSQL keeps the slot until it ends the session.
        client.release(failed);
        if (Number.isInteger(slot))
          observe('projection_in_flight', { cambio: 'release' });
      }
    }
  };
}
