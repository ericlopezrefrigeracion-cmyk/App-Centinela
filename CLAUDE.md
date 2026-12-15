# Centinela (App-Centinela) — instrucciones permanentes para Claude Code

Este archivo se carga en cada sesión. Leelo siempre antes de trabajar, también después de una compactación.

Webapp (PWA) para que los clientes de Telemet monitoreen la temperatura de todo lo que depende de ella (cámaras y heladeras, salas de servidores, medicamentos y vacunas…): equipos con su
estado, detalle con gráfico, configuración de rangos, alertas, históricos con reporte PDF y perfil. Las cuentas y los
equipos viven en la API externa `https://api.telemet.com.ar` (de Telemet, fuera de este repo y de este servidor; no se
puede cambiar desde acá). No es parte de ClimaDesk: otro negocio, otro servidor.

Desde el 04/12/2026 el mismo dominio sirve además lo propio de Eric (carpetas `servidor/` y `sitio/`):
- `/martin`: landing pública del personaje Martín (indexable), con captura de UTM (`sitio/martin`, `sitio/src/landing`).
- `/api`: API propia (`servidor/`, Express + Postgres, imagen en GHCR): registros de la landing con su atribución,
  medición (cada registro se le avisa a Web-redes con sus UTM, y GA4 por Measurement Protocol; cola del módulo
  cliente-altoqueads; desde el 05/12/2026 Centinela no habla con AltoqueAds: no tiene publicidad paga), superadmin con Google
  Authenticator, casilla de correo (Resend) e integraciones cifradas. Por su cuenta, a Telemet solo le pregunta
  `GET /app/perfil` y `GET /app/equipos` con el token del cliente (identificarlo); todo lo demás que le llega a Telemet
  es lo que pide la app, por el proxy.
- `/admin`: superadmin (`sitio/`): Clientes, Bajas, Avisos, Registros, Correo, Parámetros, Integraciones (con ARCA), Bitácora y Servidor
  (nombres, orden y aspecto de los demás paneles desde el 10/12/2026; los de antes redirigen)
  (D3: muestras por minuto en la base, 180 días; lo del host lo deja `deploy/monitor.sh` en
  `/var/lib/centinela-monitor/servidor.json`, montado solo lectura). Toda pantalla lleva su `GuiaAyuda` (D8, lo vigila
  `sitio/test/servidor.test.tsx`) y el aviso de versión nueva va abajo (D7, `AvisoVersion`).
- Desde el 08/12/2026, lo comercial (`servidor/src/comercial/`): suscripción anual por equipo con Mercado Pago (desde el
  15/12/2026, un preapproval por equipo con su propio checkout: `suscripciones.ts`; cada pedido es la compra de un
  equipo, sin descuento por cantidad, con su envío y despacho: `pedidos.ts`), factura de ARCA (una por cobro), licencias, bajas; `/suscripcion` y `/legales/*` (`sitio/`). Y el **proxy de Telemet** (`/api/telemet`,
  `servidor/src/rutas/proxyTelemet.ts`): la app le habla a Telemet por ahí (`.env.production`) y ahí se aplica la
  vigencia de cada equipo (`comercial/vigencia.ts`). El token del cliente se reenvía y nunca se guarda ni se loguea.
  Decisiones en `docs/superadmin-decisiones.md`.
- Desde el 15/12/2026, las **alertas de los equipos** (`servidor/src/avisos/`): Telemet manda cada alerta firmada a
  `POST /api/webhooks/telemet` (`telemet.ts`, dedupe en `eventos_telemet`) y Centinela la manda por email (a todos los
  destinatarios) y por WhatsApp con Twilio (`twilio.ts`: plantillas UTILITY creadas y mandadas a aprobar solas, una por
  tipo, `textos.ts`), todo por `enviarAviso` (`avisos.ts`), que bloquea los equipos no vigentes. El número es propio de
  Centinela (no el de ClimaDesk); el webhook entrante del número se apunta solo si está vacío. Detalle en PROGRESO.
La app de la raíz también recibe PRs del equipo de Telemet: lo propio de Eric va en `servidor/` y `sitio/`; en la app
solo se agregó `src/lib/medicionRegistro.ts` (llamadas en Registro, VerificarEmail y main), `.env.production` (URL
del proxy), `src/componentes/AvisoSuscripcion.tsx` (montado en App), `src/componentes/WhatsAppEquipo.tsx` (montado solo
en EquipoDetalle: número de WhatsApp de las alertas, desde el 15/12/2026) y el destino del botón Agregar de Equipos.

## Dónde vive

- Producción directa (no hay staging): `https://clientes.telemet.com.ar`, VPS DigitalOcean 137.184.10.166 (512 MB +
  2 GB de swap), carpeta `/opt/centinela`. Clave de acceso `~/.ssh/acceso_centinela` (usuario root, siempre con
  `-o IdentitiesOnly=yes`); el deploy usa su propia clave (secreto `VPS_SSH_KEY`).
- En el servidor: nginx (sirve `publicado/actual`, la versión publicada de una vez por `deploy/publicar-web.sh`; pasa `/api` a la API; cabeceras por zona en `nginx/cabeceras*.conf`), certbot
  (renueva por webroot cada 12 h), Postgres y la API. Secretos en `/opt/centinela/.env` (600; los genera
  `deploy/desplegar.sh` la primera vez) o cifrados en Integraciones. Backup diario cifrado (`backup/`) y monitor cada
  5 minutos (`deploy/monitor.sh`). El DNS de `telemet.com.ar` está en Cloudflare: `clientes` va en "DNS only" (con el proxy
  naranja falla la validación de Let's Encrypt).
- Stack: Vite + React 19 + TypeScript + react-router, axios, Vitest y oxlint. Repo público
  `ericlopezrefrigeracion-cmyk/App-Centinela` (el VPS lo clona por HTTPS sin credenciales).

## Deploy

Push a `main` → `.github/workflows/deploy.yml`: jobs en paralelo de la app, `servidor/` (tests contra Postgres real) y
`sitio/`; imagen de la API a GHCR; por SSH, `git reset` en `/opt/centinela`, `deploy/servidor.sh` (estándar A),
`deploy/desplegar.sh` (secretos, base, migraciones, seed, API, backup y monitor), `nginx -t` con vuelta atrás, `docker compose
up -d` y recarga de nginx, prueba semanal de renovación del SSL; la web (un `web.tgz`) se arma en
`publicado/versiones/<sha>` y se cambia el enlace `publicado/actual` de una vez (B6); verificación en el dominio (versión
nueva, ruta profunda, robots, noindex, cabeceras, /suscripcion y /legales) y, si falla, vuelve el enlace a la anterior. Todo push dispara el deploy (también los de documentación). Los
deploys hacen fila (nunca se cancelan); se puede correr a mano (`workflow_dispatch`).

## Fuentes de verdad

1. `docs/PROGRESO.md`: estado, decisiones con fecha y pendientes. Actualizalo al terminar cada cambio.
2. `README.md`: tecnología, estructura, comandos y qué estándares aplican y cuáles no (sin backend propio).
3. `../ESTANDARES.md` (carpeta de proyectos): estándares comunes. Centinela es la referencia de G1 a G4 (interfaz e
   impresión); toda mejora que valga para los demás se anota ahí.

## Reglas que no se negocian

- **Secretos**: nunca pedirlos, mostrarlos, loguearlos ni commitearlos (el repo es público). La sesión del usuario la
  da la API de Telemet; los secretos propios (base, MASTER_KEY, Resend, token de Web-redes, GA4) van solo en el `.env` del
  servidor o cifrados en Integraciones.
- **La API es de Telemet**: no tenemos acceso a `api.telemet.com.ar`; si algo necesita un cambio ahí, se reporta.
  Por eso la sesión va en `localStorage` (deuda aceptada) y el PDF se arma en el navegador.
- **Colores solo por variables CSS** (`src/estilos.css`, expuestas como `C.*` en `src/lib/tema.ts`): nunca un hex
  suelto ni concatenar alfa a un color (`col + '22'` rompe con `var(--…)`); para fondos suaves están los tokens
  `*Fondo`. Tema por defecto Auto, con selector Claro / Auto / Oscuro guardado en el dispositivo.
- **Íconos SVG** de `src/componentes/iconos.tsx`, nunca emojis (lo vigila `src/lib/guardian.test.ts`).
- **Fechas, horas y números solo por `src/lib/formato.ts`**: hora de Buenos Aires, 24 h, coma decimal y signo menos
  (lo vigila el guardián).
- **Reportes PDF** (`src/lib/reportes.ts`): siempre claros, A4, HTML escapado (un nombre de equipo con `<script>`
  llegó a ejecutarse) y sin `<script>` ni `onclick` en el HTML del reporte (hereda la CSP); la pestaña se abre en el
  mismo toque, antes de cualquier `await` (Safari la bloquea si no).
- **Campos de temperatura**: `inputMode="decimal"` + botón ±, coma a punto; nunca `type="number"`.
- **Host mixto** (desde 04/12/2026): la app, `/admin` y `/api` llevan `noindex` en la cabecera (y la meta); `/martin`
  se indexa; `robots.txt` (lo arma el build del sitio) solo bloquea `/api/` en el grupo `*` (si bloqueara lo privado,
  Google no vería el noindex) y los rastreadores de IA solo leen lo publicado y `/llms.txt` (ESTANDARES F18,
  `servidor/src/lib/legibleCentinela.ts`). Cabeceras de
  seguridad (CSP incluida) por zona: `nginx/cabeceras.conf` (app), `-landing`, `-admin` (superadmin y API), con
  `cabeceras-base.conf` común; cada `location` incluye uno.
- Comentarios de código y textos en castellano rioplatense.

## Forma de trabajo

- Commit y push a `main` al terminar cada cambio (mensaje en español). Antes de pushear, `gh run list -L 1`: nunca
  encima de un deploy en curso. Seguir el deploy hasta que termine en verde.
- Tests (Vitest) para todo lo nuevo, con valores esperados calculados aparte. Corren en CI, no en local;
  `npm run typecheck` sí, localmente, antes de commitear. No testear el texto exacto de fechas formateadas (Node y
  Chrome difieren).
- Nada a mano en el servidor: todo va en el repo (`deploy/servidor.sh`, `docker-compose.yml`, `nginx/`).
- Solo detenerse si falta algo que únicamente Eric puede dar (un secreto, un login), y seguir con todo lo demás.
