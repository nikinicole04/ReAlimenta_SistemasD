#!/bin/sh
# Crea los secretos de Docker Swarm (se guardan cifrados en el registro Raft de los managers).
# Los valores se piden por teclado o se generan; nunca se escriben en el repositorio.
set -e
generar() { head -c 32 /dev/urandom | base64 | tr -d '=+/' ; }
crear() { printf '%s' "$2" | docker secret create "$1" - >/dev/null && echo "secreto $1 creado"; }
crear jwt_secret "$(generar)"
crear erlang_cookie "$(generar)"
crear pg_superusuario "$(generar)"
crear pg_replicacion "$(generar)"
APP=$(generar); crear pg_app "$APP"
crear db_url "postgres://realimenta:${APP}@postgres-primary:5432/realimenta?sslmode=verify-full"
printf 'Token de WhatsApp Cloud API: '; read -r T; crear whatsapp_token "$T"
printf 'App secret de Meta: '; read -r S; crear whatsapp_app_secret "$S"
echo "Falta: amqp_url, rabbitmq_definiciones, tls_cert, tls_key y ca_cert (emitidos por la CA interna, p. ej. step-ca)."
