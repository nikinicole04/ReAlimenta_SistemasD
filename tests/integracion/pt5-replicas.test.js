'use strict';
// PT-5: se apaga una réplica de la API durante una carga; la tasa de error queda por debajo del 1 %.
// El cliente reproduce lo que hace NGINX (proxy_next_upstream): ante un error de conexión prueba la otra réplica.
// Como cada registro lleva Idempotency-Key, reintentar en otra réplica nunca duplica un lote.
const test = require('node:test');
const assert = require('node:assert');
const { crearEntorno } = require('./entorno');

test('PT-5: error < 1 % al perder una réplica de la API', { timeout: 120000 }, async () => {
  const e = await crearEntorno('pt5');
  try {
    e.iniciar('api2', 'api', { PORT: String(e.puertoApi2), NODE_NAME: 'api-2' });
    await e.listo(e.puertoApi2);
    const replicas = [`http://localhost:${e.puertoApi}`, `http://localhost:${e.puertoApi2}`];
    const tk = await e.token();
    let siguiente = 0;
    async function registrar(i) {
      const cuerpo = JSON.stringify({ categoria: 'abarrotes', kg: 1, venceEn: new Date(Date.now() + 86400e3).toISOString(), apto: true, fechaVisible: true });
      const inicio = siguiente++ % 2;
      for (let k = 0; k < replicas.length; k++) {
        const url = replicas[(inicio + k) % replicas.length];
        try {
          const r = await fetch(`${url}/api/v1/lotes`, { method: 'POST', headers: { authorization: `Bearer ${tk}`, 'content-type': 'application/json', 'idempotency-key': `pt5-${i}` }, body: cuerpo, signal: AbortSignal.timeout(3000) });
          if (r.status < 500) return r.status;
        } catch { /* conexión rechazada o cortada: siguiente réplica */ }
      }
      return 0;
    }
    const estados = [];
    for (let lote = 0; lote < 30; lote++) {
      if (lote === 10) e.detener('api', 'SIGKILL'); // caída abrupta a mitad de la carga
      estados.push(...await Promise.all(Array.from({ length: 10 }, (_, j) => registrar(lote * 10 + j))));
    }
    const errores = estados.filter(s => s !== 201).length;
    assert.ok(errores / estados.length < 0.01, `tasa de error ${errores}/${estados.length}`);
    const { rows: [l] } = await e.pool.query('SELECT count(*)::int n FROM lotes');
    assert.strictEqual(l.n, 300, 'ningún lote duplicado ni perdido');
  } finally { await e.cerrar(); }
});
