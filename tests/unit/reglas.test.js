'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { elegirFundacion, elegirVentana, nivelJerarquia, leerRespuesta, codigoRetiro } = require('../../services/asignador/src/reglas');

const f = (id, pendiente, personas, recibidosSemana = 0, refrigeracion = true) => ({ id, pendiente, personas, recibidosSemana, refrigeracion });

test('R2: se elige la mayor necesidad pendiente', () => {
  const r = elegirFundacion({ lote: { categoria: 'abarrotes', kg: 5 }, candidatos: [f('a', 10, 50), f('b', 30, 20), f('c', 20, 90)] });
  assert.deepStrictEqual(r, { fundacionId: 'b', conNecesidad: true });
});

test('R2: en empate gana la que atiende a más personas', () => {
  const r = elegirFundacion({ lote: { categoria: 'abarrotes', kg: 5 }, candidatos: [f('a', 30, 50), f('b', 30, 120)] });
  assert.strictEqual(r.fundacionId, 'b');
});

test('Lácteos y carnes solo van a fundaciones con refrigeración', () => {
  const r = elegirFundacion({ lote: { categoria: 'lacteos', kg: 5 }, candidatos: [f('a', 50, 50, 0, false), f('b', 10, 20, 0, true)] });
  assert.strictEqual(r.fundacionId, 'b');
});

test('R5: se salta a la que superaría el 40 % si otra tiene necesidad', () => {
  const r = elegirFundacion({ lote: { categoria: 'abarrotes', kg: 10 }, totalSemana: 100, tope: 0.4,
    candidatos: [f('grande', 50, 200, 40), f('chica', 10, 30, 5)] });
  assert.strictEqual(r.fundacionId, 'chica');
});

test('R5: si todas superan el tope, se ofrece igual a la de mayor necesidad', () => {
  const r = elegirFundacion({ lote: { categoria: 'abarrotes', kg: 10 }, totalSemana: 10, tope: 0.4,
    candidatos: [f('a', 50, 200, 5), f('b', 10, 30, 5)] });
  assert.strictEqual(r.fundacionId, 'a');
});

test('R4: no se repite una fundación ya intentada y, sin necesidad, se dona igual', () => {
  const r = elegirFundacion({ lote: { categoria: 'panaderia', kg: 3 }, intentadas: new Set(['a']), candidatos: [f('a', 20, 10), f('b', 0, 80)] });
  assert.deepStrictEqual(r, { fundacionId: 'b', conNecesidad: false });
  assert.strictEqual(elegirFundacion({ lote: { categoria: 'panaderia', kg: 3 }, intentadas: new Set(['a', 'b']), candidatos: [f('a', 1, 1), f('b', 1, 1)] }), null);
});

test('R3: ventana de 20 min o la mitad de la vida útil', () => {
  const v = { ventanaLargaMs: 20 * 60000, ventanaCortaMs: 5 * 60000 };
  const ahora = Date.parse('2026-12-09T12:00:00Z');
  assert.strictEqual(elegirVentana('2026-12-10T12:00:00Z', ahora, v), 'larga');
  assert.strictEqual(elegirVentana('2026-12-09T12:30:00Z', ahora, v), 'corta'); // mitad = 15 min
  assert.strictEqual(elegirVentana('2026-12-09T12:06:00Z', ahora, v), null);    // mitad = 3 min
});

test('Jerarquía legal por categoría', () => {
  assert.strictEqual(nivelJerarquia('panaderia'), 'alimento_animal');
  assert.strictEqual(nivelJerarquia('carnes'), 'compostaje');
});

test('Lectura del botón de WhatsApp', () => {
  const id = '01a25d07-3061-72e8-825b-2e41975d414f';
  assert.deepStrictEqual(leerRespuesta(`ACEPTAR:${id}`), { accion: 'ACEPTAR', ofertaId: id });
  assert.strictEqual(leerRespuesta('hola'), null);
  assert.match(codigoRetiro(), /^\d{6}$/);
});
