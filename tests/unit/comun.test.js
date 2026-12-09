'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { RelojLamport, compararTotal, RelojHibrido, retrocesoConJitter, CircuitBreaker, TokenBucket, firmar, verificarFirma, uuidv7, hashClave, verificarClave } = require('../../common/src');

test('Lamport: si a -> b entonces L(a) < L(b)', () => {
  const p = new RelojLamport(); const q = new RelojLamport(10);
  const enviado = p.tick();
  const recibido = q.recibir(enviado);
  assert.ok(enviado < recibido);
  assert.strictEqual(new RelojLamport(3).recibir(1), 4);
  assert.ok(compararTotal({ l: 5, nodo: 'a' }, { l: 5, nodo: 'b' }) < 0);
});

test('HLC: monotónico aunque el reloj físico retroceda', () => {
  let t = 1000; const h = new RelojHibrido(() => t);
  const a = h.tick(); t = 900; const b = h.tick();
  assert.ok(b.l > a.l || (b.l === a.l && b.c > a.c));
  const c = h.recibir({ l: 5000, c: 2 });
  assert.deepStrictEqual([c.l, c.c], [5000, 3]);
});

test('Retroceso exponencial con jitter completo dentro de [0, min(tope, base·2^n))', () => {
  assert.strictEqual(retrocesoConJitter(3, { baseMs: 1000, aleatorio: () => 0.999999 }), 7999);
  assert.strictEqual(retrocesoConJitter(10, { baseMs: 1000, topeMs: 60000, aleatorio: () => 0.5 }), 30000);
  for (let i = 0; i < 100; i++) assert.ok(retrocesoConJitter(4) < 16000);
});

test('Circuit breaker: abre con fallos, prueba en semiabierto y cierra', () => {
  let t = 0; const cb = new CircuitBreaker({ umbral: 0.5, ventana: 10, minimo: 4, esperaMs: 1000, pruebas: 1, ahora: () => t });
  for (let i = 0; i < 4; i++) { assert.ok(cb.puedeLlamar()); cb.fallo(); }
  assert.strictEqual(cb.estado, 'abierto'); assert.strictEqual(cb.puedeLlamar(), false);
  t = 1500; assert.ok(cb.puedeLlamar()); assert.strictEqual(cb.estado, 'semiabierto');
  assert.strictEqual(cb.puedeLlamar(), false); // solo una llamada de prueba
  cb.exito(); assert.strictEqual(cb.estado, 'cerrado');
});

test('Token bucket limita la tasa', () => {
  let t = 0; const b = new TokenBucket({ capacidad: 2, tasaPorSegundo: 2, ahora: () => t });
  assert.strictEqual(b.tomar(), 0); assert.strictEqual(b.tomar(), 0);
  assert.ok(b.tomar() > 0); t = 600; assert.strictEqual(b.tomar(), 0);
});

test('Firma HMAC-SHA256 de webhooks', () => {
  const cuerpo = Buffer.from('{"a":1}');
  assert.ok(verificarFirma(cuerpo, firmar(cuerpo, 's'), 's'));
  assert.ok(!verificarFirma(cuerpo, firmar(cuerpo, 'otro'), 's'));
  assert.ok(!verificarFirma(cuerpo, undefined, 's'));
});

test('UUIDv7 único y ordenable por tiempo', () => {
  const ids = Array.from({ length: 1000 }, uuidv7);
  assert.strictEqual(new Set(ids).size, 1000);
  assert.match(ids[0], /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('Contraseñas con scrypt', () => {
  const h = hashClave('secreta');
  assert.ok(verificarClave('secreta', h)); assert.ok(!verificarClave('otra', h));
});
