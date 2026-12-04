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

case "$1" in
  bootstrap)
    admin -d postgres -f /opt/g02/postgres/bootstrap.sql
    for owner in identity catalog ticketing; do
      admin -d "${owner}_db" -v migrator="${owner}_migrator" -v runtime="${owner}_runtime" \
        -f /opt/g02/postgres/ownership.sql
    done
    ;;
  migrate)
    for owner in identity catalog ticketing; do
      select_role "$owner" migrator
      for path in /opt/g02/migrations/"$owner"/[0-9]*.sql; do
        [ -f "$path" ] || { echo 'Falta una migración piloto.' >&2; exit 2; }
        psql_tcp -d "${owner}_db" -U "${owner}_migrator" \
          -v migration_name="${path##*/}" -v migration_file="$path" \
          -f /opt/g02/postgres/migrate.sql
      done
    done
    ;;
  admin) admin -d "$2" ;;
  role)
    select_role "$2" "$3"
    psql_tcp -U "$2_$3" -d "$4"
    ;;
  *) echo 'Operación PostgreSQL G02 no reconocida.' >&2; exit 2 ;;
esac
