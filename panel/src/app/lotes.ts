import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Api, CATEGORIAS, Lote, nombreCategoria } from './api';

const nuevaClave = () => crypto.randomUUID();

@Component({
  selector: 'app-lotes',
  imports: [FormsModule, DatePipe],
  template: `
    <h2>Registrar lote</h2>
    <form class="tarjeta" (ngSubmit)="registrar()">
      <label>Categoría
        <select name="categoria" [(ngModel)]="categoria" required>
          @for (c of categorias; track c.id) { <option [value]="c.id">{{ c.nombre }}</option> }
        </select>
      </label>
      <label>Kilogramos <input name="kg" type="number" min="0.1" step="0.1" [(ngModel)]="kg" required></label>
      <label>Vence <input name="vence" type="datetime-local" [(ngModel)]="vence" required></label>
      <label class="check"><input name="apto" type="checkbox" [(ngModel)]="apto"> El producto es apto para consumo (art. 14)</label>
      <label class="check"><input name="fecha" type="checkbox" [(ngModel)]="fechaVisible"> La fecha de vencimiento es visible (art. 15)</label>
      <button [disabled]="enviando() || !apto || !fechaVisible">Registrar</button>
      @if (mensaje()) { <p [class]="mensajeError() ? 'error' : 'ok'">{{ mensaje() }}</p> }
    </form>

    <h2>Lotes recientes</h2>
    <div class="tabla-scroll"><table>
      <thead><tr><th>Registrado</th><th>Categoría</th><th>Kg</th><th>Estado</th><th>Fundación</th><th>Retiro</th></tr></thead>
      <tbody>
        @for (l of lotes(); track l.id) {
          <tr>
            <td>{{ l.registrado_en | date: 'short' }}</td>
            <td>{{ nombre(l.categoria) }}</td>
            <td>{{ l.kg }}</td>
            <td><span class="estado">{{ l.estado }}{{ l.estado === 'ofertado' ? ' (intento ' + l.intentos + ')' : '' }}{{ l.nivel_jerarquia ? ': ' + l.nivel_jerarquia : '' }}</span></td>
            <td>{{ l.fundacion ?? '—' }}</td>
            <td>
              @if (l.estado === 'asignado') {
                <input #codigo placeholder="Código" size="7" inputmode="numeric">
                <button class="sec" (click)="retirar(l.id, codigo.value)">Confirmar</button>
              }
            </td>
          </tr>
        } @empty { <tr><td colspan="6">Sin lotes todavía.</td></tr> }
      </tbody>
    </table></div>
  `,
})
export class Lotes implements OnInit {
  private api = inject(Api);
  categorias = CATEGORIAS; nombre = nombreCategoria;
  categoria = 'panaderia'; kg = 5; vence = ''; apto = false; fechaVisible = false;
  private clave = nuevaClave();
  lotes = signal<Lote[]>([]); enviando = signal(false); mensaje = signal(''); mensajeError = signal(false);
  private timer?: ReturnType<typeof setInterval>;

  ngOnInit() { this.cargar(); this.timer = setInterval(() => this.cargar(), 5000); }
  ngOnDestroy() { clearInterval(this.timer); }
  cargar() { this.api.lotes().subscribe((l) => this.lotes.set(l)); }

  registrar() {
    this.enviando.set(true);
    const datos = { categoria: this.categoria, kg: Number(this.kg), venceEn: new Date(this.vence).toISOString(), apto: this.apto, fechaVisible: this.fechaVisible };
    this.api.registrarLote(datos, this.clave).subscribe({
      next: () => {
        this.aviso('Lote registrado. Se ofrecerá a la fundación con mayor necesidad.', false);
        this.clave = nuevaClave(); this.apto = false; this.fechaVisible = false; this.cargar();
      },
      // Se conserva la misma clave: reintentar no duplica el lote
      error: (e) => this.aviso(e.error?.error ?? 'No se pudo registrar; puede reintentar sin duplicar el lote.', true),
    }).add(() => this.enviando.set(false));
  }
  retirar(id: string, codigo: string) {
    this.api.retirar(id, codigo).subscribe({
      next: (a) => { this.aviso(`Retiro confirmado; acta generada (${new Date(a.horaLegible).toLocaleString()}).`, false); this.cargar(); },
      error: (e) => this.aviso(e.error?.error ?? 'No se pudo confirmar el retiro.', true),
    });
  }
  private aviso(t: string, error: boolean) { this.mensaje.set(t); this.mensajeError.set(error); }
}
