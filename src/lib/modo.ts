// Modo demostración: la misma app compilada con `npm run build:demo` (archivo .env.demo) se publica en /demo y le habla
// a la API simulada del servidor de Centinela (/api/demo, datos 100 % simulados), nunca a api.telemet.com.ar. Se usa
// para las demostraciones y capturas de los videos. En ese modo no se mide nada (no es un registro real) y la sesión se
// guarda con otras claves, para que no se mezcle con la de un cliente en el mismo navegador.
export const ES_DEMO: boolean = import.meta.env.VITE_DEMO === '1';

/** Prefijo de las claves de la sesión en el dispositivo. */
export const PREFIJO_SESION: string = ES_DEMO ? 'centinela_demo_' : 'centinela_';
