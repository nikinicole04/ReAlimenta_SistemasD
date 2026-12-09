import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Api } from './api';

@Component({
  selector: 'app-ingresar',
  imports: [FormsModule],
  template: `
    <h2>Ingresar</h2>
    <form class="tarjeta" (ngSubmit)="entrar()" style="max-width:380px">
      <label>Correo <input name="email" type="email" [(ngModel)]="email" required autocomplete="username"></label>
      <label>Clave <input name="clave" type="password" [(ngModel)]="clave" required autocomplete="current-password"></label>
      <button [disabled]="cargando()">Ingresar</button>
      @if (error()) { <p class="error">{{ error() }}</p> }
    </form>
  `,
})
export class Ingresar {
  private api = inject(Api); private router = inject(Router);
  email = ''; clave = ''; cargando = signal(false); error = signal('');
  entrar() {
    this.cargando.set(true); this.error.set('');
    this.api.login(this.email, this.clave).subscribe({
      next: () => this.router.navigateByUrl('/'),
      error: () => { this.error.set('Correo o clave incorrectos.'); this.cargando.set(false); },
    });
  }
}
