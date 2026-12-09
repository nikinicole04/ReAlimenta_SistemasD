-- ReAlimenta: esquema de datos (PostgreSQL 16)
-- Identificadores UUIDv7 inmutables (RFC 9562); nunca contienen direcciones de red.

CREATE TABLE IF NOT EXISTS locales (
  id            uuid PRIMARY KEY,
  nombre        text NOT NULL,
  telefono      text NOT NULL            -- WhatsApp del jefe de local para avisos
);

CREATE TABLE IF NOT EXISTS fundaciones (
  id                  uuid PRIMARY KEY,
  nombre              text NOT NULL,
  contacto_nombre     text NOT NULL,
  telefono            text NOT NULL UNIQUE, -- dato personal mínimo (LOPDP)
  personas_atendidas  integer NOT NULL CHECK (personas_atendidas >= 0),
  refrigeracion       boolean NOT NULL DEFAULT false,
  activa              boolean NOT NULL DEFAULT true,
  creada_en           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS usuarios (
  id            uuid PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  nombre        text NOT NULL,
  rol           text NOT NULL CHECK (rol IN ('admin', 'jefe_local', 'coordinador')),
  hash          text NOT NULL,
  local_id      uuid REFERENCES locales(id),
  fundacion_id  uuid REFERENCES fundaciones(id)
);

-- Necesidad semanal declarada por fundación y categoría (modelo por necesidad)
CREATE TABLE IF NOT EXISTS necesidades (
  fundacion_id  uuid NOT NULL REFERENCES fundaciones(id),
  semana        date NOT NULL,             -- lunes de la semana
  categoria     text NOT NULL CHECK (categoria IN ('panaderia', 'lacteos', 'frutas_verduras', 'carnes', 'abarrotes')),
  kg            numeric(10,2) NOT NULL CHECK (kg >= 0),
  version       integer NOT NULL DEFAULT 1, -- control optimista (HTTP 409 ante conflicto)
  actualizada_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (fundacion_id, semana, categoria)
);

CREATE TABLE IF NOT EXISTS lotes (
  id              uuid PRIMARY KEY,
  local_id        uuid NOT NULL REFERENCES locales(id),
  categoria       text NOT NULL CHECK (categoria IN ('panaderia', 'lacteos', 'frutas_verduras', 'carnes', 'abarrotes')),
  kg              numeric(10,2) NOT NULL CHECK (kg > 0),
  vence_en        timestamptz NOT NULL,
  apto            boolean NOT NULL CHECK (apto),          -- R1
  fecha_visible   boolean NOT NULL CHECK (fecha_visible), -- R1
  estado          text NOT NULL DEFAULT 'registrado'
                  CHECK (estado IN ('registrado', 'ofertado', 'asignado', 'retirado', 'jerarquia')),
  fundacion_id    uuid REFERENCES fundaciones(id),        -- R6: una sola fundación
  intentos        integer NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,             -- orden total de cambios por lote
  codigo_retiro   text,
  codigo_usado_en timestamptz,
  nivel_jerarquia text,
  registrado_en   timestamptz NOT NULL DEFAULT now(),
  asignado_en     timestamptz
);
CREATE INDEX IF NOT EXISTS lotes_estado ON lotes (estado, registrado_en DESC);

CREATE TABLE IF NOT EXISTS ofertas (
  id              uuid PRIMARY KEY,
  lote_id         uuid NOT NULL REFERENCES lotes(id),
  fundacion_id    uuid NOT NULL REFERENCES fundaciones(id),
  intento         integer NOT NULL,
  con_necesidad   boolean NOT NULL,          -- para el indicador de ajuste a la necesidad
  estado          text NOT NULL DEFAULT 'pendiente'
                  CHECK (estado IN ('pendiente', 'aceptada', 'rechazada', 'vencida', 'perdida')),
  ventana_ms      integer NOT NULL,
  creada_en       timestamptz NOT NULL DEFAULT now(),
  resuelta_en     timestamptz,
  UNIQUE (lote_id, intento)
);

-- Idempotencia (sección 4.3)
CREATE TABLE IF NOT EXISTS webhook_eventos (
  wamid        text PRIMARY KEY,               -- identificador único asignado por Meta
  recibido_en  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS idempotency_keys (
  clave         text PRIMARY KEY,
  hash_peticion text NOT NULL,
  codigo        integer NOT NULL,
  respuesta     jsonb NOT NULL,
  creada_en     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS envios (
  mensaje_id   uuid PRIMARY KEY,               -- = messageId AMQP = id del outbox
  destino      text NOT NULL,
  tipo         text NOT NULL,
  wamid        text,
  estado       text NOT NULL,
  intentos     integer NOT NULL DEFAULT 0,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

-- Transactional outbox
CREATE TABLE IF NOT EXISTS outbox (
  id            uuid PRIMARY KEY,
  clave         text NOT NULL,
  cuerpo        jsonb NOT NULL,
  creado_en     timestamptz NOT NULL DEFAULT clock_timestamp(),
  publicado_en  timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pendiente ON outbox (creado_en) WHERE publicado_en IS NULL;

-- Acta de retiro: evidencia legal (art. 18). RPO 0 con replicación síncrona.
CREATE TABLE IF NOT EXISTS actas (
  id           uuid PRIMARY KEY,
  lote_id      uuid NOT NULL UNIQUE REFERENCES lotes(id),
  fundacion_id uuid NOT NULL REFERENCES fundaciones(id),
  kg           numeric(10,2) NOT NULL,
  hlc          text NOT NULL,          -- reloj lógico híbrido (hora legible + causalidad)
  lamport      bigint NOT NULL,
  nodo         text NOT NULL,
  creada_en    timestamptz NOT NULL DEFAULT now()
);

-- Indicadores (sección 10 del Anexo A). Lectura eventual: se pueden servir desde la réplica.
CREATE OR REPLACE VIEW v_indicadores AS
SELECT
  coalesce(sum(kg), 0)                                                        AS kg_registrados,
  coalesce(sum(kg) FILTER (WHERE estado = 'retirado'), 0)                     AS kg_retirados,
  coalesce(sum(kg) FILTER (WHERE estado IN ('asignado', 'retirado')), 0)      AS kg_asignados,
  coalesce(sum(kg) FILTER (WHERE estado = 'jerarquia'), 0)                    AS kg_jerarquia,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM asignado_en - registrado_en) / 60)
    FILTER (WHERE asignado_en IS NOT NULL)                                    AS mediana_min_asignacion,
  count(*) FILTER (WHERE fundacion_id IS NOT NULL)                            AS lotes_asignados
FROM lotes;
