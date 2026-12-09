import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Api } from './api';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    @if (api.sesion(); as s) {
      <nav>
        <h1>ReAlimenta</h1>
        @if (s.rol === 'jefe_local') { <a routerLink="/lotes" routerLinkActive="activo">Lotes</a> }
        @if (s.rol === 'admin') { <a routerLink="/fundaciones" routerLinkActive="activo">Fundaciones y necesidad</a> }
        @if (s.rol !== 'coordinador') { <a routerLink="/indicadores" routerLinkActive="activo">Indicadores</a> }
        <span class="espacio"></span>
        <span>{{ s.nombre }}</span>
        <button class="sec" (click)="salir()">Salir</button>
      </nav>
    }
    <main><router-outlet /></main>
  `,
})
export class App {
  api = inject(Api);
  private router = inject(Router);
  salir() { this.api.salir(); this.router.navigateByUrl('/ingresar'); }
}
