import pg from 'pg';

const roles = [
  'recommendations_migrator',
  'recommendations_runtime',
  'recommendations_rank',
];

export async function provisionRecommendations(admin, passwords) {
  if (
    passwords.length !== roles.length ||
    new Set(passwords).size !== roles.length ||
    passwords.some(
      (password) => typeof password !== 'string' || password.length < 32,
    )
  )
    throw new TypeError('Credenciales de provisión inválidas.');
  const { Client } = pg;
  const maintenance = new Client({ ...admin, database: 'postgres' });
  await maintenance.connect();
  let owner;
  try {
    await maintenance.query('SELECT pg_advisory_lock(710024001)');
    for (const [index, role] of roles.entries()) {
      const {
        rows: [current],
      } = await maintenance.query(
        `SELECT rolconnlimit, rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
             AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = roles.oid) AS restricted
         FROM pg_roles AS roles WHERE rolname = $1`,
        [role],
      );
      if (current === undefined) {
        const {
          rows: [{ ddl }],
        } = await maintenance.query(
          `SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT %s PASSWORD %L', $1::text, $3::int, $2::text) AS ddl`,
          [role, passwords[index], role === 'recommendations_rank' ? 8 : -1],
        );
        await maintenance.query(ddl);
      } else if (
        !current.restricted ||
        (role === 'recommendations_rank' && current.rolconnlimit !== 8)
      ) {
        throw new Error(
          'Los privilegios del rol existente no corresponden a Recommendations.',
        );
      }
    }
    const { rowCount } = await maintenance.query(
      "SELECT FROM pg_database WHERE datname = 'recommendations_db'",
    );
    if (!rowCount)
      await maintenance.query(
        'CREATE DATABASE recommendations_db ALLOW_CONNECTIONS false',
      );
    await maintenance.query(`
      REVOKE ALL ON DATABASE recommendations_db FROM PUBLIC;
      GRANT CONNECT ON DATABASE recommendations_db TO recommendations_migrator, recommendations_runtime, recommendations_rank;
      ALTER DATABASE recommendations_db ALLOW_CONNECTIONS true;
    `);
    owner = new Client({ ...admin, database: 'recommendations_db' });
    await owner.connect();
    await owner.query(`
      BEGIN;
      REVOKE ALL ON SCHEMA public FROM PUBLIC;
      CREATE SCHEMA IF NOT EXISTS app AUTHORIZATION recommendations_migrator;
      CREATE SCHEMA IF NOT EXISTS migration AUTHORIZATION recommendations_migrator;
      REVOKE ALL ON SCHEMA app, migration FROM PUBLIC;
      GRANT USAGE ON SCHEMA app TO recommendations_runtime, recommendations_rank;
      SET LOCAL ROLE recommendations_migrator;
      ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
      CREATE TABLE IF NOT EXISTS migration."SequelizeMeta" (name text PRIMARY KEY);
      COMMIT;
    `);
  } finally {
    try {
      await owner?.end();
    } finally {
      await maintenance.end();
    }
  }
}
