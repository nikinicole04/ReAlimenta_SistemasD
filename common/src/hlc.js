'use strict';
// Reloj lógico híbrido (Kulkarni et al., 2014): hora legible cercana a la física
// y coherente con la causalidad, para marcar actas y reportes.
class RelojHibrido {
  constructor(ahora = () => Date.now()) { this.ahora = ahora; this.l = 0; this.c = 0; }
  /** Evento local o envío */
  tick() {
    const pt = this.ahora();
    if (pt > this.l) { this.l = pt; this.c = 0; } else { this.c += 1; }
    return this.valor();
  }
  /** Recepción de una marca remota {l, c} */
  recibir(remoto) {
    const pt = this.ahora();
    const lAnterior = this.l;
    this.l = Math.max(lAnterior, remoto.l, pt);
    if (this.l === lAnterior && this.l === remoto.l) this.c = Math.max(this.c, remoto.c) + 1;
    else if (this.l === lAnterior) this.c += 1;
    else if (this.l === remoto.l) this.c = remoto.c + 1;
    else this.c = 0;
    return this.valor();
  }
  valor() { return { l: this.l, c: this.c, iso: new Date(this.l).toISOString() }; }
  static texto(v) { return `${v.l}.${String(v.c).padStart(4, '0')}`; }
}
module.exports = { RelojHibrido };
