'use strict';
const pino = require('pino');
module.exports = (servicio) => pino({ name: servicio, level: process.env.LOG_LEVEL || 'info', base: { servicio, nodo: process.env.NODE_NAME } });
