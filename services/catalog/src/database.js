import { Sequelize } from 'sequelize';
import pg from 'pg';
import { limits } from '@ticketera/contracts/budget';

export function openCatalogDatabase({
  database = 'catalog_db',
  host,
  port,
  user,
  password,
}) {
  const runtime = user === 'catalog_runtime';
  return new Sequelize(database, user, password, {
    host,
    port,
    dialect: 'postgres',
    dialectModule: pg,
    logging: false,
    pool: {
      max: user === 'catalog_snapshot' ? 1 : 8,
      min: 0,
      acquire: runtime ? limits.connect : 5000,
    },
    dialectOptions: runtime
      ? {
          connectionTimeoutMillis: limits.connect,
          statement_timeout: limits.sql,
          lock_timeout: limits.lock,
        }
      : { connectionTimeoutMillis: 3000 },
  });
}
