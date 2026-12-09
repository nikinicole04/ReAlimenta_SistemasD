'use strict';
// Asignador: aplica R2 a R6. Corre con 2 réplicas; las colas usan "consumidor activo único",
// así solo una procesa a la vez y la otra toma el relevo si la primera cae (sección 5.2).
const {
  config, crearLogger, crearPool, transaccion, conectar, consumir, encolar, Relay, uuidv7, lunesDe,
} = require('@realimenta/common');
const { elegirFundacion, elegirVentana, nivelJerarquia, leerRespuesta, codigoRetiro } = require('./reglas');

const log = crearLogger('asignador');
const R = config.reglas;

/** Ofrece el lote a la siguiente fundación, o lo envía al siguiente nivel legal (R2–R5). */
async function ofrecer(c, loteId) {
  const { rows: [lote] } = await c.query(
    `SELECT l.*, lo.telefono AS telefono_local FROM lotes l JOIN locales lo ON lo.id = l.local_id
     WHERE l.id = $1 FOR UPDATE OF l`, [loteId]);
  if (!lote) throw Object.assign(new Error(`lote ${loteId} no existe`), { permanente: true });
  if (['asignado', 'retirado', 'jerarquia'].includes(lote.estado)) return { resultado: 'sin_cambio' };
  if (lote.intentos >= R.maxIntentos) return enviarAJerarquia(c, lote, 'sin aceptación tras los intentos permitidos');

  const ventana = elegirVentana(lote.vence_en, Date.now(), R);
  if (!ventana) return enviarAJerarquia(c, lote, 'vida útil insuficiente para una nueva oferta');

  const semana = lunesDe();
  const { rows: intentadasRows } = await c.query('SELECT fundacion_id FROM ofertas WHERE lote_id = $1', [loteId]);
  const { rows: candidatos } = await c.query(
    `SELECT f.id, f.telefono, f.personas_atendidas AS personas, f.refrigeracion,
            coalesce(n.kg, 0) - coalesce(a.kg, 0) AS pendiente, coalesce(r.kg, 0) AS "recibidosSemana"
       FROM fundaciones f
       LEFT JOIN necesidades n ON n.fundacion_id = f.id AND n.semana = $1 AND n.categoria = $2
       LEFT JOIN (SELECT fundacion_id, sum(kg) kg FROM lotes WHERE categoria = $2 AND asignado_en >= $1::date
                   AND fundacion_id IS NOT NULL GROUP BY 1) a ON a.fundacion_id = f.id
       LEFT JOIN (SELECT fundacion_id, sum(kg) kg FROM lotes WHERE asignado_en >= $1::date
                   AND fundacion_id IS NOT NULL GROUP BY 1) r ON r.fundacion_id = f.id
      WHERE f.activa`, [semana, lote.categoria]);
  const { rows: [{ total }] } = await c.query(
    'SELECT coalesce(sum(kg), 0) AS total FROM lotes WHERE asignado_en >= $1::date AND fundacion_id IS NOT NULL', [semana]);

  const eleccion = elegirFundacion({
    lote, totalSemana: Number(total), tope: R.topeEquidad,
    intentadas: new Set(intentadasRows.map(r => r.fundacion_id)),
    candidatos: candidatos.map(x => ({ ...x, pendiente: Number(x.pendiente), recibidosSemana: Number(x.recibidosSemana) })),
  });
  if (!eleccion) return enviarAJerarquia(c, lote, 'ninguna fundación disponible');

  const fundacion = candidatos.find(x => x.id === eleccion.fundacionId);
  const ventanaMs = ventana === 'larga' ? R.ventanaLargaMs : R.ventanaCortaMs;
  const ofertaId = uuidv7();
  const intento = lote.intentos + 1;
  await c.query(
    `INSERT INTO ofertas (id, lote_id, fundacion_id, intento, con_necesidad, ventana_ms) VALUES ($1,$2,$3,$4,$5,$6)`,
    [ofertaId, loteId, fundacion.id, intento, eleccion.conNecesidad, ventanaMs]);
  await c.query(`UPDATE lotes SET estado = 'ofertado', intentos = $2, version = version + 1 WHERE id = $1`, [loteId, intento]);
  // Dos mensajes en la misma transacción: la oferta por WhatsApp y su copia, que es el reloj de la ventana
  await encolar(c, 'whatsapp.salida', {
    tipo: 'oferta', destino: fundacion.telefono, ofertaId,
    lote: { id: loteId, categoria: lote.categoria, kg: Number(lote.kg), venceEn: lote.vence_en },
    ventanaMin: Math.round(ventanaMs / 60000),
  });
  await encolar(c, ventana === 'larga' ? 'oferta.espera.larga' : 'oferta.espera.corta', { ofertaId, loteId });
  log.info({ loteId, ofertaId, fundacion: fundacion.id, intento, ventana }, 'lote ofertado');
  return { resultado: 'ofertado', ofertaId };
}

async function enviarAJerarquia(c, lote, motivo) {
  const nivel = nivelJerarquia(lote.categoria);
  await c.query(`UPDATE lotes SET estado = 'jerarquia', nivel_jerarquia = $2, version = version + 1 WHERE id = $1`, [lote.id, nivel]);
  await encolar(c, 'lote.jerarquia', { loteId: lote.id, nivel, motivo });
  await encolar(c, 'whatsapp.salida', {
    tipo: 'aviso', destino: lote.telefono_local,
    texto: `ReAlimenta: el lote de ${lote.kg} kg de ${lote.categoria} no fue aceptado (${motivo}). Destínelo a ${nivel.replace('_', ' ')} según la jerarquía legal.`,
  });
  log.info({ loteId: lote.id, nivel, motivo }, 'lote enviado al siguiente nivel de la jerarquía');
  return { resultado: 'jerarquia', nivel };
}

/** Respuesta de una fundación desde WhatsApp. Idempotente por wamid (sección 4.3). */
async function procesarRespuesta(c, { wamid, de, payload }) {
  const { rowCount } = await c.query('INSERT INTO webhook_eventos (wamid) VALUES ($1) ON CONFLICT (wamid) DO NOTHING', [wamid]);
  if (rowCount === 0) { log.info({ wamid }, 'webhook duplicado descartado'); return { resultado: 'duplicado' }; }
  const r = leerRespuesta(payload);
  if (!r) return { resultado: 'ignorado' };

  // Orden de bloqueo fijo: oferta y luego lote (evita interbloqueos)
  const { rows: [oferta] } = await c.query(
    `SELECT o.*, f.telefono FROM ofertas o JOIN fundaciones f ON f.id = o.fundacion_id WHERE o.id = $1 FOR UPDATE OF o`, [r.ofertaId]);
  if (!oferta || oferta.telefono !== de) { log.warn({ wamid, de }, 'respuesta de un número que no recibió la oferta'); return { resultado: 'ignorado' }; }

  if (r.accion === 'RECHAZAR') {
    if (oferta.estado !== 'pendiente') return { resultado: 'sin_cambio' };
    await c.query(`UPDATE ofertas SET estado = 'rechazada', resuelta_en = now() WHERE id = $1`, [oferta.id]);
    return ofrecer(c, oferta.lote_id);
  }

  if (oferta.estado !== 'pendiente') {
    await encolar(c, 'whatsapp.salida', { tipo: 'aviso', destino: de, texto: 'ReAlimenta: esta oferta ya no está vigente; el lote pasó a otra fundación. ¡Gracias por responder!' });
    return { resultado: 'fuera_de_tiempo' };
  }
  const codigo = codigoRetiro();
  // R6: asignación única atómica. 0 filas = otra fundación ya ganó.
  const { rows: ganada, rows: [lote] } = await c.query(
    `UPDATE lotes l SET fundacion_id = $2, estado = 'asignado', asignado_en = now(), codigo_retiro = $3, version = version + 1
       FROM locales lo
      WHERE l.id = $1 AND l.fundacion_id IS NULL AND l.estado = 'ofertado' AND lo.id = l.local_id
      RETURNING l.id, l.kg, l.categoria, lo.telefono AS telefono_local`, [oferta.lote_id, oferta.fundacion_id, codigo]);
  if (ganada.length === 0) {
    await c.query(`UPDATE ofertas SET estado = 'perdida', resuelta_en = now() WHERE id = $1`, [oferta.id]);
    await encolar(c, 'whatsapp.salida', { tipo: 'aviso', destino: de, texto: 'ReAlimenta: este lote ya fue asignado. Le avisaremos del próximo.' });
    return { resultado: 'perdida' };
  }
  await c.query(`UPDATE ofertas SET estado = 'aceptada', resuelta_en = now() WHERE id = $1`, [oferta.id]);
  await encolar(c, 'whatsapp.salida', { tipo: 'codigo', destino: de, codigo, lote: { id: lote.id, kg: Number(lote.kg), categoria: lote.categoria } });
  await encolar(c, 'whatsapp.salida', { tipo: 'aviso', destino: lote.telefono_local, texto: `ReAlimenta: el lote de ${lote.kg} kg de ${lote.categoria} fue aceptado. Pida el código de retiro al entregar.` });
  log.info({ loteId: lote.id, fundacion: oferta.fundacion_id }, 'lote asignado');
  return { resultado: 'asignado', codigo };
}

/** La copia de la oferta venció en la cola de espera (TTL) y el DLX la trajo aquí (R4). */
async function procesarVencida(c, { ofertaId }) {
  const { rows: [oferta] } = await c.query('SELECT * FROM ofertas WHERE id = $1 FOR UPDATE', [ofertaId]);
  if (!oferta || oferta.estado !== 'pendiente') return { resultado: 'sin_cambio' };
  await c.query(`UPDATE ofertas SET estado = 'vencida', resuelta_en = now() WHERE id = $1`, [ofertaId]);
  log.info({ ofertaId, loteId: oferta.lote_id }, 'oferta vencida; se pasa a la siguiente fundación');
  return ofrecer(c, oferta.lote_id);
}

async function main() {
  const pool = crearPool({ max: 10, nombre: 'asignador' });
  const { canal } = await conectar(log);
  const relay = new Relay(pool, canal, log).iniciar();
  const manejar = (fn) => async (cuerpo) => { await transaccion(pool, (c) => fn(c, cuerpo)); relay.despertar(); };
  await consumir(canal, 'lote.registrado', manejar((c, m) => ofrecer(c, m.loteId)), log);
  await consumir(canal, 'whatsapp.entrada', manejar(procesarRespuesta), log);
  await consumir(canal, 'ofertas.vencidas', manejar(procesarVencida), log);
  log.info('asignador en espera (consumidor activo único)');
  const salir = async () => { relay.detener(); await canal.close().catch(() => {}); await pool.end(); process.exit(0); };
  process.on('SIGTERM', salir); process.on('SIGINT', salir);
}

if (require.main === module) main().catch((e) => { log.fatal({ err: e.message }, 'no se pudo iniciar'); process.exit(1); });
module.exports = { ofrecer, procesarRespuesta, procesarVencida };
