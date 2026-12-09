'use strict';
// Traduce los comandos internos al formato de la WhatsApp Cloud API.
// Las ofertas usan una plantilla aprobada con botones de respuesta rápida (mensaje iniciado por la empresa).
const NOMBRES = { panaderia: 'panadería', lacteos: 'lácteos', frutas_verduras: 'frutas y verduras', carnes: 'carnes', abarrotes: 'abarrotes' };

function aGraphApi(m) {
  const base = { messaging_product: 'whatsapp', to: m.destino };
  if (m.tipo === 'oferta') {
    const vence = new Date(m.lote.venceEn).toLocaleString('es-EC', { timeZone: 'America/Guayaquil', dateStyle: 'short', timeStyle: 'short' });
    return {
      ...base, type: 'template',
      template: {
        name: 'oferta_lote', language: { code: 'es' },
        components: [
          { type: 'body', parameters: [
            { type: 'text', text: `${m.lote.kg} kg de ${NOMBRES[m.lote.categoria] || m.lote.categoria}` },
            { type: 'text', text: vence },
            { type: 'text', text: String(m.ventanaMin) },
          ] },
          { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: `ACEPTAR:${m.ofertaId}` }] },
          { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: `RECHAZAR:${m.ofertaId}` }] },
        ],
      },
    };
  }
  if (m.tipo === 'codigo') {
    return { ...base, type: 'text', text: { body: `ReAlimenta: lote asignado (${m.lote.kg} kg de ${NOMBRES[m.lote.categoria] || m.lote.categoria}). Código de retiro: ${m.codigo}. Preséntelo en el local.` } };
  }
  return { ...base, type: 'text', text: { body: m.texto } };
}

/** Errores que no vale la pena reintentar (4xx de negocio), salvo 408 y 429. */
const esPermanente = (status) => status >= 400 && status < 500 && status !== 408 && status !== 429;

module.exports = { aGraphApi, esPermanente };
