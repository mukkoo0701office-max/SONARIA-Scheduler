#!/bin/sh
# supabase/migrations の SQL を、手元の PostgreSQL（使い捨てのデータベース）で確かめる
# 使い方: sh scripts/test-sql.sh   （PostgreSQL 14 以上の initdb / pg_ctl / psql が必要）
# Supabase の auth.uid() は、テストでは設定値 test.uid を返す関数で代用する
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
[ -n "$BIN" ] || BIN=$(dirname "$(command -v initdb)")
TMP=$(mktemp -d)
PORT=${PG_PORT:-55432}
cleanup() { "$BIN/pg_ctl" -D "$TMP/data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT
"$BIN/initdb" -D "$TMP/data" -U postgres -A trust >/dev/null
"$BIN/pg_ctl" -D "$TMP/data" -o "-p $PORT -k $TMP -c listen_addresses=''" -l "$TMP/log" start >/dev/null
PSQL="$BIN/psql -h $TMP -p $PORT -U postgres -d postgres -v ON_ERROR_STOP=1 -q"
$PSQL -c "create schema auth; create function auth.uid() returns uuid language sql stable as \$\$ select nullif(current_setting('test.uid', true), '')::uuid \$\$;"
for f in "$ROOT"/supabase/migrations/*.sql; do $PSQL -f "$f"; done
# マイグレーションは2回流しても壊れない（やり直しに強い）こと
for f in "$ROOT"/supabase/migrations/*.sql; do $PSQL -f "$f"; done
for f in "$ROOT"/supabase/tests/*.sql; do $PSQL -f "$f"; done
