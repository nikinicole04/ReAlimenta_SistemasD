'use strict';
const jwt = require('jsonwebtoken');
const { config } = require('@realimenta/common');
// JWT sin estado: cualquier réplica de la API valida el token sin compartir sesiones.
const emitir = (u) => jwt.sign({ sub: u.id, rol: u.rol, local: u.local_id, fundacion: u.fundacion_id, nombre: u.nombre }, config.jwtSecret, { expiresIn: '1h' });
function exigir(...roles) {
  return (req, res, next) => {
    const t = (req.headers.authorization || '').replace(/^Bearer /, '');
    try {
      req.usuario = jwt.verify(t, config.jwtSecret);
      if (roles.length && !roles.includes(req.usuario.rol)) return res.status(403).json({ error: 'permiso insuficiente' });
      next();
    } catch { res.status(401).json({ error: 'token inválido o vencido' }); }
  };
}
module.exports = { emitir, exigir };
