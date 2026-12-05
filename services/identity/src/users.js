import { randomUUID } from 'node:crypto';
import { DataTypes } from 'sequelize';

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
    authenticate: () => User.findOne({ attributes: ['id'] }),
    byEmail: (email, options) => User.findOne({ where: { email }, ...options }),
    current: (id) => User.findByPk(id, { attributes: privileges }),
    insert: (values, options) =>
      User.create({ ...values, id: randomUUID() }, options),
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
    updateRole: (id, change) =>
      connection.transaction(async (transaction) => {
        const user = await User.findByPk(id, {
          attributes: privileges,
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        const values = change(user);
        if (values) await user.update(values, { transaction });
        return user;
      }),
  };
}
