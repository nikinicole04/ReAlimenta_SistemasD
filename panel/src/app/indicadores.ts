import { Component, OnInit, inject, signal } from '@angular/core';
import { DecimalPipe, PercentPipe } from '@angular/common';
import { Api, Indicadores } from './api';

@Component({
  selector: 'app-indicadores',
  imports: [PercentPipe, DecimalPipe],
  template: `
    <h2>Indicadores</h2>
    @if (datos(); as d) {
      <div class="cifras">
        <div class="cifra">Tasa de recuperación<b>{{ d.tasaRecuperacion === null ? '—' : (d.tasaRecuperacion | percent: '1.0-1') }}</b></div>
        <div class="cifra">Ajuste a la necesidad<b>{{ d.ajusteNecesidad === null ? '—' : (d.ajusteNecesidad | percent: '1.0-1') }}</b></div>
        <div class="cifra">Mediana de asignación<b>{{ d.medianaMinAsignacion === null ? '—' : (d.medianaMinAsignacion | number: '1.0-1') + ' min' }}</b></div>
        <div class="cifra">Kg a alimento animal o compostaje<b>{{ d.kgJerarquia | number: '1.0-1' }}</b></div>
      </div>
      <h2>Equidad esta semana (tope R5: 40 %)</h2>
      <table>
        <thead><tr><th>Fundación</th><th>Kg recibidos</th><th>Proporción</th></tr></thead>
        <tbody>
          @for (e of d.equidad; track e.fundacion) {
            <tr><td>{{ e.fundacion }}</td><td>{{ e.kg | number: '1.0-1' }}</td>
              <td [class.error]="e.proporcion > 0.4">{{ e.proporcion | percent: '1.0-1' }}</td></tr>
          }
        </tbody>
      </table>
    } @else { <p>Cargando…</p> }
  `,
})
export class IndicadoresVista implements OnInit {
  private api = inject(Api);
  datos = signal<Indicadores | null>(null);
  ngOnInit() { this.api.indicadores().subscribe((d) => this.datos.set(d)); }
}
