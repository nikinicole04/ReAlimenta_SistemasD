import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { Api } from './api';
import { Ingresar } from './ingresar';
import { Lotes } from './lotes';
import { Fundaciones } from './fundaciones';
import { IndicadoresVista } from './indicadores';

const conSesion = () => inject(Api).sesion() ? true : inject(Router).parseUrl('/ingresar');
const inicio = () => {
  const rol = inject(Api).rol();
  return inject(Router).parseUrl(rol === 'jefe_local' ? '/lotes' : rol === 'admin' ? '/fundaciones' : '/ingresar');
};

export const rutas: Routes = [
  { path: 'ingresar', component: Ingresar },
  { path: 'lotes', component: Lotes, canActivate: [conSesion] },
  { path: 'fundaciones', component: Fundaciones, canActivate: [conSesion] },
  { path: 'indicadores', component: IndicadoresVista, canActivate: [conSesion] },
  { path: '**', canActivate: [inicio], children: [] },
];
