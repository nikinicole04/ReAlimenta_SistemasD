'use strict';
const crypto = require('node:crypto');
// Firma HMAC-SHA256 que Meta envía en la cabecera X-Hub-Signature-256.
function firmar(cuerpoCrudo, secreto) {
  return 'sha256=' + crypto.createHmac('sha256', secreto).update(cuerpoCrudo).digest('hex');
}
function verificarFirma(cuerpoCrudo, cabecera, secreto) {
  if (!cabecera || typeof cabecera !== 'string') return false;
  const esperado = Buffer.from(firmar(cuerpoCrudo, secreto));
  const recibido = Buffer.from(cabecera);
  return esperado.length === recibido.length && crypto.timingSafeEqual(esperado, recibido);
}
module.exports = { firmar, verificarFirma };
