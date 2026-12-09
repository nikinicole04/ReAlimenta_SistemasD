'use strict';
// Emisor: único servicio que conoce a Meta. Aísla sus límites de envío del resto del sistema.
// Patrones: timeout, token bucket, circuit breaker y reintento diferido por colas con TTL (sección 4.5).
const {
  config, crearLogger, crearPool, conectar, publicar, CircuitBreaker, TokenBucket, conTimeout,
} = require('@realimenta/common');
const { aGraphApi, esPermanente } = require('./mensajes');

const log = crearLogger('emisor');
const NIVELES = ['reintento.10s', 'reintento.1m', 'reintento.10m'];
const breaker = new CircuitBreaker({ umbral: 0.5, ventana: 20, minimo: 10, esperaMs: 30000, pruebas: 3 });
const bucket = new TokenBucket({ capacidad: config.whatsapp.tasaPorSegundo, tasaPorSegundo: config.whatsapp.tasaPorSegundo });
const dormir = (ms) => new Promise(r => setTimeout(r, ms));

async function enviarAMeta(cuerpo) {
  const ctl = new AbortController();
  const url = `${config.whatsapp.apiUrl}/${config.whatsapp.phoneNumberId}/messages`;
  const r = await conTimeout(fetch(url, {
    method: 'POST', signal: ctl.signal,
    headers: { authorization: `Bearer ${config.whatsapp.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(cuerpo),
  }), 5000).catch((e) => { ctl.abort(); throw e; });
  const datos = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`Meta respondió ${r.status}`), { status: r.status, datos });
  return datos.messages?.[0]?.id;
}

async function main() {
  const pool = crearPool({ max: 5, nombre: 'emisor' });
  const { canal } = await conectar(log);
  await canal.prefetch(5); // contrapresión: no más de 5 envíos en curso por réplica
  await canal.consume('whatsapp.salida', async (msg) => {
    if (!msg) return;
    const id = msg.properties.messageId;
    const m = JSON.parse(msg.content.toString());
    const intento = Number(msg.properties.headers?.['x-intento'] || 0);
    try {
      // Idempotencia: un mensaje ya confirmado por Meta no se reenvía
      const { rows: [previo] } = await pool.query('SELECT estado FROM envios WHERE mensaje_id = $1', [id]);
      if (previo?.estado === 'enviado') return canal.ack(msg);

      if (!breaker.puedeLlamar()) throw Object.assign(new Error('circuito abierto'), { status: 503 });
      for (let espera = bucket.tomar(); espera > 0; espera = bucket.tomar()) await dormir(espera);

      const wamid = await enviarAMeta(aGraphApi(m));
      breaker.exito();
      await pool.query(
        `INSERT INTO envios (mensaje_id, destino, tipo, wamid, estado, intentos) VALUES ($1,$2,$3,$4,'enviado',$5)
         ON CONFLICT (mensaje_id) DO UPDATE SET wamid = $4, estado = 'enviado', intentos = $5, actualizado_en = now()`,
        [id, m.destino, m.tipo, wamid, intento + 1]);
      canal.ack(msg);
    } catch (e) {
      if (e.status && esPermanente(e.status)) {
        log.error({ id, status: e.status }, 'error permanente de Meta; a fallidos');
        await publicar(canal, 'fallido', { origen: 'whatsapp.salida', error: e.message, mensaje: m }, { headers: { 'x-mensaje-id': id } });
        return canal.ack(msg);
      }
      if (e.message !== 'circuito abierto') breaker.fallo();
      const nivel = NIVELES[intento];
      try {
        if (nivel) {
          log.warn({ id, intento, nivel, err: e.message }, 'error transitorio; reintento diferido');
          await publicar(canal, nivel, m, { messageId: id, headers: { 'x-intento': intento + 1 } });
        } else {
          log.error({ id }, 'reintentos agotados; a fallidos (parking lot)');
          await publicar(canal, 'fallido', { origen: 'whatsapp.salida', error: e.message, mensaje: m }, { headers: { 'x-mensaje-id': id } });
        }
        await pool.query(
          `INSERT INTO envios (mensaje_id, destino, tipo, estado, intentos) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (mensaje_id) DO UPDATE SET estado = $4, intentos = $5, actualizado_en = now()`,
          [id, m.destino, m.tipo, nivel ? 'reintentando' : 'fallido', intento + 1]).catch(() => {});
        canal.ack(msg);
      } catch (e2) {
        log.error({ err: e2.message }, 'no se pudo diferir; se reencola');
        canal.nack(msg, false, true);
      }
    }
  }, { noAck: false });
  log.info('emisor listo');
  const salir = async () => { await canal.close().catch(() => {}); await pool.end(); process.exit(0); };
  process.on('SIGTERM', salir); process.on('SIGINT', salir);
}

if (require.main === module) main().catch((e) => { log.fatal({ err: e.message }, 'no se pudo iniciar'); process.exit(1); });
