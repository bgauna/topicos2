import { clearTimeout, setTimeout } from 'node:timers';
import { ConnectionError, TimeoutError } from 'sequelize';
import { createBudget, limits } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';

export async function inCatalogUnit(connection, budget, write, work, onCommit) {
  const request = budget ?? createBudget();
  const acquire = request.require(limits.connect);
  let commit = false;
  let expired = false;
  const deadline = Promise.withResolvers();
  const timer = setTimeout(() => {
    expired = true;
    deadline.reject(new HttpError('DEPENDENCY_UNAVAILABLE'));
  }, acquire);
  try {
    const operation = connection.transaction(async (transaction) => {
      clearTimeout(timer);
      if (expired) throw new HttpError('DEPENDENCY_UNAVAILABLE');
      const sql = createBudget(
        undefined,
        undefined,
        request.require(limits.sql),
      );
      const adjust = async () => {
        const remaining = Math.min(request.require(), sql.require());
        await connection.query(
          "SELECT set_config('lock_timeout',$1,true), set_config('statement_timeout',$2,true)",
          {
            transaction,
            bind: [String(Math.min(remaining, limits.lock)), String(remaining)],
          },
        );
        request.require();
        sql.require();
      };
      const query = async (statement, bind = []) => {
        await adjust();
        const [rows] = await connection.query(statement, { bind, transaction });
        return rows;
      };
      const result = await work(query);
      await adjust();
      commit = write;
      if (write) onCommit?.();
      return result;
    });
    return await Promise.race([operation, deadline.promise]);
  } catch (error) {
    const code = error.original?.code;
    // 40003 no confirma el aborto de la transacción.
    const aborted = /^(?:23[0-9A-Z]{3}|4000[012]|40P01|P0001)$/.test(
      code ?? '',
    );
    if (commit && !aborted) throw new HttpError('RESULT_UNKNOWN');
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
