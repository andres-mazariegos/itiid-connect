// Arma la aplicación Express: el orden de los middlewares importa.
import express from 'express';
import config from './config.js';
import { registrarPeticiones } from './bitacora.js';
import { ErrorHttp, manejarErrores } from './errores.js';
import {
  cors, encabezados, limiteGeneral, soloJson,
} from './seguridad.js';
import { cargarSesion, protegerCsrf } from './sesion.js';
import rutasAuth from './rutas/auth.js';
import rutasCoordinacion from './rutas/coordinacion.js';
import rutasDocente from './rutas/docente.js';
import rutasEstudiante from './rutas/estudiante.js';
import rutasSistema from './rutas/sistema.js';

export function crearApp() {
  const app = express();

  // Railway pone un proxy enfrente; así req.ip es la IP real del usuario
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use(registrarPeticiones); // 1. todo se anota en la bitácora
  app.use(encabezados);         // 2. encabezados de seguridad

  // 3. la API
  const api = express.Router();
  api.use(cors);
  api.use(limiteGeneral);
  api.use(soloJson);
  api.use(express.json({ limit: '10kb' }));
  api.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  api.use(protegerCsrf);
  api.use(cargarSesion);
  api.use('/', rutasSistema);
  api.use('/auth', rutasAuth);
  api.use('/', rutasEstudiante);
  api.use('/', rutasDocente);
  api.use('/', rutasCoordinacion);
  api.use((req, res, next) => next(new ErrorHttp(404, 'Esa ruta no existe en la API.')));
  app.use('/api', api);

  // 4. Raíz: solo dice qué es (la página vive en el repositorio del frontend)
  app.get('/', (req, res) => {
    res.json({ servicio: 'ITIID Connect API', salud: '/api/salud', documentacion: 'README.md del repositorio' });
  });
  app.use((req, res, next) => next(new ErrorHttp(404, 'No encontrado.')));

  app.use(manejarErrores);
  return app;
}
