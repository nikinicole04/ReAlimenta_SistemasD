'use strict';
// PT-1: se apaga el asignador y llegan 50 respuestas; al volver se procesan 50 de 50.
const test = require('node:test');
const assert = require('node:assert');
const { crearEntorno } = require('./entorno');

test('PT-1: ninguna respuesta se pierde con el asignador caído', { timeout: 120000 }, async () => {
  const e = await crearEntorno('pt1', { VENTANA_LARGA_MS: '600000' });
  try {
    const tk = await e.token();
    for (let i = 0; i < 50; i++) assert.strictEqual((await e.registrarLote(tk)).status, 201);
    const ofertas = await e.esperar(async () => { const m = (await e.mensajes()).filter(x => x.botones.length); return m.length === 50 && m; }, { mensaje: '50 ofertas' });

    await e.detener('asignador'); // caída abrupta
    const respuestas = await Promise.all(ofertas.map(o => e.pulsar(o.para, o.botones[0].payload)));
    assert.ok(respuestas.every(r => r.status === 200), 'el webhook acusa aunque el asignador esté caído');
    await e.dormir(1500);
    const { rows: [antes] } = await e.pool.query(`SELECT count(*)::int n FROM lotes WHERE estado = 'asignado'`);
    assert.strictEqual(antes.n, 0, 'nada se procesa mientras el asignador está caído');

    e.iniciar('asignador', 'asignador');
    const n = await e.esperar(async () => { const { rows: [r] } = await e.pool.query(`SELECT count(*)::int n FROM lotes WHERE estado = 'asignado'`); return r.n === 50 && r.n; }, { timeout: 30000, mensaje: '50 asignaciones' });
    assert.strictEqual(n, 50);
  } finally { await e.cerrar(); }
});
