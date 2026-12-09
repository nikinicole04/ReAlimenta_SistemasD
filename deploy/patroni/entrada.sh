#!/bin/sh
# Lee las claves desde Docker Secrets y arranca Patroni.
export PATRONI_SUPERUSER_PASSWORD="$(cat /run/secrets/pg_superusuario)"
export PATRONI_REPLICATION_PASSWORD="$(cat /run/secrets/pg_replicacion)"
export PATRONI_APP_PASSWORD="$(cat /run/secrets/pg_app)"
exec patroni /etc/patroni.yml
