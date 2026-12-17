#!/bin/sh
set -eu

case "${RECOMMENDATIONS_REDIS_PASSWORD:-}" in
  ''|*[!A-Za-z0-9_-]*) exit 1 ;;
esac
[ "${#RECOMMENDATIONS_REDIS_PASSWORD}" -ge 32 ]
umask 077
acl=$(mktemp)
{
  printf '%s\n' 'user default off'
  printf 'user recommendations on >%s ~rc:* -@all +ping +get +set +eval +client|setinfo\n' "$RECOMMENDATIONS_REDIS_PASSWORD"
} > "$acl"
unset RECOMMENDATIONS_REDIS_PASSWORD
exec redis-server --aclfile "$acl" --protected-mode yes --save '' --appendonly no --maxmemory 96mb --maxmemory-policy noeviction
