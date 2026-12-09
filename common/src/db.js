'use strict';
const { Pool } = require('pg');
const config = require('./config');

function crearPool({ max = 10, nombre = 'realimenta' } = {}) {
  // statement_timeout y lock_timeout acotan cualquier bloqueo sobre un lote (sección 4.5)
  return new Pool({
    connectionString: config.databaseUrl, max, application_name: nombre,
    options: '-c statement_timeout=2000 -c lock_timeout=500',
  });
}

/** Ejecuta fn dentro de una transacción; hace ROLLBACK ante cualquier error. */
async function transaccion(pool, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}

module.exports = { crearPool, transaccion };
