import { randomUUID } from 'node:crypto';
import { clearTimeout, setTimeout } from 'node:timers';
import { DataTypes } from 'sequelize';
import { createBudget, limits } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';
import { adminAnchor, adminPage } from '@ticketera/contracts/admin';

async function bounded(connection, budget, work, write = false) {
  const requestBudget = budget ?? createBudget();
  const acquire = requestBudget.require(limits.connect);
  let commitStarted = false;
  let expired = false;
  const { promise: acquisitionTimeout, reject } = Promise.withResolvers();
  const timer = setTimeout(() => {
    expired = true;
    reject(new HttpError('DEPENDENCY_UNAVAILABLE'));
  }, acquire);
  try {
    const unit = connection.transaction(async (transaction) => {
      clearTimeout(timer);
      // Sequelize puede conceder la conexión después de vencer la espera local.
      if (expired) throw new HttpError('DEPENDENCY_UNAVAILABLE');
      const sql = createBudget(
        undefined,
        undefined,
        requestBudget.require(limits.sql),
      );
      async function next() {
        const statement = Math.min(
          requestBudget.require(limits.sql),
          sql.require(),
        );
        await connection.query(
          "SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true)",
          {
            transaction,
            bind: [String(Math.min(statement, limits.lock)), String(statement)],
          },
        );
        sql.require();
        requestBudget.require();
        return { transaction };
      }
      const result = await work(next);
      await next();
      commitStarted = write;
      return result;
    });
    return await Promise.race([unit, acquisitionTimeout]);
  } catch (error) {
    if (commitStarted) throw new HttpError('RESULT_UNKNOWN');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function createUsers(connection) {
  const User = connection.define(
    'IdentityUser',
    {
      id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
      email: { type: DataTypes.STRING(254), allowNull: false },
      passwordHash: {
        type: DataTypes.STRING(60),
        field: 'password_hash',
        allowNull: false,
      },
      role: { type: DataTypes.STRING(16), allowNull: false },
      enabled: {
        type: DataTypes.BOOLEAN,
        defaultValue: true,
        allowNull: false,
      },
      authVersion: {
        type: DataTypes.BIGINT,
        field: 'auth_version',
        defaultValue: '1',
        allowNull: false,
      },
    },
    { tableName: 'users', schema: 'app', underscored: true },
  );

  const privileges = ['id', 'role', 'enabled', 'authVersion'];
  return {
    adminList: ({ limit, cursor }, actor, budget) =>
      bounded(connection, budget, async (next) => {
        const scope = ['users', actor.id];
        const anchor = adminAnchor(cursor, ...scope);
        const [rows] = await connection.query(
          'SELECT id,role,enabled FROM app.users WHERE ($1::uuid IS NULL OR (created_at,id)>(SELECT created_at,id FROM app.users WHERE id=$1)) ORDER BY created_at,id LIMIT $2',
          { ...(await next()), bind: [anchor, Number(limit) + 1] },
        );
        return adminPage(rows, Number(limit), ...scope);
      }),
    authenticate: () => User.findOne({ attributes: ['id'] }),
    byEmail: (email, budget) =>
      bounded(connection, budget, async (next) =>
        User.findOne({ where: { email }, ...(await next()) }),
      ),
    current: (id, budget) =>
      bounded(connection, budget, async (next) =>
        User.findByPk(id, { attributes: privileges, ...(await next()) }),
      ),
    register: (values, budget) =>
      bounded(
        connection,
        budget,
        async (next) =>
          User.create({ ...values, id: randomUUID() }, await next()),
        true,
      ),
    seed: (useCase) =>
      connection.transaction(async (transaction) => {
        await connection.query('SELECT pg_advisory_xact_lock(710024004)', {
          transaction,
        });
        const options = { transaction, lock: transaction.LOCK.UPDATE };
        return useCase({
          byEmail: (email) => User.findOne({ where: { email }, ...options }),
          initialAdmin: () =>
            User.findOne({ where: { role: 'ADMIN' }, ...options }),
          insert: (values) =>
            User.create({ ...values, id: randomUUID() }, { transaction }),
        });
      }),
    updateRole: (id, change, budget) =>
      bounded(
        connection,
        budget,
        async (next) => {
          const { transaction } = await next();
          const user = await User.findByPk(id, {
            attributes: privileges,
            transaction,
            lock: transaction.LOCK.UPDATE,
          });
          const values = change(user);
          if (values) await user.update(values, await next());
          return user;
        },
        true,
      ),
  };
}
