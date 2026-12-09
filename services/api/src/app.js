'use strict';
const crypto = require('node:crypto');
const express = require('express');
const {
  config, transaccion, encolar, publicar, verificarFirma, verificarClave, uuidv7, lunesDe, RelojHibrido, reloj,
} = require('@realimenta/common');
const { emitir, exigir } = require('./auth');
const metricas = require('./metricas');

const CATEGORIAS = ['panaderia', 'lacteos', 'frutas_verduras', 'carnes', 'abarrotes'];
const hlc = new RelojHibrido();
const error = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo });

/**
 * @param {object} deps pool (pg), canal (AMQP confirm channel), relay (outbox), log
 */
function crearApp({ pool, canal, relay, log }) {
  const app = express();
  app.disable('x-powered-by');
  // Express 4 no captura promesas rechazadas: se envuelven los manejadores async
  for (const m of ['get', 'post', 'put']) {
    const original = app[m].bind(app);
    app[m] = (ruta, ...hs) => (hs.length === 0 ? original(ruta) : original(ruta, ...hs.map(h => (h.length === 4 ? h
      : (req, res, next) => { try { const r = h(req, res, next); if (r && typeof r.catch === 'function') r.catch(next); } catch (e) { next(e); } }))));
  }
  app.use(metricas.middleware);

  // ---------- Salud y métricas ----------
  app.get('/salud', async (_req, res) => {
    try { await pool.query('SELECT 1'); res.json({ estado: 'ok', nodo: config.nodo }); }
    catch { res.status(503).json({ estado: 'sin base de datos' }); }
  });
  app.get('/metrics', async (_req, res) => { res.type(metricas.registro.contentType).send(await metricas.registro.metrics()); });

  // ---------- Webhook de WhatsApp (Meta) ----------
  // Verificación de suscripción
  app.get('/webhook/whatsapp', (req, res) => {
    if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === config.whatsapp.verifyToken) return res.send(req.query['hub.challenge']);
    res.sendStatus(403);
  });
  // Recepción: se verifica la firma, se publica con confirmación y recién entonces se responde 200.
  // El procesamiento ocurre después, en el asignador (acuse inmediato, RNF-04).
  app.post('/webhook/whatsapp', express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
    if (!verificarFirma(req.body, req.get('x-hub-signature-256'), config.whatsapp.appSecret)) {
      log.warn('webhook con firma inválida rechazado');
      return res.sendStatus(401);
    }
    let datos;
    try { datos = JSON.parse(req.body.toString('utf8')); } catch { return res.sendStatus(400); }
    const respuestas = [];
    for (const e of datos.entry || []) for (const ch of e.changes || []) for (const m of ch.value?.messages || []) {
      const payload = m.interactive?.button_reply?.id ?? m.button?.payload ?? null;
      if (payload) respuestas.push({ wamid: m.id, de: m.from, payload, marca: m.timestamp });
    }
    try {
      await Promise.all(respuestas.map(r => publicar(canal, 'whatsapp.entrada', r, { messageId: crypto.createHash('sha256').update(r.wamid).digest('hex').slice(0, 32) })));
      res.sendStatus(200);
    } catch (e) {
      // Sin confirmación del broker no se acusa: Meta reintentará (al menos una vez)
      log.error({ err: e.message }, 'no se pudo encolar el webhook');
      res.sendStatus(503);
    }
  });

  app.use(express.json({ limit: '64kb' }));

  // ---------- Autenticación ----------
  app.post('/api/v1/auth/login', async (req, res) => {
    const { email, clave } = req.body || {};
    const { rows: [u] } = await pool.query('SELECT * FROM usuarios WHERE email = $1', [String(email || '').toLowerCase()]);
    if (!u || !verificarClave(String(clave || ''), u.hash)) return res.status(401).json({ error: 'credenciales inválidas' });
    res.json({ token: emitir(u), usuario: { nombre: u.nombre, rol: u.rol } });
  });

  // ---------- Lotes ----------
  app.get('/api/v1/lotes', exigir('jefe_local', 'admin'), async (req, res) => {
    const { rows } = await pool.query(
      `SELECT l.id, l.categoria, l.kg, l.vence_en, l.estado, l.intentos, l.nivel_jerarquia, l.registrado_en, l.asignado_en,
              f.nombre AS fundacion
         FROM lotes l LEFT JOIN fundaciones f ON f.id = l.fundacion_id
        WHERE ($1::uuid IS NULL OR l.local_id = $1) ORDER BY l.registrado_en DESC LIMIT 100`,
      [req.usuario.rol === 'jefe_local' ? req.usuario.local : null]);
    res.json(rows);
  });

  // Registro idempotente (cabecera Idempotency-Key) con verificación R1
  app.post('/api/v1/lotes', exigir('jefe_local'), async (req, res, next) => {
    try {
      const clave = req.get('idempotency-key');
      if (!clave || clave.length > 100) return res.status(400).json({ error: 'falta la cabecera Idempotency-Key' });
      const { categoria, kg, venceEn, apto, fechaVisible } = req.body || {};
      if (!CATEGORIAS.includes(categoria)) throw error(422, 'categoría no válida');
      if (!(Number(kg) > 0 && Number(kg) <= 2000)) throw error(422, 'kg debe estar entre 0 y 2000');
      const vence = new Date(venceEn);
      if (Number.isNaN(vence.getTime()) || vence <= new Date()) throw error(422, 'la fecha de vencimiento debe ser futura');
      if (apto !== true || fechaVisible !== true) throw error(422, 'R1: solo se registran lotes aptos y con fecha visible (arts. 14 y 15)');
      const hash = crypto.createHash('sha256').update(JSON.stringify({ categoria, kg: Number(kg), venceEn, apto, fechaVisible })).digest('hex');

      const resultado = await transaccion(pool, async (c) => {
        // Reserva la clave: si ya existe, se devuelve la respuesta guardada sin repetir el efecto
        const { rows: [previa] } = await c.query('SELECT * FROM idempotency_keys WHERE clave = $1 FOR UPDATE', [clave]);
        if (previa) {
          if (previa.hash_peticion !== hash) throw error(422, 'la Idempotency-Key ya se usó con otra petición');
          return { codigo: previa.codigo, cuerpo: previa.respuesta, repetida: true };
        }
        const id = uuidv7();
        await c.query(
          'INSERT INTO lotes (id, local_id, categoria, kg, vence_en, apto, fecha_visible) VALUES ($1,$2,$3,$4,$5,true,true)',
          [id, req.usuario.local, categoria, Number(kg), vence]);
        await encolar(c, 'lote.registrado', { loteId: id });
        const cuerpo = { id, estado: 'registrado' };
        await c.query('INSERT INTO idempotency_keys (clave, hash_peticion, codigo, respuesta) VALUES ($1,$2,201,$3)', [clave, hash, cuerpo]);
        return { codigo: 201, cuerpo };
      });
      if (!resultado.repetida) relay.despertar();
      res.status(resultado.codigo).set('Idempotent-Replayed', String(!!resultado.repetida)).json(resultado.cuerpo);
    } catch (e) {
      if (e.code === '23505') return res.status(409).json({ error: 'petición concurrente con la misma Idempotency-Key' });
      next(e);
    }
  });

  // Confirmación de retiro con código de un solo uso: genera el acta (evidencia legal)
  app.post('/api/v1/lotes/:id/retiro', exigir('jefe_local'), async (req, res, next) => {
    try {
      const acta = await transaccion(pool, async (c) => {
        const { rows: [l] } = await c.query('SELECT * FROM lotes WHERE id = $1 AND local_id = $2 FOR UPDATE', [req.params.id, req.usuario.local]);
        if (!l) throw error(404, 'lote no encontrado');
        if (l.estado !== 'asignado' || l.codigo_usado_en) throw error(409, 'el lote no está pendiente de retiro');
        if (String(req.body?.codigo || '') !== l.codigo_retiro) throw error(422, 'código de retiro incorrecto');
        await c.query(`UPDATE lotes SET estado = 'retirado', codigo_usado_en = now(), version = version + 1 WHERE id = $1`, [l.id]);
        const marca = hlc.tick();
        const a = { id: uuidv7(), loteId: l.id, fundacionId: l.fundacion_id, kg: Number(l.kg), hlc: RelojHibrido.texto(marca), horaLegible: marca.iso, lamport: reloj.tick(), nodo: config.nodo };
        await c.query('INSERT INTO actas (id, lote_id, fundacion_id, kg, hlc, lamport, nodo) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [a.id, a.loteId, a.fundacionId, a.kg, a.hlc, a.lamport, a.nodo]);
        return a;
      });
      res.status(201).json(acta);
    } catch (e) { next(e); }
  });

  // ---------- Fundaciones y necesidad semanal ----------
  app.get('/api/v1/fundaciones', exigir('admin'), async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT f.id, f.nombre, f.contacto_nombre, f.personas_atendidas, f.refrigeracion, f.activa,
              coalesce(json_object_agg(n.categoria, json_build_object('kg', n.kg, 'version', n.version)) FILTER (WHERE n.categoria IS NOT NULL), '{}') AS necesidad
         FROM fundaciones f LEFT JOIN necesidades n ON n.fundacion_id = f.id AND n.semana = $1
        GROUP BY f.id ORDER BY f.nombre`, [lunesDe()]);
    res.json(rows);
  });

  app.post('/api/v1/fundaciones', exigir('admin'), async (req, res, next) => {
    try {
      const { nombre, contactoNombre, telefono, personasAtendidas, refrigeracion } = req.body || {};
      if (!nombre || !contactoNombre || !/^\d{8,15}$/.test(String(telefono))) throw error(422, 'datos de la fundación incompletos');
      const id = uuidv7();
      await pool.query('INSERT INTO fundaciones (id, nombre, contacto_nombre, telefono, personas_atendidas, refrigeracion) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, nombre, contactoNombre, String(telefono), Number(personasAtendidas) || 0, !!refrigeracion]);
      res.status(201).json({ id });
    } catch (e) { if (e.code === '23505') return res.status(409).json({ error: 'teléfono ya registrado' }); next(e); }
  });

  // Declaración semanal. Control optimista: si la versión no coincide, HTTP 409 con el valor actual.
  app.put('/api/v1/fundaciones/:id/necesidad', exigir('admin', 'coordinador'), async (req, res, next) => {
    try {
      if (req.usuario.rol === 'coordinador' && req.usuario.fundacion !== req.params.id) throw error(403, 'solo puede declarar la necesidad de su fundación');
      const { categoria, kg, version } = req.body || {};
      if (!CATEGORIAS.includes(categoria) || !(Number(kg) >= 0)) throw error(422, 'categoría o kg no válidos');
      const semana = lunesDe();
      const r = await transaccion(pool, async (c) => {
        const { rows: [actual] } = await c.query('SELECT kg, version FROM necesidades WHERE fundacion_id = $1 AND semana = $2 AND categoria = $3 FOR UPDATE', [req.params.id, semana, categoria]);
        if (!actual) {
          await c.query('INSERT INTO necesidades (fundacion_id, semana, categoria, kg) VALUES ($1,$2,$3,$4)', [req.params.id, semana, categoria, Number(kg)]);
          return { codigo: 201, cuerpo: { categoria, kg: Number(kg), version: 1 } };
        }
        if (Number(version) !== actual.version) return { codigo: 409, cuerpo: { error: 'la necesidad cambió; revise el valor actual', actual: { kg: Number(actual.kg), version: actual.version } } };
        await c.query('UPDATE necesidades SET kg = $4, version = version + 1, actualizada_en = now() WHERE fundacion_id = $1 AND semana = $2 AND categoria = $3', [req.params.id, semana, categoria, Number(kg)]);
        return { codigo: 200, cuerpo: { categoria, kg: Number(kg), version: actual.version + 1 } };
      });
      res.status(r.codigo).json(r.cuerpo);
    } catch (e) { next(e); }
  });

  // ---------- Indicadores ----------
  app.get('/api/v1/indicadores', exigir('admin', 'jefe_local'), async (_req, res) => {
    const { rows: [g] } = await pool.query('SELECT * FROM v_indicadores');
    const { rows: [ajuste] } = await pool.query(
      `SELECT coalesce(sum(l.kg) FILTER (WHERE o.con_necesidad), 0) AS kg_con_necesidad, coalesce(sum(l.kg), 0) AS kg
         FROM ofertas o JOIN lotes l ON l.id = o.lote_id WHERE o.estado = 'aceptada'`);
    const { rows: equidad } = await pool.query(
      `SELECT f.nombre, coalesce(sum(l.kg), 0) AS kg FROM fundaciones f
         LEFT JOIN lotes l ON l.fundacion_id = f.id AND l.asignado_en >= $1::date GROUP BY f.nombre ORDER BY kg DESC`, [lunesDe()]);
    const n = (x) => Number(x || 0);
    const totalSemana = equidad.reduce((s, e) => s + n(e.kg), 0);
    res.json({
      tasaRecuperacion: n(g.kg_registrados) ? n(g.kg_retirados) / n(g.kg_registrados) : null,
      ajusteNecesidad: n(ajuste.kg) ? n(ajuste.kg_con_necesidad) / n(ajuste.kg) : null,
      medianaMinAsignacion: g.mediana_min_asignacion === null ? null : n(g.mediana_min_asignacion),
      kgRegistrados: n(g.kg_registrados), kgAsignados: n(g.kg_asignados), kgRetirados: n(g.kg_retirados), kgJerarquia: n(g.kg_jerarquia),
      equidad: equidad.map(e => ({ fundacion: e.nombre, kg: n(e.kg), proporcion: totalSemana ? n(e.kg) / totalSemana : 0 })),
    });
  });

  // ---------- Errores ----------
  app.use((err, _req, res, _next) => {
    if (err.codigo) return res.status(err.codigo).json({ error: err.message });
    if (err.code === '57014' || err.code === '55P03') return res.status(503).json({ error: 'sistema ocupado, reintente' });
    log.error({ err: err.message }, 'error no controlado');
    res.status(500).json({ error: 'error interno' });
  });
  return app;
}

module.exports = { crearApp, CATEGORIAS };
