#!/bin/sh
set -eu

psql_tcp() {
  psql -X -w -h 127.0.0.1 -v ON_ERROR_STOP=1 -Aqt "$@"
}

admin() {
  PGPASSWORD="$POSTGRES_PASSWORD" psql_tcp -U "$POSTGRES_USER" "$@"
}

select_role() {
  case "$1:$2" in
    identity:migrator) PGPASSWORD=$IDENTITY_MIGRATION_PASSWORD ;;
    identity:runtime) PGPASSWORD=$IDENTITY_RUNTIME_PASSWORD ;;
    catalog:migrator) PGPASSWORD=$CATALOG_MIGRATION_PASSWORD ;;
    catalog:runtime) PGPASSWORD=$CATALOG_RUNTIME_PASSWORD ;;
    ticketing:migrator) PGPASSWORD=$TICKETING_MIGRATION_PASSWORD ;;
    ticketing:runtime) PGPASSWORD=$TICKETING_RUNTIME_PASSWORD ;;
    *) echo 'Rol G02 no reconocido.' >&2; exit 2 ;;
  esac
  export PGPASSWORD
}

apply_migration() {
  migration_owner=$1
  migration_name=$2
  migration_path=$3
  shift 3
  psql_tcp -d "${migration_owner}_db" -U "${migration_owner}_migrator" \
    -v migration_name="$migration_name" -v migration_file="$migration_path" \
    -f /opt/g02/postgres/migrate.sql "$@"
}

case "$1" in
  bootstrap)
    admin -d postgres -f /opt/g02/postgres/bootstrap.sql
    for owner in identity catalog ticketing; do
      admin -d "${owner}_db" -v migrator="${owner}_migrator" -v runtime="${owner}_runtime" \
        -f /opt/g02/postgres/ownership.sql
    done
    if [ -n "${WAITING_ROOM_MIGRATION_PASSWORD:-}" ] && [ -n "${WAITING_ROOM_RUNTIME_PASSWORD:-}" ]; then
      admin -d postgres -f /opt/g02/postgres/waiting-room.sql
      admin -d waiting_room_db -v migrator=waiting_room_migrator -v runtime=waiting_room_runtime -f /opt/g02/postgres/ownership.sql
      admin -d waiting_room_db -c 'CREATE TABLE IF NOT EXISTS migration."SequelizeMeta" (name text PRIMARY KEY); ALTER TABLE migration."SequelizeMeta" OWNER TO waiting_room_migrator;'
    fi
    ;;
  migrate)
    for owner in identity catalog ticketing; do
      select_role "$owner" migrator
      for path in /opt/g02/migrations/"$owner"/[0-9]*.sql; do
        [ -f "$path" ] || { echo 'Falta una migración piloto.' >&2; exit 2; }
        apply_migration "$owner" "${path##*/}" "$path"
      done
    done
    ;;
  migration-rollback-probe)
    case "$2" in
      failed|valid) ;;
      *) echo 'Fixture de migración G02 no reconocida.' >&2; exit 2 ;;
    esac
    case "$3" in
      ''|*[!a-f0-9]*) echo 'Identificador de prueba inválido.' >&2; exit 2 ;;
    esac
    [ "${#3}" -eq 24 ] || { echo 'Longitud de identificador inválida.' >&2; exit 2; }
    select_role identity migrator
    apply_migration identity "g02_rollback_${3}_${2}.sql" \
      "/opt/g02/postgres/fixtures/rollback-$2.sql" \
      -v probe_table="g02_rollback_$3" -v VERBOSITY=verbose
    ;;
  admin) admin -d "$2" ;;
  role)
    select_role "$2" "$3"
    psql_tcp -U "$2_$3" -d "$4"
    ;;
  *) echo 'Operación PostgreSQL G02 no reconocida.' >&2; exit 2 ;;
esac
