import { Sequelize } from 'sequelize';
import pg from 'pg';
import { HttpError } from '@ticketera/contracts/http';
import { limits } from '@ticketera/contracts/budget';

export function openWaitingDatabase({
  database = 'waiting_room_db',
  host,
  port,
  user,
  password,
  poolMax = 4,
}) {
  const runtime = user === 'waiting_room_runtime';
  return new Sequelize(database, user, password, {
    host,
    port,
    dialect: 'postgres',
    dialectModule: pg,
    logging: false,
    pool: {
      max: runtime ? poolMax : 1,
      min: 0,
      acquire: runtime ? limits.connect : 5000,
    },
    dialectOptions: runtime
      ? {
          connectionTimeoutMillis: limits.connect,
          statement_timeout: limits.sql,
          lock_timeout: limits.lock,
        }
      : {},
  });
}
export async function waitingUnit(
  connection,
  budget,
  work,
  onCommit,
  repair = false,
) {
  let committing = false;
  try {
    return await connection.transaction(async (transaction) => {
      const query = async (sql, bind = []) => {
        const available = budget.require(repair ? 250 : limits.sql);
        await connection.query(
          "SELECT set_config('lock_timeout',$1,true),set_config('statement_timeout',$2,true)",
          {
            transaction,
            bind: [String(Math.min(available, limits.lock)), String(available)],
          },
        );
        return (await connection.query(sql, { transaction, bind }))[0];
      };
      const result = await work(query);
      budget.require();
      committing = true;
      onCommit?.();
      return result;
    });
  } catch (error) {
    const code = error.original?.code ?? '';
    if (/^23/.test(code)) throw new HttpError('CONFLICT');
    if (committing && !/^40001$|^40P01$/.test(code))
      throw new HttpError('RESULT_UNKNOWN');
    if (
      /^(?:08|40|55P03|57014|57P01)/.test(code) ||
      /Connection|Timeout/.test(error.name)
    )
      throw new HttpError('DEPENDENCY_UNAVAILABLE');
    throw error;
  }
}
