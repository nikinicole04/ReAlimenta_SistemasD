'use strict';
const amqp = require('amqplib');
const config = require('./config');
const { RelojLamport } = require('./lamport');
const { retrocesoConJitter } = require('./resiliencia');
const { uuidv7 } = require('./uuid');

const EXCHANGE = 'realimenta';
const reloj = new RelojLamport();

// Topología declarativa (Figura 2 del documento de diseño).
// Colas quorum (Raft): 3 réplicas en el clúster, sobreviven a la caída de un nodo.
function topologia(r = config.reglas) {
  const quorum = { 'x-queue-type': 'quorum' };
  const sac = { ...quorum, 'x-single-active-consumer': true }; // consumidor activo único
  const espera = (ttl) => ({ ...quorum, 'x-message-ttl': ttl, 'x-dead-letter-exchange': EXCHANGE, 'x-dead-letter-routing-key': 'oferta.vencida' });
  const reintento = (ttl) => ({ ...quorum, 'x-message-ttl': ttl, 'x-dead-letter-exchange': EXCHANGE, 'x-dead-letter-routing-key': 'whatsapp.salida' });
  return [
    { cola: 'lote.registrado', clave: 'lote.registrado', args: sac },
    { cola: 'whatsapp.entrada', clave: 'whatsapp.entrada', args: { ...sac, 'x-max-length': 10000, 'x-overflow': 'reject-publish' } },
    { cola: 'ofertas.vencidas', clave: 'oferta.vencida', args: sac },
    { cola: 'whatsapp.salida', clave: 'whatsapp.salida', args: { ...quorum, 'x-max-length': 10000, 'x-overflow': 'reject-publish' } },
    // R3: el TTL de la cola es el reloj de la ventana; al vencer, el DLX la lleva a ofertas.vencidas (R4)
    { cola: 'ofertas.espera.20m', clave: 'oferta.espera.larga', args: espera(r.ventanaLargaMs) },
    { cola: 'ofertas.espera.5m', clave: 'oferta.espera.corta', args: espera(r.ventanaCortaMs) },
    { cola: 'jerarquia.compostaje', clave: 'lote.jerarquia', args: quorum },
    { cola: 'reintento.10s', clave: 'reintento.10s', args: reintento(10000) },
    { cola: 'reintento.1m', clave: 'reintento.1m', args: reintento(60000) },
    { cola: 'reintento.10m', clave: 'reintento.10m', args: reintento(600000) },
    { cola: 'fallidos', clave: 'fallido', args: quorum },
  ];
}

async function declarar(canal) {
  await canal.assertExchange(EXCHANGE, 'topic', { durable: true });
  for (const t of topologia()) {
    await canal.assertQueue(t.cola, { durable: true, arguments: t.args });
    await canal.bindQueue(t.cola, EXCHANGE, t.clave);
  }
}

/**
 * mTLS (sección 8.2): si hay certificados, el cliente se autentica con su certificado (mecanismo EXTERNAL)
 * y verifica el del broker. Rutas en AMQP_CA_FILE, AMQP_CERT_FILE y AMQP_KEY_FILE (Docker Secrets).
 */
function opcionesSocket(servicio) {
  const fs = require('node:fs');
  const o = { clientProperties: { connection_name: `${servicio}@${config.nodo}` } };
  const { AMQP_CA_FILE: ca, AMQP_CERT_FILE: cert, AMQP_KEY_FILE: key } = process.env;
  if (ca && cert && key) {
    Object.assign(o, { ca: [fs.readFileSync(ca)], cert: fs.readFileSync(cert), key: fs.readFileSync(key), credentials: amqp.credentials.external() });
  }
  return o;
}

/**
 * Conecta probando cada nodo de la lista (transparencia de ubicación y sin SPOF).
 * Si la conexión se pierde, el proceso termina y el orquestador lo reinicia.
 */
async function conectar(log, { intentos = 30 } = {}) {
  for (let i = 0; ; i++) {
    const url = config.amqpUrls[i % config.amqpUrls.length];
    try {
      const conexion = await amqp.connect(url, opcionesSocket(log.bindings().servicio));
      conexion.on('error', (e) => log.error({ err: e.message }, 'error de conexión AMQP'));
      conexion.on('close', () => { log.fatal('conexión AMQP cerrada; saliendo para que el orquestador reinicie'); process.exit(1); });
      const canal = await conexion.createConfirmChannel(); // publisher confirms
      await declarar(canal);
      log.info({ url: url.replace(/\/\/.*@/, '//***@') }, 'conectado a RabbitMQ');
      return { conexion, canal };
    } catch (e) {
      if (i + 1 >= intentos) throw e;
      const espera = retrocesoConJitter(i, { baseMs: 500, topeMs: 10000 });
      log.warn({ err: e.message, espera }, 'RabbitMQ no disponible, reintentando');
      await new Promise(r => setTimeout(r, espera));
    }
  }
}

/** Publica con confirmación del broker; resuelve solo cuando el mensaje es durable. */
function publicar(canal, clave, cuerpo, { messageId = uuidv7(), headers = {} } = {}) {
  const l = reloj.tick();
  const contenido = Buffer.from(JSON.stringify({ schemaVersion: 1, ...cuerpo }));
  return new Promise((resolve, reject) => {
    canal.publish(EXCHANGE, clave, contenido, {
      persistent: true, contentType: 'application/json', messageId, timestamp: Math.floor(Date.now() / 1000),
      headers: { 'x-lamport': l, 'x-nodo': config.nodo, ...headers },
    }, (err) => (err ? reject(Object.assign(new Error('nack del broker'), { code: 'ENACK' })) : resolve({ messageId, lamport: l })));
  });
}

/**
 * Consume con ack manual. El ack se envía después de que el manejador termina (tras el COMMIT).
 * Errores transitorios: nack con reencolado; errores permanentes: se envían a 'fallidos'.
 */
async function consumir(canal, cola, manejador, log, { prefetch = 10 } = {}) {
  await canal.prefetch(prefetch);
  await canal.consume(cola, async (msg) => {
    if (!msg) return;
    const lamport = reloj.recibir(msg.properties.headers?.['x-lamport']);
    let cuerpo;
    try { cuerpo = JSON.parse(msg.content.toString()); } catch {
      log.error({ cola }, 'mensaje mal formado; a fallidos');
      await publicar(canal, 'fallido', { cola, crudo: msg.content.toString() }).catch(() => {});
      return canal.ack(msg);
    }
    try {
      await manejador(cuerpo, { msg, lamport, messageId: msg.properties.messageId, redelivered: msg.fields.redelivered });
      canal.ack(msg);
    } catch (e) {
      if (e.permanente) {
        log.error({ cola, err: e.message }, 'error permanente; a fallidos');
        await publicar(canal, 'fallido', { cola, error: e.message, cuerpo }).catch(() => {});
        canal.ack(msg);
      } else {
        log.warn({ cola, err: e.message }, 'error transitorio; se reencola');
        setTimeout(() => canal.nack(msg, false, true), 1000);
      }
    }
  }, { noAck: false });
}

module.exports = { EXCHANGE, topologia, declarar, conectar, publicar, consumir, reloj };
