'use strict';
// Entorno de integración: base de datos y vhost de RabbitMQ propios por archivo de prueba,
// con los servicios reales levantados como procesos independientes.
// Requiere PostgreSQL y RabbitMQ (con el plugin de administración) accesibles.
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const net = require('node:net');

const RAIZ = path.join(__dirname, '..', '..');
const PG = process.env.PG_ADMIN_URL || 'postgres://postgres@localhost:5432/postgres';
const RMQ_HOST = process.env.RMQ_HOST || 'localhost';
const RMQ_ADMIN = process.env.RMQ_ADMIN_URL || `http://${RMQ_HOST}:15672`;
const RMQ_AUTH = 'Basic ' + Buffer.from(process.env.RMQ_CREDENCIALES || 'guest:guest').toString('base64');
const dormir = (ms) => new Promise(r => setTimeout(r, ms));

const puertoLibre = () => new Promise((res) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });

async function esperar(cond, { timeout = 20000, cada = 200, mensaje = 'condición' } = {}) {
  const fin = Date.now() + timeout;
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (Date.now() > fin) throw new Error(`tiempo agotado esperando ${mensaje}`);
    await dormir(cada);
  }
}

async function crearEntorno(nombre, entornoExtra = {}) {
  const db = `realimenta_${nombre}`;
  const { Client } = require('pg');
  const admin = new Client({ connectionString: PG }); await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`); await admin.query(`CREATE DATABASE ${db}`); await admin.end();
  const dbUrl = PG.replace(/\/[^/]*$/, `/${db}`);

  const vhost = `prueba_${nombre}_${Date.now()}`;
  const r1 = await fetch(`${RMQ_ADMIN}/api/vhosts/${vhost}`, { method: 'PUT', headers: { authorization: RMQ_AUTH } });
  if (!r1.ok) throw new Error(`no se pudo crear el vhost (${r1.status})`);
  await fetch(`${RMQ_ADMIN}/api/permissions/${vhost}/guest`, { method: 'PUT', headers: { authorization: RMQ_AUTH, 'content-type': 'application/json' }, body: JSON.stringify({ configure: '.*', write: '.*', read: '.*' }) });

  const [puertoApi, puertoApi2, puertoMock] = [await puertoLibre(), await puertoLibre(), await puertoLibre()];
  const env = {
    ...process.env, DATABASE_URL: dbUrl, AMQP_URL: `amqp://guest:guest@${RMQ_HOST}:5672/${vhost}`, LOG_LEVEL: 'warn',
    WHATSAPP_API_URL: `http://localhost:${puertoMock}/v21.0`, WEBHOOK_URL: `http://localhost:${puertoApi}/webhook/whatsapp`,
    WHATSAPP_TASA: '1000', ...entornoExtra,
  };
  execFileSync(process.execPath, [path.join(RAIZ, 'scripts/db-init.js')], { env, stdio: 'ignore' });

  const procesos = {};
  const iniciar = (clave, servicio, extra = {}) => {
    const p = spawn(process.execPath, [path.join(RAIZ, `services/${servicio}/src/index.js`)], { env: { ...env, ...extra }, stdio: ['ignore', 'ignore', 'inherit'] });
    procesos[clave] = p; return p;
  };
  const detener = async (clave, senal = 'SIGKILL') => {
    const p = procesos[clave]; if (!p || p.exitCode !== null || p.signalCode !== null) return;
    const salida = new Promise(r => p.once('exit', r)); p.kill(senal); await salida;
  };
  const listo = (puerto) => esperar(async () => (await fetch(`http://localhost:${puerto}/salud`).catch(() => null))?.ok, { mensaje: `API en ${puerto}` });

  iniciar('mock', 'whatsapp-mock', { PORT: String(puertoMock) });
  iniciar('api', 'api', { PORT: String(puertoApi), NODE_NAME: 'api-1' });
  iniciar('asignador', 'asignador');
  iniciar('emisor', 'emisor');
  await listo(puertoApi);
  await esperar(async () => (await fetch(`http://localhost:${puertoMock}/api/mensajes`).catch(() => null))?.ok, { mensaje: 'simulador' });
  await dormir(500); // consumidores registrados

  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: dbUrl, max: 20 });
  const base = `http://localhost:${puertoApi}`;
  const mock = `http://localhost:${puertoMock}`;

  async function token(email = 'jefe@realimenta.ec') {
    const r = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, clave: 'realimenta2026' }) });
    return (await r.json()).token;
  }
  let n = 0;
  async function registrarLote(tk, datos = {}, url = base) {
    const cuerpo = { categoria: 'abarrotes', kg: 1, venceEn: new Date(Date.now() + 48 * 3600e3).toISOString(), apto: true, fechaVisible: true, ...datos };
    const r = await fetch(`${url}/api/v1/lotes`, { method: 'POST', headers: { authorization: `Bearer ${tk}`, 'content-type': 'application/json', 'idempotency-key': `${nombre}-${Date.now()}-${n++}` }, body: JSON.stringify(cuerpo) });
    return { status: r.status, cuerpo: await r.json().catch(() => ({})) };
  }
  const mensajes = async () => (await fetch(`${mock}/api/mensajes`)).json();
  const pulsar = async (de, payload, wamid) => (await fetch(`${mock}/simular/boton`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ de, payload, wamid }) })).json();

  async function cerrar() {
    for (const k of Object.keys(procesos)) await detener(k, 'SIGKILL');
    await pool.end();
    await fetch(`${RMQ_ADMIN}/api/vhosts/${vhost}`, { method: 'DELETE', headers: { authorization: RMQ_AUTH } }).catch(() => {});
  }

  return { env, pool, base, mock, puertoApi, puertoApi2, iniciar, detener, listo, token, registrarLote, mensajes, pulsar, esperar, cerrar, dormir };
}

module.exports = { crearEntorno, esperar, dormir };
