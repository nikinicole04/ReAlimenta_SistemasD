'use strict';
const { config, crearLogger, crearPool, conectar, Relay } = require('@realimenta/common');
const { crearApp } = require('./app');

const log = crearLogger('api');

async function main() {
  const pool = crearPool({ max: 10, nombre: 'api' }); // bulkhead: pool propio, separado del asignador
  const { canal } = await conectar(log);
  const relay = new Relay(pool, canal, log).iniciar();
  const servidor = crearApp({ pool, canal, relay, log }).listen(config.puerto, () => log.info({ puerto: config.puerto }, 'API escuchando'));
  servidor.requestTimeout = 3000; // RNF-04: ninguna petición pasa de 3 s
  const salir = () => servidor.close(async () => { relay.detener(); await canal.close().catch(() => {}); await pool.end(); process.exit(0); });
  process.on('SIGTERM', salir); process.on('SIGINT', salir);
}
main().catch((e) => { log.fatal({ err: e.message }, 'no se pudo iniciar'); process.exit(1); });
