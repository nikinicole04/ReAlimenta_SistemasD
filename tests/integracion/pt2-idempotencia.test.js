'use strict';
// PT-2: 500 webhooks repetidos (mismo wamid) se procesan una sola vez.
const test = require('node:test');
const assert = require('node:assert');
const { crearEntorno } = require('./entorno');

test('PT-2: 500 webhooks duplicados, 0 procesados dos veces', { timeout: 120000 }, async () => {
  const e = await crearEntorno('pt2', { VENTANA_LARGA_MS: '600000' });
  try {
    const tk = await e.token();
    const { cuerpo: lote } = await e.registrarLote(tk, { categoria: 'frutas_verduras', kg: 15 });
    const oferta = await e.esperar(async () => (await e.mensajes()).find(m => m.botones.length), { mensaje: 'oferta' });
    const wamid = 'wamid.pt2-duplicado';
    const r = [];
    for (let i = 0; i < 10; i++) r.push(...await Promise.all(Array.from({ length: 50 }, () => e.pulsar(oferta.para, oferta.botones[0].payload, wamid))));
    assert.strictEqual(r.filter(x => x.status === 200).length, 500);

    await e.esperar(async () => (await e.pool.query('SELECT estado FROM lotes WHERE id = $1', [lote.id])).rows[0].estado === 'asignado', { mensaje: 'asignación' });
    await e.dormir(2000);
    const { rows: [ev] } = await e.pool.query('SELECT count(*)::int n FROM webhook_eventos WHERE wamid = $1', [wamid]);
    assert.strictEqual(ev.n, 1);
    const codigos = (await e.mensajes()).filter(m => m.para === oferta.para && m.texto.includes('Código de retiro'));
    assert.strictEqual(codigos.length, 1, 'un solo código de retiro enviado');
  } finally { await e.cerrar(); }
});

test('PT-2b: un registro de lote reintentado con la misma Idempotency-Key crea un solo lote', { timeout: 60000 }, async () => {
  const e = await crearEntorno('pt2b');
  try {
    const tk = await e.token();
    const cuerpo = JSON.stringify({ categoria: 'panaderia', kg: 4, venceEn: new Date(Date.now() + 86400e3).toISOString(), apto: true, fechaVisible: true });
    const r = await Promise.all(Array.from({ length: 20 }, () => fetch(`${e.base}/api/v1/lotes`, { method: 'POST', headers: { authorization: `Bearer ${tk}`, 'content-type': 'application/json', 'idempotency-key': 'misma-clave' }, body: cuerpo })));
    assert.ok(r.every(x => [201, 409].includes(x.status)));
    const { rows: [l] } = await e.pool.query('SELECT count(*)::int n FROM lotes');
    assert.strictEqual(l.n, 1);
  } finally { await e.cerrar(); }
});
