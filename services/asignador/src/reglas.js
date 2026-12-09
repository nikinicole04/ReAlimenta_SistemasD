'use strict';
// Reglas de negocio del modelo por necesidad (Anexo A, sección 4). Funciones puras: se prueban sin infraestructura.

const REFRIGERADOS = new Set(['lacteos', 'carnes']);

/**
 * R2 + R5: elige a qué fundación ofrecer el lote.
 * @param {object} lote {categoria, kg}
 * @param {Array} candidatos [{id, pendiente, personas, recibidosSemana, refrigeracion}]
 * @param {Set<string>} intentadas fundaciones a las que ya se ofreció este lote
 * @param {number} totalSemana kg asignados a todas las fundaciones en la semana
 * @param {number} tope proporción máxima por fundación (R5)
 * @returns {{fundacionId: string, conNecesidad: boolean} | null}
 */
function elegirFundacion({ lote, candidatos, intentadas = new Set(), totalSemana = 0, tope = 0.4 }) {
  const aptas = candidatos.filter(c => !intentadas.has(c.id) && (!REFRIGERADOS.has(lote.categoria) || c.refrigeracion));
  const kg = Number(lote.kg);
  const excedeTope = (c) => (Number(c.recibidosSemana) + kg) / (Number(totalSemana) + kg) > tope;
  const orden = (a, b) => (b.pendiente - a.pendiente) || (b.personas - a.personas) || (a.id < b.id ? -1 : 1);

  const conNecesidad = aptas.filter(c => Number(c.pendiente) > 0).sort(orden);
  if (conNecesidad.length) {
    // R5: se salta a la que superaría el tope si otra con necesidad pendiente no lo supera
    const dentroDelTope = conNecesidad.filter(c => !excedeTope(c));
    const elegida = dentroDelTope[0] ?? conNecesidad[0];
    return { fundacionId: elegida.id, conNecesidad: true };
  }
  // Sin necesidad declarada para la categoría: se dona igual antes que bajar en la jerarquía legal
  const resto = aptas.sort((a, b) => (b.personas - a.personas) || (a.id < b.id ? -1 : 1));
  return resto.length ? { fundacionId: resto[0].id, conNecesidad: false } : null;
}

/**
 * R3: ventana de aceptación = 20 min, o la mitad de la vida útil restante si es menor.
 * Con colas de TTL fijo, se elige la cola larga o la corta; si no alcanza ni la corta, no se oferta.
 * @returns {'larga'|'corta'|null}
 */
function elegirVentana(venceEn, ahora, { ventanaLargaMs, ventanaCortaMs }) {
  const mitad = (new Date(venceEn).getTime() - ahora) / 2;
  if (mitad >= ventanaLargaMs) return 'larga';
  if (mitad >= ventanaCortaMs) return 'corta';
  return null;
}

/** R4: siguiente nivel de la jerarquía legal cuando no se dona. */
function nivelJerarquia(categoria) {
  return ['panaderia', 'frutas_verduras', 'abarrotes'].includes(categoria) ? 'alimento_animal' : 'compostaje';
}

/** Interpreta el botón pulsado en WhatsApp: "ACEPTAR:<oferta_id>" o "RECHAZAR:<oferta_id>". */
function leerRespuesta(payload) {
  const m = /^(ACEPTAR|RECHAZAR):([0-9a-f-]{36})$/i.exec(String(payload || '').trim());
  return m ? { accion: m[1].toUpperCase(), ofertaId: m[2].toLowerCase() } : null;
}

/** Código de retiro de 6 dígitos, generado con un generador criptográfico. */
function codigoRetiro() {
  return String(require('node:crypto').randomInt(100000, 1000000));
}

module.exports = { elegirFundacion, elegirVentana, nivelJerarquia, leerRespuesta, codigoRetiro, REFRIGERADOS };
