# ReAlimenta

[![CI](https://github.com/nikinicole04/ReAlimenta_SistemasD/actions/workflows/ci.yml/badge.svg)](https://github.com/nikinicole04/ReAlimenta_SistemasD/actions/workflows/ci.yml)

Sistema distribuido orientado a mensajes que asigna los excedentes alimentarios de un supermercado a la fundación que **más los necesita**, con ofertas y aceptación por la API oficial de WhatsApp y coordinación asíncrona con RabbitMQ.

Proyecto integrador de **Sistemas Distribuidos**, Universidad de Las Américas (UDLA).
Equipo: José Jáuregui, Inti Matute, Isaiah Ontaneda, Kimberly Ramos y Nicole Yepez.

## Qué hace

1. El jefe de local registra un lote apto en el panel (R1: apto y con fecha visible).
2. El **asignador** lo ofrece por WhatsApp a la fundación con mayor necesidad pendiente de esa categoría (R2), sin pasar del 40 % semanal por fundación (R5).
3. La fundación tiene una ventana para aceptar (R3). Si no responde, la oferta vence en RabbitMQ (TTL + *dead-letter exchange*) y pasa a la siguiente fundación; tras 3 intentos va al siguiente nivel de la jerarquía legal (R4).
4. Al aceptar, una actualización atómica garantiza que el lote tenga una sola fundación (R6) y se envía un código de retiro de un solo uso.
5. Al retirar, el local ingresa el código y se genera el acta (evidencia legal, art. 18).

## Arquitectura

```mermaid
flowchart LR
  Panel[Panel Angular] -->|HTTPS + JWT| NGINX
  Meta[WhatsApp Cloud API] -->|webhook + HMAC| NGINX
  NGINX --> API[api-webhook x2]
  API -->|AMQP + confirms| RMQ[(RabbitMQ<br/>colas quorum)]
  RMQ --> ASIG[asignador x2<br/>consumidor activo único]
  ASIG -->|outbox| RMQ
  RMQ --> EMI[emisor x2<br/>token bucket + circuit breaker]
  EMI -->|Graph API| Meta
  API --> PG[(PostgreSQL<br/>Patroni + etcd)]
  ASIG --> PG
```

| Servicio | Carpeta | Responsabilidad |
| --- | --- | --- |
| api-webhook | `services/api` | REST del panel, webhook de Meta (verifica HMAC, publica y acusa), retiro y actas, indicadores |
| asignador | `services/asignador` | Reglas R2 a R6, ofertas, vencimientos y jerarquía legal |
| emisor | `services/emisor` | Único que habla con Meta: plantillas, límite de tasa, reintentos y circuit breaker |
| whatsapp-mock | `services/whatsapp-mock` | Simulador de la Cloud API para desarrollo y demostración |
| panel | `panel` | Angular 19: registro de lotes, necesidad semanal, indicadores |
| común | `common` | AMQP, outbox, relojes de Lamport e híbrido, resiliencia, UUIDv7, HMAC |

![Despliegue en tres nodos](docs/despliegue.png)

## Capturas

| Panel del jefe de local | Simulador de WhatsApp |
| --- | --- |
| ![Registro y retiro de lotes](docs/panel-lotes.png) | ![Oferta con botones](docs/simulador-whatsapp.png) |

![Indicadores](docs/panel-indicadores.png)

## Del documento de diseño al código

| Concepto (sección del documento) | Dónde está |
| --- | --- |
| Comunicación asíncrona y topología de colas (4.1) | `common/src/amqp.js` (`topologia()`) |
| Idempotencia con tokens únicos (4.3) | `Idempotency-Key` en `services/api/src/app.js`; `wamid` en `services/asignador/src/index.js`; `mensaje_id` en el emisor |
| Transactional outbox (4.3) | `common/src/outbox.js` |
| Semánticas de entrega (4.4) | Publisher confirms y ack manual en `common/src/amqp.js` |
| Timeout, reintento con jitter, circuit breaker, token bucket (4.5) | `common/src/resiliencia.js`, `services/emisor/src/index.js` |
| Reloj de Lamport y reloj lógico híbrido (5.1) | `common/src/lamport.js`, `common/src/hlc.js`; actas en la API |
| Elección de líder (5.2) | Colas con `x-single-active-consumer`; Patroni + etcd en `deploy/` |
| Consistencia y conflictos (5.3, 5.4) | `UPDATE … WHERE fundacion_id IS NULL RETURNING`; versión por lote; HTTP 409 en la necesidad |
| Nomenclatura y descubrimiento (6) | UUIDv7 (`common/src/uuid.js`); DNS de Swarm, `postgres-primary` con HAProxy (`deploy/haproxy`) |
| Zero Trust (8) | HMAC del webhook, JWT por rol, mTLS AMQP (`AMQP_*_FILE`), red overlay cifrada, Docker Secrets |
| Reglas R1 a R6 | `services/asignador/src/reglas.js` (funciones puras con pruebas) |

## Cómo ejecutarlo

### Opción 1: Docker Compose (recomendada)

```bash
docker compose up --build
```

- Panel: http://localhost:8080
- Simulador de WhatsApp (ver ofertas y pulsar Aceptar / Rechazar): http://localhost:4000
- RabbitMQ: http://localhost:15672 (realimenta / realimenta)

Usuarios de demostración (clave `realimenta2026`): `jefe@realimenta.ec` (registra lotes y retiros), `admin@realimenta.ec` (fundaciones, necesidad e indicadores), `coordinador@realimenta.ec`.

Para una demostración rápida de la cascada, acorte las ventanas: `VENTANA_LARGA_MS=60000 VENTANA_CORTA_MS=30000 docker compose up --build`.

### Opción 2: Node.js con PostgreSQL y RabbitMQ locales

Requiere Node.js 20+, PostgreSQL 16 y RabbitMQ 3.12+ con el plugin de administración.

```bash
npm install
cp .env.example .env            # ajustar DATABASE_URL y AMQP_URL
createdb realimenta
set -a; . ./.env; set +a
npm run db:init                 # esquema + datos de demostración (1 local, 4 fundaciones)
npm run dev:mock & npm run dev:api & npm run dev:asignador & npm run dev:emisor &
cd panel && npm install && npm start   # http://localhost:4200
```

### Producción: Docker Swarm de 3 nodos

`deploy/stack.yml` implementa la topología objetivo del documento: 3 managers, RabbitMQ en clúster con colas quorum, PostgreSQL primario + réplica síncrona con Patroni y etcd, 2 réplicas de cada servicio en nodos distintos, red overlay cifrada y secretos de Docker. Los pasos están al inicio del archivo.

Para usar WhatsApp real, configure `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID` y una plantilla aprobada llamada `oferta_lote` con tres variables de cuerpo y dos botones de respuesta rápida.

## Pruebas

```bash
npm test                    # 19 pruebas unitarias (reglas R2–R5, relojes, resiliencia, HMAC, UUIDv7)
npm run test:integracion    # PT-1 a PT-5 contra PostgreSQL y RabbitMQ reales
```

| Prueba | Criterio | Resultado |
| --- | --- | --- |
| PT-1 | Asignador apagado; llegan 50 respuestas | 50 de 50 procesadas al volver |
| PT-2 | 500 webhooks repetidos con el mismo `wamid` | 0 procesados dos veces; 1 solo código enviado |
| PT-3 | 1.000 pares de aceptaciones simultáneas | 0 lotes con dos fundaciones |
| PT-4 | 50 ofertas sin respuesta (TTL 10 s) | 50 de 50 pasan a otra fundación en [TTL, TTL + 5 s] |
| PT-5 | Se apaga una réplica de la API durante la carga | Error < 1 % y ningún lote duplicado |

Las pruebas de integración crean su propia base de datos y su propio *vhost*. Variables opcionales: `PG_ADMIN_URL` (por defecto `postgres://postgres@localhost:5432/postgres`), `RMQ_HOST` y `RMQ_CREDENCIALES`.

## Estructura

```
common/            Biblioteca compartida (AMQP, outbox, relojes, resiliencia)
services/          api, asignador, emisor, whatsapp-mock
panel/             Panel web en Angular
db/init.sql        Esquema de datos
scripts/db-init.js Esquema + datos de demostración
deploy/            Stack de Swarm, Patroni, RabbitMQ, HAProxy, NGINX
tests/             Unitarias e integración (PT-1 a PT-5)
```

## Licencia

MIT
