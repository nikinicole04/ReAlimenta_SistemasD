'use strict';
// Métricas Prometheus para medir los SLO (sección 2.2): latencia p95/p99 y disponibilidad.
const client = require('prom-client');
const registro = new client.Registry();
client.collectDefaultMetrics({ register: registro });
const duracion = new client.Histogram({
  name: 'http_duracion_segundos', help: 'Duración de las peticiones HTTP',
  labelNames: ['ruta', 'metodo', 'codigo'], buckets: [0.05, 0.1, 0.2, 0.3, 0.5, 1, 1.5, 3], registers: [registro],
});
function middleware(req, res, next) {
  const fin = duracion.startTimer();
  res.on('finish', () => fin({ ruta: req.route?.path || req.path.split('/').slice(0, 4).join('/'), metodo: req.method, codigo: res.statusCode }));
  next();
}
module.exports = { registro, middleware };
