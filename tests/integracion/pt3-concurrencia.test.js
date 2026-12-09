'use strict';
// PT-3: 1.000 pares de aceptaciones simultáneas del mismo lote; ningún lote queda con dos fundaciones (R6).
const test = require('node:test');
const assert = require('node:assert');
const { crearEntorno } = require('./entorno');

test('PT-3: 1.000 pares concurrentes, 0 dobles asignaciones', { timeout: 120000 }, async () => {
  const e = await crearEntorno('pt3');
  try {
    const { rows: fs } = await e.pool.query('SELECT id FROM fundaciones ORDER BY nombre LIMIT 2');
    const { rows: [local] } = await e.pool.query('SELECT id FROM locales LIMIT 1');
    const { uuidv7 } = require('@realimenta/common');
    const ids = Array.from({ length: 1000 }, uuidv7);
    await e.pool.query(
      `INSERT INTO lotes (id, local_id, categoria, kg, vence_en, apto, fecha_visible, estado)
       SELECT unnest($1::uuid[]), $2, 'abarrotes', 1, now() + interval '1 day', true, true, 'ofertado'`, [ids, local.id]);
    // Misma sentencia que usa el asignador
    const asignar = (lote, fund) => e.pool.query(
      `UPDATE lotes SET fundacion_id = $2, estado = 'asignado', asignado_en = now(), version = version + 1
        WHERE id = $1 AND fundacion_id IS NULL AND estado = 'ofertado' RETURNING id`, [lote, fund]);
    let ganadores = 0;
    for (let i = 0; i < ids.length; i += 50) {
      const lote = ids.slice(i, i + 50);
      const r = await Promise.all(lote.flatMap(id => [asignar(id, fs[0].id), asignar(id, fs[1].id)]));
      ganadores += r.reduce((s, x) => s + x.rowCount, 0);
    }
    assert.strictEqual(ganadores, 1000, 'exactamente un ganador por lote');
    const { rows: [v] } = await e.pool.query(`SELECT count(*)::int n FROM lotes WHERE version <> 2`);
    assert.strictEqual(v.n, 0, 'cada lote se actualizó una sola vez');
  } finally { await e.cerrar(); }
});
