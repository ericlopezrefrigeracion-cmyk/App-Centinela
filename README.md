# Centinela

Aplicación web (PWA) para que los clientes de Telemet monitoreen la temperatura de sus equipos de frío.
Producción: https://clientes.telemet.com.ar

## Tecnología

- **Vite + React 19 + TypeScript**, con React Router.
- Axios contra la API externa `https://api.telemet.com.ar` (no es parte de este repo).
- Sin base de datos propia: la sesión se guarda en `localStorage` (`centinela_token`,
  `centinela_refresh_token`, `centinela_usuario`) y el token se renueva solo (`src/lib/api.ts`).
- Gráficos en SVG propio; reportes PDF con el diálogo de impresión del navegador (`src/lib/reportes.ts`).
- Se instala como app: `public/manifest.json`, íconos y metas de Apple en `index.html`. No hay service worker.
- **Dos temas automáticos** según el modo del teléfono o la computadora (`prefers-color-scheme`):
  oscuro "Grafito" y claro "Clara". Los colores son variables CSS en `src/estilos.css`; `src/lib/tema.ts`
  las expone como `C.*` (`var(--c-…)`) para los estilos en línea, así el cambio es en vivo. Tipografía Inter.
- **Selector de tema Claro / Auto / Oscuro** (por defecto Auto) en el Perfil y en el botón de ícono del encabezado
  de Equipos (`src/componentes/SelectorTema.tsx`). Sin backend propio, se guarda solo en el dispositivo (localStorage
  `tema`). Con Claro u Oscuro se pone `data-theme` en `<html>`, que manda sobre `prefers-color-scheme`;
  `public/tema-inicial.js` lo aplica antes de pintar (sin parpadeo). Lógica pura en `src/lib/preferenciaTema.ts`,
  navegador en `src/lib/temaNavegador.ts`, tests en `src/lib/preferenciaTema.test.ts`.
- Íconos SVG de trazo en `src/componentes/iconos.tsx` (nada de emojis; lo vigila `src/lib/guardian.test.ts`).
- Fechas, horas y números solo por `src/lib/formato.ts`: hora de Buenos Aires, 24 h, coma decimal y signo menos.
- Reportes PDF siempre claros, en A4 (`src/lib/reportes.ts`).
- App privada: `noindex` (meta y cabecera `X-Robots-Tag`; host mixto: `robots.txt` no la bloquea en el grupo `*`, sí a
  los rastreadores de IA, que solo leen /martin, los legales y `/llms.txt`).

## Estructura

```
index.html            página base (manifest, theme-color, metas de instalación)
public/               manifest, íconos y favicon
src/App.tsx           navegación: direcciones y pantallas con y sin sesión
src/pantallas/        una pantalla por archivo (Equipos, Alertas, Historicos, Perfil, Login, ...)
src/componentes/      modal de avisos, barra de pestañas, encabezado, botones, campos
src/lib/              API, servicios, lógica (estado de equipos, validaciones, gráficos) y sus tests
nginx/, docker-compose.yml, init-ssl.sh   servidor (nginx + certbot) en el VPS; cabeceras en nginx/cabeceras.conf
```

Direcciones: `/`, `/alertas`, `/historicos`, `/perfil`, `/login`, `/registro`, `/verificar-email`, `/restablecer`,
`/equipo/agregar`, `/equipo/:id` y `/equipo/configurar/:id`. nginx devuelve `index.html` para todas.

## Comandos

```bash
npm install
npm run dev        # servidor local (http://localhost:5173)
npm run typecheck  # tsc
npm run lint       # oxlint
npm test           # Vitest (lo corre GitHub Actions en cada push y PR)
npm run build      # genera dist/
```

## Publicación

Cada push a `main` corre `.github/workflows/deploy.yml`: instala, revisa tipos, lint, tests, arma `dist/`,
lo sube al VPS (`/opt/centinela/dist`, servido por nginx) y verifica que el dominio sirva la versión nueva.
Los PR (por ejemplo los de Dependabot) corren las mismas verificaciones sin desplegar.

## Estándares comunes (`Proyectos/ESTANDARES.md`)

Desde el 04/12/2026 Centinela tiene API, base y superadmin propios (`servidor/`, `sitio/`), así que aplican casi todos.
La tabla de cumplimiento, estándar por estándar y con el motivo de lo que no aplica, está en `docs/PROGRESO.md`
(revisión del 08/12/2026). La app de clientes de la raíz cumple los de interfaz (D6, D7, E7 del navegador, G1 a G4).

A4 (2026-11-20): el deploy entra con su propia clave (secreto `VPS_SSH_KEY`); las claves compartidas viejas se
sacaron del servidor.

Instrucciones para Claude Code en `CLAUDE.md`; estado, decisiones y pendientes en `docs/PROGRESO.md`.
