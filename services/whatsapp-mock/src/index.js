'use strict';
// Simulador de la WhatsApp Cloud API para desarrollo, demostración y pruebas.
// - Recibe los mensajes que envía el emisor (mismo formato que la Graph API).
// - Muestra una bandeja por número de teléfono con los botones Aceptar / Rechazar.
// - Al pulsar un botón, envía al webhook de ReAlimenta un evento firmado con HMAC-SHA256, como Meta.
// Variables: PORT, WEBHOOK_URL, WHATSAPP_APP_SECRET, PROB_FALLO (0..1, simula errores 5xx de Meta).
const express = require('express');
const { config, firmar, uuidv7 } = require('@realimenta/common');

const app = express();
app.use(express.json());
const mensajes = []; // { wamid, para, tipo, texto, botones: [{titulo, payload}], recibido }
const webhookUrl = process.env.WEBHOOK_URL || 'http://localhost:3000/webhook/whatsapp';
let probFallo = Number(process.env.PROB_FALLO || 0);

function texto(m) {
  if (m.type === 'text') return m.text.body;
  if (m.type === 'template') {
    const p = m.template.components.find(c => c.type === 'body')?.parameters.map(x => x.text) || [];
    return `Hay un lote disponible para su fundación: ${p[0]}. Vence: ${p[1]}. Tiene ${p[2]} minutos para responder.`;
  }
  return JSON.stringify(m);
}

app.post('/:version/:phoneId/messages', (req, res) => {
  if (Math.random() < probFallo) return res.status(503).json({ error: { message: 'Servicio no disponible (simulado)', code: 2 } });
  const m = req.body;
  if (m?.messaging_product !== 'whatsapp' || !m.to) return res.status(400).json({ error: { message: 'mensaje inválido', code: 100 } });
  const botones = m.type === 'template'
    ? m.template.components.filter(c => c.type === 'button').map((b, i) => ({ titulo: i === 0 ? 'Aceptar' : 'Rechazar', payload: b.parameters[0].payload }))
    : [];
  const wamid = `wamid.${uuidv7()}`;
  mensajes.push({ wamid, para: m.to, tipo: m.type, texto: texto(m), botones, recibido: new Date().toISOString() });
  res.json({ messaging_product: 'whatsapp', contacts: [{ input: m.to, wa_id: m.to }], messages: [{ id: wamid }] });
});

/** Simula que el destinatario pulsa un botón: construye el webhook de Meta y lo firma. */
async function pulsar(de, payload, wamid = `wamid.${uuidv7()}`) {
  const cuerpo = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'waba', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { phone_number_id: config.whatsapp.phoneNumberId },
      messages: [{ from: de, id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), type: 'button', button: { payload, text: payload.split(':')[0] } }],
    } }] }],
  });
  const r = await fetch(webhookUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': firmar(cuerpo, config.whatsapp.appSecret) }, body: cuerpo });
  return { status: r.status, wamid };
}

app.post('/simular/boton', async (req, res) => {
  const { de, payload, wamid } = req.body || {};
  try { res.json(await pulsar(de, payload, wamid)); } catch (e) { res.status(502).json({ error: e.message }); }
});
app.get('/api/mensajes', (req, res) => res.json(req.query.para ? mensajes.filter(m => m.para === req.query.para) : mensajes));
app.delete('/api/mensajes', (_req, res) => { mensajes.length = 0; res.sendStatus(204); });
app.put('/api/fallos', (req, res) => { probFallo = Number(req.body?.prob || 0); res.json({ probFallo }); });

const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
app.get('/', (_req, res) => {
  const porNumero = {};
  for (const m of mensajes) (porNumero[m.para] ||= []).push(m);
  res.type('html').send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Simulador de WhatsApp · ReAlimenta</title><meta http-equiv="refresh" content="5">
<style>body{font-family:system-ui,sans-serif;margin:0;padding:16px;background:#f4f1ea;color:#1d1d1d}h1{font-size:18px}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(300px,1fr))}.tel{background:#fff;border:1px solid #ddd;border-radius:10px;padding:12px}
.msg{background:#e7f7d9;border-radius:8px;padding:8px;margin:8px 0;font-size:14px}small{color:#666}button{margin:4px 4px 0 0;padding:6px 10px;border:1px solid #888;border-radius:6px;background:#fff;cursor:pointer}</style></head>
<body><h1>Simulador de WhatsApp · ReAlimenta</h1><p><small>Se actualiza cada 5 s. Los botones envían un webhook firmado al sistema, igual que Meta.</small></p><div class="grid">
${Object.entries(porNumero).map(([tel, ms]) => `<div class="tel"><b>+${esc(tel)}</b>${ms.slice(-8).reverse().map(m => `<div class="msg">${esc(m.texto)}<br><small>${esc(m.recibido)}</small><br>
${m.botones.map(b => `<form method="post" action="/ui/pulsar" style="display:inline"><input type="hidden" name="de" value="${esc(tel)}"><input type="hidden" name="payload" value="${esc(b.payload)}"><button>${esc(b.titulo)}</button></form>`).join('')}</div>`).join('')}</div>`).join('') || '<p>Sin mensajes todavía.</p>'}
</div></body></html>`);
});
app.post('/ui/pulsar', express.urlencoded({ extended: false }), async (req, res) => { await pulsar(req.body.de, req.body.payload).catch(() => {}); res.redirect('/'); });

const puerto = Number(process.env.PORT || 4000);
app.listen(puerto, () => console.log(`Simulador de WhatsApp en http://localhost:${puerto}`));
