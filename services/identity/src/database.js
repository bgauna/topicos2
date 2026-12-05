import { Sequelize } from 'sequelize';
import pg from 'pg';

export function openDatabase({
  database = 'identity_db',
  host,
  port,
  user,
  password,
}) {
  return new Sequelize(database, user, password, {
    host,
    port,
    dialect: 'postgres',
    dialectModule: pg,
    logging: false,
    pool: { max: 8, min: 0, acquire: 5000 },
    dialectOptions: { connectionTimeoutMillis: 3000 },
  });
}
