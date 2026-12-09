import { bootstrapApplication } from '@angular/platform-browser';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { App } from './app/app';
import { rutas } from './app/rutas';
import { tokenInterceptor } from './app/api';

bootstrapApplication(App, {
  providers: [provideRouter(rutas), provideHttpClient(withInterceptors([tokenInterceptor]))],
}).catch((e) => console.error(e));
