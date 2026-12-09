'use strict';
// PT-4: 50 ofertas sin respuesta; todas pasan a la siguiente fundación al vencer el TTL (TTL + DLX, sin cron).
// El documento usa TTL de 30 s (criterio 30–35 s); aquí 10 s con la misma tolerancia de 5 s.
const test = require('node:test');
const assert = require('node:assert');
const { crearEntorno } = require('./entorno');
const TTL = 10000;

test('PT-4: 50 de 50 ofertas vencen dentro de [TTL, TTL + 5 s]', { timeout: 120000 }, async () => {
  const e = await crearEntorno('pt4', { VENTANA_LARGA_MS: String(TTL), VENTANA_CORTA_MS: '5000' });
  try {
    const tk = await e.token();
    for (let i = 0; i < 50; i++) await e.registrarLote(tk, { categoria: 'panaderia' });
    await e.esperar(async () => (await e.pool.query(`SELECT count(*)::int n FROM ofertas WHERE intento = 2`)).rows[0].n === 50, { timeout: 40000, mensaje: 'segundas ofertas' });
    const { rows } = await e.pool.query(
      `SELECT extract(epoch FROM resuelta_en - creada_en) * 1000 AS ms, estado FROM ofertas WHERE intento = 1`);
    assert.strictEqual(rows.length, 50);
    assert.ok(rows.every(r => r.estado === 'vencida'));
    const fuera = rows.filter(r => r.ms < TTL || r.ms > TTL + 5000);
    assert.strictEqual(fuera.length, 0, `vencimientos fuera de rango: ${fuera.map(r => Math.round(r.ms)).join(', ')}`);
    const { rows: [dist] } = await e.pool.query(
      `SELECT count(*)::int n FROM ofertas a JOIN ofertas b ON a.lote_id = b.lote_id AND a.intento = 1 AND b.intento = 2 WHERE a.fundacion_id = b.fundacion_id`);
    assert.strictEqual(dist.n, 0, 'la segunda oferta va a otra fundación');
  } finally { await e.cerrar(); }
});
