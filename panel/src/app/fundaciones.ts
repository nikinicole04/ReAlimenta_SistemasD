import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, CATEGORIAS, Fundacion } from './api';

@Component({
  selector: 'app-fundaciones',
  imports: [FormsModule],
  template: `
    <h2>Necesidad declarada esta semana (kg)</h2>
    <div class="tabla-scroll"><table>
      <thead><tr><th>Fundación</th><th>Personas</th><th>Refrigeración</th>
        @for (c of categorias; track c.id) { <th>{{ c.nombre }}</th> }</tr></thead>
      <tbody>
        @for (f of fundaciones(); track f.id) {
          <tr>
            <td>{{ f.nombre }}</td><td>{{ f.personas_atendidas }}</td><td>{{ f.refrigeracion ? 'Sí' : 'No' }}</td>
            @for (c of categorias; track c.id) {
              <td><input type="number" min="0" style="width:72px" [value]="f.necesidad[c.id]?.kg ?? 0"
                   (change)="guardar(f, c.id, $any($event.target).value)"></td>
            }
          </tr>
        }
      </tbody>
    </table></div>
    @if (mensaje()) { <p [class]="error() ? 'error' : 'ok'">{{ mensaje() }}</p> }
  `,
})
export class Fundaciones implements OnInit {
  private api = inject(Api);
  categorias = CATEGORIAS;
  fundaciones = signal<Fundacion[]>([]); mensaje = signal(''); error = signal(false);
  ngOnInit() { this.cargar(); }
  cargar() { this.api.fundaciones().subscribe((f) => this.fundaciones.set(f)); }
  guardar(f: Fundacion, categoria: string, valor: string) {
    const version = f.necesidad[categoria]?.version;
    this.api.declararNecesidad(f.id, categoria, Number(valor), version).subscribe({
      next: () => { this.mensaje.set(`Necesidad de ${f.nombre} actualizada.`); this.error.set(false); this.cargar(); },
      // HTTP 409: otro usuario cambió el valor (control optimista); se muestra el valor actual
      error: (e) => { this.mensaje.set(e.status === 409 ? 'Otro usuario cambió este valor; se recargó el actual.' : 'No se pudo guardar.'); this.error.set(true); this.cargar(); },
    });
  }
}
