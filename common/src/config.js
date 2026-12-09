'use strict';
// Configuración centralizada. Los secretos llegan por variables de entorno
// o por archivos de Docker Secrets (/run/secrets/<nombre>), nunca desde el código.
const fs = require('node:fs');

function leer(nombre, porDefecto) {
  const archivo = process.env[`${nombre}_FILE`];
  if (archivo && fs.existsSync(archivo)) return fs.readFileSync(archivo, 'utf8').trim();
  return process.env[nombre] ?? porDefecto;
}

const num = (n, d) => Number(leer(n, d));

module.exports = {
  nodo: leer('NODE_NAME', require('node:os').hostname()),
  databaseUrl: leer('DATABASE_URL', 'postgres://postgres@localhost:5432/realimenta'),
  // Lista separada por comas: el cliente prueba cada nodo del clúster (sin SPOF)
  amqpUrls: leer('AMQP_URL', 'amqp://guest:guest@localhost:5672').split(',').map(s => s.trim()),
  jwtSecret: leer('JWT_SECRET', 'solo-para-desarrollo'),
  whatsapp: {
    apiUrl: leer('WHATSAPP_API_URL', 'http://localhost:4000/v21.0'),
    phoneNumberId: leer('WHATSAPP_PHONE_NUMBER_ID', '000000000000000'),
    token: leer('WHATSAPP_TOKEN', 'token-de-prueba'),
    appSecret: leer('WHATSAPP_APP_SECRET', 'secreto-de-prueba'),
    verifyToken: leer('WHATSAPP_VERIFY_TOKEN', 'verificacion-de-prueba'),
    tasaPorSegundo: num('WHATSAPP_TASA', 20),
  },
  reglas: {
    ventanaLargaMs: num('VENTANA_LARGA_MS', 20 * 60 * 1000), // R3
    ventanaCortaMs: num('VENTANA_CORTA_MS', 5 * 60 * 1000),
    maxIntentos: num('MAX_INTENTOS', 3),                     // R4
    topeEquidad: num('TOPE_EQUIDAD', 0.4),                   // R5
  },
  puerto: num('PORT', 3000),
};
