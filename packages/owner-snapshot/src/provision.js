import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';

const columns = {
  catalog: 'id, revision, category, state, title, starts_at',
  ticketing: 'id, customer_id, event_id, confirmed_at',
};
const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');

export async function provisionSnapshot(admin, owner, password) {
  if (
    !Object.hasOwn(columns, owner) ||
    !/^[A-Za-z0-9_-]{32,256}$/.test(password)
  )
    throw new Error('Configuración de exportación inválida.');
  const role = owner + '_snapshot';
  const cluster = new pg.Client({ ...admin, database: 'postgres' });
  await cluster.connect();
  let local;
  try {
    await cluster.query('SELECT pg_advisory_lock(720021002)');
    const {
      rows: [current],
    } = await cluster.query(
      `SELECT rolcanlogin AND rolconnlimit=1
      AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=p.oid) AS allowed
      FROM pg_roles p WHERE rolname=$1`,
      [role],
    );
    if (!current) {
      const {
        rows: [{ ddl }],
      } = await cluster.query(
        `SELECT format('CREATE ROLE %I LOGIN CONNECTION LIMIT 1 NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS PASSWORD %L', $1::text,$2::text) AS ddl`,
        [role, password],
      );
      await cluster.query(ddl);
    } else if (!current.allowed) {
      throw new Error('Rol de snapshot con privilegios incompatibles.');
    }
    await cluster.query(`ALTER ROLE ${role} SET temp_file_limit='64MB';
      GRANT CONNECT ON DATABASE ${owner}_db TO ${role}`);
    local = new pg.Client({ ...admin, database: owner + '_db' });
    await local.connect();
    await local.query(`BEGIN;
      ${schema.replaceAll(':"exporter"', role).replaceAll(':"runtime"', owner + '_runtime')}
      GRANT USAGE ON SCHEMA app TO ${role};
      GRANT SELECT (${columns[owner]}) ON app.${owner === 'catalog' ? 'event' : 'purchase'} TO ${role};
      ${owner === 'ticketing' ? 'CREATE INDEX IF NOT EXISTS snapshot_purchase_time ON app.purchase(confirmed_at,id);' : ''}
      COMMIT;`);
  } finally {
    try {
      await local?.end();
    } finally {
      await cluster.end();
    }
  }
}
