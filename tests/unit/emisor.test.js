'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { aGraphApi, esPermanente } = require('../../services/emisor/src/mensajes');

test('La oferta se envía como plantilla con botones ACEPTAR/RECHAZAR', () => {
  const m = aGraphApi({ tipo: 'oferta', destino: '593990000101', ofertaId: 'x', ventanaMin: 20, lote: { kg: 12, categoria: 'lacteos', venceEn: '2026-12-10T12:00:00Z' } });
  assert.strictEqual(m.type, 'template');
  const botones = m.template.components.filter(c => c.type === 'button').map(b => b.parameters[0].payload);
  assert.deepStrictEqual(botones, ['ACEPTAR:x', 'RECHAZAR:x']);
});

test('No se reintentan errores 4xx salvo 408 y 429', () => {
  assert.ok(esPermanente(400)); assert.ok(!esPermanente(429)); assert.ok(!esPermanente(408)); assert.ok(!esPermanente(503));
});
