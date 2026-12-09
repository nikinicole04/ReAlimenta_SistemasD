'use strict';
// Reloj lógico de Lamport (1978). Garantiza: si a -> b, entonces L(a) < L(b).
class RelojLamport {
  constructor(inicial = 0) { this.t = inicial; }
  /** Evento local o envío de mensaje: L = L + 1 */
  tick() { this.t += 1; return this.t; }
  /** Recepción: L = max(L_local, L_recibido) + 1 */
  recibir(remoto) {
    const r = Number(remoto) || 0;
    this.t = Math.max(this.t, r) + 1;
    return this.t;
  }
  get valor() { return this.t; }
}
/** Orden total (L, idNodo): nunca hay empate entre dos eventos. */
function compararTotal(a, b) {
  if (a.l !== b.l) return a.l - b.l;
  return a.nodo < b.nodo ? -1 : a.nodo > b.nodo ? 1 : 0;
}
module.exports = { RelojLamport, compararTotal };
