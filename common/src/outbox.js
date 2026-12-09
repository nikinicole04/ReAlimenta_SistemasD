'use strict';
// Transactional outbox (Kleppmann, 2017): los mensajes se escriben en la misma
// transacción que el cambio de estado y se publican después del COMMIT.
// Así nunca sale un mensaje de una transacción que hizo ROLLBACK, sin commit en dos fases.
const { uuidv7 } = require('./uuid');
const { publicar } = require('./amqp');

async function encolar(cliente, clave, cuerpo, id = uuidv7()) {
  await cliente.query('INSERT INTO outbox (id, clave, cuerpo) VALUES ($1, $2, $3)', [id, clave, cuerpo]);
  return id;
}

class Relay {
  constructor(pool, canal, log, { intervaloMs = 500, lote = 50 } = {}) {
    Object.assign(this, { pool, canal, log, intervaloMs, lote });
    this.activo = false; this.pendiente = false;
  }
  iniciar() { this.timer = setInterval(() => this.despertar(), this.intervaloMs); this.timer.unref(); return this; }
  detener() { clearInterval(this.timer); }
  /** Publica todo lo pendiente; se puede llamar justo después de un COMMIT. */
  async despertar() {
    if (this.activo) { this.pendiente = true; return; }
    this.activo = true;
    try {
      do { this.pendiente = false; } while ((await this.ciclo()) > 0 || this.pendiente);
    } catch (e) { this.log.warn({ err: e.message }, 'relay del outbox falló; se reintentará'); }
    finally { this.activo = false; }
  }
  async ciclo() {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const { rows } = await c.query(
        'SELECT id, clave, cuerpo FROM outbox WHERE publicado_en IS NULL ORDER BY creado_en LIMIT $1 FOR UPDATE SKIP LOCKED', [this.lote]);
      for (const r of rows) {
        await publicar(this.canal, r.clave, r.cuerpo, { messageId: r.id });
        await c.query('UPDATE outbox SET publicado_en = now() WHERE id = $1', [r.id]);
      }
      await c.query('COMMIT');
      return rows.length;
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
    finally { c.release(); }
  }
}

module.exports = { encolar, Relay };
