import { randomInt } from 'node:crypto';
import { clearTimeout, setTimeout } from 'node:timers';
import { setTimeout as delay } from 'node:timers/promises';
import { ConnectionError, TimeoutError, Transaction } from 'sequelize';
import { createBudget, limits } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';

export async function inInventoryUnit(
  connection,
  request,
  onCommit,
  work,
  { retryAborts = 2, statementLimit = limits.sql } = {},
) {
  const sql = createBudget(undefined, undefined, request.require(limits.sql));
  for (let attempt = 0; ; attempt++) {
    let commit = false;
    let expired = false;
    const deadline = Promise.withResolvers();
    const timer = setTimeout(
      () => {
        expired = true;
        deadline.reject(new HttpError('DEPENDENCY_UNAVAILABLE'));
      },
      Math.min(request.require(limits.connect), sql.require()),
    );
    try {
      const operation = connection.transaction(
        {
          isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED,
        },
        async (transaction) => {
          clearTimeout(timer);
          if (expired) throw new HttpError('DEPENDENCY_UNAVAILABLE');
          const adjust = async () => {
            const remaining = Math.min(request.require(), sql.require());
            await connection.query(
              "SELECT set_config('lock_timeout',$1,true), set_config('statement_timeout',$2,true)",
              {
                transaction,
                bind: [
                  String(Math.min(remaining, limits.lock)),
                  String(Math.min(remaining, statementLimit)),
                ],
              },
            );
            request.require();
            sql.require();
          };
          const query = async (statement, bind = []) => {
            await adjust();
            return (
              await connection.query(statement, { bind, transaction })
            )[0];
          };
          const result = await work(query);
          await adjust();
          commit = true;
          onCommit?.();
          return result;
        },
      );
      return await Promise.race([operation, deadline.promise]);
    } catch (error) {
      const code = error.original?.code;
      if (['40P01', '40001'].includes(code)) {
        const pause = randomInt(20, 101);
        if (
          attempt < retryAborts &&
          Math.min(request.remaining(), sql.remaining()) > pause + 1
        ) {
          await delay(pause);
          continue;
        }
        const failure = new HttpError('DEPENDENCY_UNAVAILABLE');
        failure.confirmedAbort = true;
        throw failure;
      }
      // 40003 no confirma el aborto de la transacción.
      const aborted = /^(?:23[0-9A-Z]{3}|4000[02]|P0001)$/.test(code ?? '');
      if (commit && !aborted) throw new HttpError('RESULT_UNKNOWN');
      if (/^(?:23|22003)/.test(code ?? '')) throw new HttpError('CONFLICT');
      if (
        error instanceof ConnectionError ||
        error instanceof TimeoutError ||
        /^(?:08|55P03|57014|57P01)/.test(code ?? '')
      )
        throw new HttpError('DEPENDENCY_UNAVAILABLE');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
