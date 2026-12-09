'use strict';
// Patrones de estabilidad: retroceso exponencial con jitter completo,
// circuit breaker y token bucket (Nygard, 2018; Vitillo, 2022).

/** espera = aleatorio(0, min(tope, base * 2^intento)) */
function retrocesoConJitter(intento, { baseMs = 1000, topeMs = 60000, aleatorio = Math.random } = {}) {
  const techo = Math.min(topeMs, baseMs * 2 ** intento);
  return Math.floor(aleatorio() * techo);
}

class CircuitBreaker {
  /**
   * @param {object} o umbral: proporción de fallos que abre; ventana: llamadas consideradas;
   *   minimo: llamadas mínimas antes de evaluar; esperaMs: tiempo abierto antes de probar.
   */
  constructor({ umbral = 0.5, ventana = 20, minimo = 10, esperaMs = 30000, pruebas = 3, ahora = () => Date.now() } = {}) {
    Object.assign(this, { umbral, ventana, minimo, esperaMs, pruebas, ahora });
    this.estado = 'cerrado'; this.resultados = []; this.abiertoEn = 0; this.enPrueba = 0;
  }
  puedeLlamar() {
    if (this.estado === 'abierto') {
      if (this.ahora() - this.abiertoEn >= this.esperaMs) { this.estado = 'semiabierto'; this.enPrueba = 0; }
      else return false;
    }
    if (this.estado === 'semiabierto') {
      if (this.enPrueba >= this.pruebas) return false;
      this.enPrueba += 1;
    }
    return true;
  }
  exito() {
    if (this.estado === 'semiabierto') { this.estado = 'cerrado'; this.resultados = []; return; }
    this.registrar(true);
  }
  fallo() {
    if (this.estado === 'semiabierto') { this.abrir(); return; }
    this.registrar(false);
    const fallos = this.resultados.filter(r => !r).length;
    if (this.resultados.length >= this.minimo && fallos / this.resultados.length >= this.umbral) this.abrir();
  }
  registrar(ok) { this.resultados.push(ok); if (this.resultados.length > this.ventana) this.resultados.shift(); }
  abrir() { this.estado = 'abierto'; this.abiertoEn = this.ahora(); this.resultados = []; }
}

class TokenBucket {
  constructor({ capacidad, tasaPorSegundo, ahora = () => Date.now() }) {
    Object.assign(this, { capacidad, tasa: tasaPorSegundo, ahora });
    this.tokens = capacidad; this.ultimo = ahora();
  }
  recargar() {
    const t = this.ahora();
    this.tokens = Math.min(this.capacidad, this.tokens + ((t - this.ultimo) / 1000) * this.tasa);
    this.ultimo = t;
  }
  tomar() { this.recargar(); if (this.tokens >= 1) { this.tokens -= 1; return 0; } return Math.ceil(((1 - this.tokens) / this.tasa) * 1000); }
}

/** Ejecuta una promesa con límite de tiempo. */
function conTimeout(promesa, ms, mensaje = 'timeout') {
  let t;
  return Promise.race([promesa, new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error(mensaje), { code: 'ETIMEOUT' })), ms); })])
    .finally(() => clearTimeout(t));
}

module.exports = { retrocesoConJitter, CircuitBreaker, TokenBucket, conTimeout };
