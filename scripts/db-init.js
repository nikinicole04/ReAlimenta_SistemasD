'use strict';
// Crea el esquema y carga datos de demostración del piloto: 1 local y 4 fundaciones.
// Uso: DATABASE_URL=... node scripts/db-init.js [--sin-demo]
const fs = require('node:fs');
const path = require('node:path');
const { crearPool, hashClave, lunesDe, uuidv7 } = require('@realimenta/common');

async function main() {
  const pool = crearPool({ max: 1, nombre: 'db-init' });
  await pool.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'init.sql'), 'utf8'));
  console.log('Esquema aplicado.');
  if (process.argv.includes('--sin-demo')) return pool.end();
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM locales');
  if (rows[0].n > 0) { console.log('Ya hay datos; no se cargan datos de demostración.'); return pool.end(); }

  const local = uuidv7();
  await pool.query('INSERT INTO locales (id, nombre, telefono) VALUES ($1, $2, $3)', [local, 'Supermercado Norte (local piloto)', '593990000001']);
  const fundaciones = [
    ['Comedor San José', 'María Pérez', '593990000101', 120, true],
    ['Fundación Manos Unidas', 'Luis Andrade', '593990000102', 80, false],
    ['Casa Hogar Esperanza', 'Ana Torres', '593990000103', 45, true],
    ['Centro Juvenil Amanecer', 'Jorge Ruiz', '593990000104', 60, false],
  ];
  const semana = lunesDe();
  const ids = [];
  for (const [nombre, contacto, tel, personas, refri] of fundaciones) {
    const id = uuidv7(); ids.push(id);
    await pool.query('INSERT INTO fundaciones (id, nombre, contacto_nombre, telefono, personas_atendidas, refrigeracion) VALUES ($1,$2,$3,$4,$5,$6)', [id, nombre, contacto, tel, personas, refri]);
  }
  const necesidad = [
    { panaderia: 20, lacteos: 30, frutas_verduras: 40, carnes: 15, abarrotes: 25 },
    { panaderia: 30, lacteos: 0, frutas_verduras: 20, carnes: 0, abarrotes: 40 },
    { panaderia: 10, lacteos: 20, frutas_verduras: 15, carnes: 10, abarrotes: 10 },
    { panaderia: 25, lacteos: 0, frutas_verduras: 30, carnes: 0, abarrotes: 20 },
  ];
  for (let i = 0; i < ids.length; i++) {
    for (const [cat, kg] of Object.entries(necesidad[i])) {
      await pool.query('INSERT INTO necesidades (fundacion_id, semana, categoria, kg) VALUES ($1,$2,$3,$4)', [ids[i], semana, cat, kg]);
    }
  }
  const clave = process.env.DEMO_PASSWORD || 'realimenta2026';
  await pool.query('INSERT INTO usuarios (id, email, nombre, rol, hash) VALUES ($1,$2,$3,$4,$5)', [uuidv7(), 'admin@realimenta.ec', 'Administrador de la red', 'admin', hashClave(clave)]);
  await pool.query('INSERT INTO usuarios (id, email, nombre, rol, hash, local_id) VALUES ($1,$2,$3,$4,$5,$6)', [uuidv7(), 'jefe@realimenta.ec', 'Jefe de local', 'jefe_local', hashClave(clave), local]);
  await pool.query('INSERT INTO usuarios (id, email, nombre, rol, hash, fundacion_id) VALUES ($1,$2,$3,$4,$5,$6)', [uuidv7(), 'coordinador@realimenta.ec', 'María Pérez', 'coordinador', hashClave(clave), ids[0]]);
  console.log(`Datos de demostración cargados. Usuarios: admin@, jefe@, coordinador@realimenta.ec (clave: ${clave}).`);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
