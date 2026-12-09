import { HttpClient, HttpHeaders, HttpInterceptorFn } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';

export type Rol = 'admin' | 'jefe_local' | 'coordinador';
export const CATEGORIAS = [
  { id: 'panaderia', nombre: 'Panadería' }, { id: 'lacteos', nombre: 'Lácteos' },
  { id: 'frutas_verduras', nombre: 'Frutas y verduras' }, { id: 'carnes', nombre: 'Carnes' }, { id: 'abarrotes', nombre: 'Abarrotes' },
];

export interface Lote { id: string; categoria: string; kg: string; vence_en: string; estado: string; intentos: number; fundacion: string | null; nivel_jerarquia: string | null; registrado_en: string; }
export interface Fundacion { id: string; nombre: string; contacto_nombre: string; personas_atendidas: number; refrigeracion: boolean; necesidad: Partial<Record<string, { kg: string; version: number }>>; }
export interface Indicadores { tasaRecuperacion: number | null; ajusteNecesidad: number | null; medianaMinAsignacion: number | null; kgRegistrados: number; kgAsignados: number; kgRetirados: number; kgJerarquia: number; equidad: { fundacion: string; kg: number; proporcion: number }[]; }

const CLAVE = 'realimenta.sesion';
function leerSesion(): { token: string; nombre: string; rol: Rol } | null {
  try { return JSON.parse(sessionStorage.getItem(CLAVE) || 'null'); } catch { return null; }
}

@Injectable({ providedIn: 'root' })
export class Api {
  private http = inject(HttpClient);
  readonly sesion = signal(leerSesion());
  readonly rol = computed(() => this.sesion()?.rol ?? null);

  login(email: string, clave: string) {
    return this.http.post<{ token: string; usuario: { nombre: string; rol: Rol } }>('/api/v1/auth/login', { email, clave }).pipe(tap((r) => {
      const s = { token: r.token, ...r.usuario };
      try { sessionStorage.setItem(CLAVE, JSON.stringify(s)); } catch { /* almacenamiento no disponible */ }
      this.sesion.set(s);
    }));
  }
  salir() { try { sessionStorage.removeItem(CLAVE); } catch { /* */ } this.sesion.set(null); }

  lotes() { return this.http.get<Lote[]>('/api/v1/lotes'); }
  /** La misma clave de idempotencia se reutiliza si el usuario reintenta el mismo formulario. */
  registrarLote(datos: object, claveIdempotencia: string): Observable<{ id: string }> {
    return this.http.post<{ id: string }>('/api/v1/lotes', datos, { headers: new HttpHeaders({ 'Idempotency-Key': claveIdempotencia }) });
  }
  retirar(id: string, codigo: string) { return this.http.post<{ id: string; horaLegible: string }>(`/api/v1/lotes/${id}/retiro`, { codigo }); }
  fundaciones() { return this.http.get<Fundacion[]>('/api/v1/fundaciones'); }
  declararNecesidad(fundacionId: string, categoria: string, kg: number, version?: number) {
    return this.http.put<{ kg: number; version: number }>(`/api/v1/fundaciones/${fundacionId}/necesidad`, { categoria, kg, version });
  }
  indicadores() { return this.http.get<Indicadores>('/api/v1/indicadores'); }
}

export const tokenInterceptor: HttpInterceptorFn = (req, next) => {
  const api = inject(Api);
  const token = api.sesion()?.token;
  return next(token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req);
};

export const nombreCategoria = (id: string) => CATEGORIAS.find((c) => c.id === id)?.nombre ?? id;
