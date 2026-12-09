'use strict';
const crypto = require('node:crypto');
// Contraseñas con scrypt y sal aleatoria (sin dependencias nativas).
function hashClave(clave) {
  const sal = crypto.randomBytes(16).toString('hex');
  return `${sal}:${crypto.scryptSync(clave, sal, 64).toString('hex')}`;
}
function verificarClave(clave, guardado) {
  const [sal, hash] = String(guardado).split(':');
  if (!sal || !hash) return false;
  const a = Buffer.from(hash, 'hex'); const b = crypto.scryptSync(clave, sal, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
/** Lunes de la semana (fecha local) en formato AAAA-MM-DD */
function lunesDe(fecha = new Date()) {
  const d = new Date(fecha); const dia = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dia);
  return d.toISOString().slice(0, 10);
}
module.exports = { hashClave, verificarClave, lunesDe };
