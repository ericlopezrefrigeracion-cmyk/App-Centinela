# Centinela — progreso, decisiones y pendientes

Primer commit: 2026-03-20 (app Expo / React Native para Android). Web desde 2026-09-21; reescrita con Vite + React +
TypeScript el 2026-11-19.


## Alertas de los equipos por WhatsApp y email (15/12/2026, decisiones de Eric)

Telemet (Carlos) ya manda cada alerta de un equipo como un aviso firmado (contrato en `docs/pedido-telemet.md` 3.3). Del
lado de Centinela:

- **Receptor** `POST /api/webhooks/telemet` (`rutas/webhooks.ts`, `avisos/telemet.ts`): firma HMAC-SHA256 sobre el
  cuerpo crudo (`app.ts` lo guarda para Resend y Telemet), con el secreto actual o el anterior; ventana de 5 minutos;
  faltan cabeceras o el formato no es el del contrato → 400; hora o firma → 401; sin secreto cargado → 503. Cada aviso
  se guarda en `eventos_telemet` (migración 016) con `INSERT … ON CONFLICT (id) DO NOTHING`: un reintento o duplicado no
  entra dos veces. 200 apenas se guarda y el aviso al cliente sale en segundo plano (`enSegundoPlano`; si la API se
  reinicia en el medio, la tarea "Avisos de Telemet pendientes" lo retoma). Tipo de aviso o de alerta desconocido (los
  otros eventos del contrato: `cuenta.alta`, `equipo.vinculado`…) → 200 y a la bitácora, sin mandar nada.
- **Secreto**: en Integraciones ("Avisos de Telemet: secreto del webhook"), cifrado; no se puede verificar al guardarlo
  (lo dice la ayuda). Al reemplazarlo, el anterior se guarda solo y vale 7 días más (rotación sin perder avisos).
- **Qué sale**: un solo `enviarAviso` por aviso (`tipo: 'alerta_equipo'`, que ya bloquea los equipos no vigentes):
  email a todos los destinatarios que manda Telemet (cada uno por separado) y WhatsApp al número del equipo. Una cuenta
  que todavía no abrió Centinela no se bloquea (regla de `avisos.ts`) y queda anotada.
- **Política de avisos viejos** (Eric): si `ocurrido_en` tiene más de 30 minutos, se guarda y sale el email pero no el
  WhatsApp; y una apertura (temperatura alta/baja/crítica, sin conexión, sensor sin lectura) no se manda si ya llegó el
  cierre del mismo episodio (mismo equipo y mismo `inicio`, ±60 s).
- **Textos** (`avisos/textos.ts`): los de la tabla del informe de Telemet, ajustados a las reglas de Meta para UTILITY
  (una plantilla por tipo con datos concretos, nunca empezar ni terminar con variable, palabras fijas suficientes, sin
  promoción). Hora de Buenos Aires ("13/12/2026 a las 15:00"), coma decimal y signo menos y duración = fin − inicio en
  palabras (`lib/fecha.ts`). El email lleva el mismo texto. Primera versión sin el enlace a las lecturas (decidido).
- **WhatsApp por Twilio** (`avisos/twilio.ts`, documentación oficial de Messages, Content y Senders API v2 leída hoy):
  Account SID, Auth Token y número remitente se cargan juntos en Integraciones y se verifican contra Twilio (la cuenta
  responde y el número es un remitente de WhatsApp de esa cuenta); si no, no se guardan. Lo derivado se configura solo
  al guardar, al arrancar y cada hora (D4): las 9 plantillas (8 tipos de alerta + la confirmación) se crean por nombre
  sin duplicar, se mandan a aprobación como UTILITY y se anota su estado (se ve en Integraciones; si Meta pasa una a
  MARKETING, deja de usarse); el webhook entrante del número se apunta a `/api/webhooks/twilio/entrante` **solo si está
  vacío** (si tiene el de otro sistema no se toca y se avisa). Mientras una plantilla no está aprobada, ese WhatsApp
  queda "sin_canal" en la bitácora y el email sale igual. Errores de Twilio a la bitácora, sin reintentar. Tope de Meta:
  250 destinatarios distintos en 24 horas (`LIMITE_DESTINATARIOS_DIA`; pasado eso, "limite"). El estado de cada mensaje
  llega a `/api/webhooks/twilio/estado` (firma de Twilio): no entregado → bitácora con el código de Meta.
- **Respuestas al número** (decisión de Eric: número propio de Centinela, aparte del de ClimaDesk): quedan en
  `whatsapp_recibidos` y se leen en Avisos, sin bot. "BAJA" (o STOP) borra el número de sus equipos y se le confirma.
- **Número por equipo** (`whatsapp_equipos`, E.164 validado): lo carga solo el propietario (Telemet lo confirma con el
  token: rol `propietario` en `GET /app/equipos`) desde el detalle del equipo en la app (`src/componentes/WhatsAppEquipo.tsx`,
  montado solo en `EquipoDetalle`). Al cargarlo sale la confirmación (opt-in, plantilla UTILITY); si la plantilla todavía
  no está aprobada queda pendiente y sale sola cuando Meta la aprueba.
- **Superadmin**: sección **Avisos** (después de Bajas) con los avisos recibidos por equipo y qué salió por email y
  WhatsApp, cada WhatsApp con su estado y las respuestas, con su GuiaAyuda; los números de un cliente en su ficha
  ("WhatsApp de las alertas"); tarjetas en Integraciones con el semáforo.
- Tests: `servidor/test/avisosTelemet.test.ts` (vector de firma del informe, ejemplo de firma de la documentación de
  Twilio, dedupe, vigencia, tipos desconocidos, secreto anterior, política de avisos viejos y episodios, plantillas
  idempotentes, webhook ajeno, límite, BAJA, número por equipo) y `src/componentes/WhatsAppEquipo.test.tsx`.

**Número de WhatsApp de Centinela (15/12/2026, con el ok de Eric para gastar solo en esto, tope US$ 3 por mes)**:
- **Comprado**: número local de EE.UU. terminado en **1965** (Colstrip, MT; SMS, MMS y voz; sin requisito de domicilio),
  **US$ 1,15 por mes**, en la misma cuenta de Twilio que ClimaDesk (cuenta Full, activa; SID del número `PN1c0b…2e46`).
  Sin webhooks de SMS ni de voz. Por qué no uno argentino: Twilio no vende móviles de Argentina (el recurso
  `AvailablePhoneNumbers/AR/Mobile` no existe), los locales argentinos son solo de voz, cuestan US$ 8 por mes y piden
  documentación con domicilio en la zona del prefijo (paquete regulatorio); el local de EE.UU. es lo habitual y recibe
  por SMS el código de Meta, que se lee con la API de Twilio (el número es de la cuenta).
- **Remitente de WhatsApp**: pedido con Senders API v2 (`POST /v2/Channels/Senders`, `waba_id` de la WABA de ClimaDesk,
  `verification_method: sms`, nombre visible "Centinela"), SID `XE7fb2778884a3a761333208e19e954b81`. Quedó **OFFLINE con el
  error 63104** de Meta ("Phone Numbers Count Exceeded Limit Per Business"): la WABA ya tiene el máximo de números. Tiene
  3: el de ClimaDesk (…2872), otro "Eric Lopez Climatizacion" (…7654, ONLINE, sin webhook, tope 250 destinatarios por día,
  o sea negocio sin verificar) y uno sin nombre (…8886) apuntado a `orionwhapp.cloud` (ajeno). No llegó ningún código
  por SMS. No se tocó ninguno de los otros remitentes, ni plantillas ni webhooks de ClimaDesk.
- **Credenciales no cargadas todavía en Integraciones**: con el remitente OFFLINE el semáforo diría "Funciona" sin
  poder mandar nada. Además, la sincronización horaria de plantillas de ClimaDesk (`plantillasMeta.ts`,
  `sincronizarPlantillasMeta`) importa a su catálogo, como activas, todas las plantillas nuevas de la cuenta de Twilio:
  las 9 `centinela_*_v1` aparecerían en Configuración → WhatsApp → Plantillas de ClimaDesk. Antes de cargar conviene
  que ClimaDesk ignore el prefijo `centinela_` (decisión pendiente; no se tocó ClimaDesk).
- **Sigue**: Eric verifica el negocio en Meta (sube el tope de números) o elige cuál de …7654 / …8886 borrar en WhatsApp
  Manager; después se borra el remitente fallido y se vuelve a registrar el 1965 (el código de Meta se lee de los
  mensajes recibidos del número), y se cargan las credenciales con un pipe de SSH ClimaDesk → Centinela sin que pasen
  por el chat (ver la verificación de `PUT /integraciones/twilio`).
- **16/12/2026, con el ok de Eric para borrar el …8886**: listado con Senders API v2 (`GET /v2/Channels/Senders?Channel=whatsapp`), el …8886 era `whatsapp:+14155238886`, **el número del sandbox de Twilio** (compartido por Twilio con todas las cuentas), anotado como remitente de esta cuenta (`XE18b5…d6534`, sin nombre, webhook a `orionwhapp.cloud`). Se borró con `DELETE /v2/Channels/Senders/{Sid}` (204; después 404). Se borró el remitente fallido `XE7fb2…4b81` y se volvió a pedir el 1965 como "Centinela" (`XE2a73…5906`): **otra vez OFFLINE con 63104**. Ese número no ocupaba lugar en Meta: el tope de un negocio sin verificar es **2 números registrados** (documentación de Meta, "Registered number cap"; verificado, o con límite de 2.000, sube solo a 20) y los dos son …2872 (ClimaDesk) y …7654. Meta no deja borrar un número por API (solo en WhatsApp Manager, un admin del portfolio). Se borró también el remitente `XE2a73…5906` para no dejar uno fallido: hoy la cuenta tiene solo …2872 y …7654, ONLINE, sin cambios. Twilio **no se cargó** en Integraciones (la verificación exige que el número sea remitente de WhatsApp de la cuenta) y no se creó ninguna plantilla. ClimaDesk ya ignora las plantillas `centinela_` (commit `690cd873`, desplegado: verificado en la imagen en producción). Fuentes leídas hoy: https://www.twilio.com/docs/whatsapp/api/senders, https://www.twilio.com/docs/whatsapp/self-sign-up, https://developers.facebook.com/docs/whatsapp/cloud-api/phone-numbers (cap de números y borrado), https://www.twilio.com/docs/errors/63104.
- **Sigue (16/12)**: Eric verifica el negocio en Meta (o borra él el …7654 en WhatsApp Manager); con el lugar libre, se crea el remitente del 1965 (`POST /v2/Channels/Senders`, `waba_id` 25217425301289182, `verification_method: sms`, nombre "Centinela"), el código se lee de los SMS recibidos por el número y se manda con `POST /v2/Channels/Senders/{Sid}` (`configuration.verification_code`), y recién con el remitente ONLINE se cargan las credenciales en Integraciones.
- Fuentes (leídas el 15/12/2026): Senders API v2 https://www.twilio.com/docs/whatsapp/api/senders · Self Sign-up y
  remitentes adicionales en la misma WABA https://www.twilio.com/docs/whatsapp/self-sign-up · error 63104
  https://www.twilio.com/docs/errors/63104 · AvailablePhoneNumbers
  https://www.twilio.com/docs/phone-numbers/api/availablephonenumberlocal-resource · IncomingPhoneNumbers
  https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource · requisitos de Argentina
  https://www.twilio.com/en-us/guidelines/ar/regulatory · precios https://www.twilio.com/en-us/sms/pricing/us y
  https://www.twilio.com/en-us/voice/pricing/ar (confirmados con la Pricing API: EE.UU. local US$ 1,15; Argentina local
  US$ 8).

**Falta (de Eric)**: verificar el negocio en Meta para subir el tope de números (arriba, 16/12); cargar el secreto de Telemet en Integraciones
(Carlos); avisarle a Carlos que active el envío
(`INTEGRACION_WEBHOOK_URL`, `_SECRETO` y `INTEGRACION_WEBHOOK_ACTIVO`). Después: probar con un equipo de prueba
(desenchufar → sin conexión; enchufar → reconectado) y mirar Avisos. **Después**: el enlace a las lecturas.

## Un equipo por pedido, sin descuento por cantidad (15/12/2026, segunda decisión de Eric del día)

Reemplaza lo de abajo en la compra: ya no se elige la cantidad. **Cada compra es un equipo** con su suscripción anual y su
checkout; para sumar otro, otra compra. **Sin descuento por cantidad** por ahora.

- **Migración 017** (se frena si hubiera un pedido de más de un equipo; en producción no había ninguno): `pedidos` sin
  `cantidad`, `total` ni `descuento_pct`; `suscripciones` sin `numero` y con una sola por pedido (`UNIQUE (pedido_id)`);
  el parámetro `comercial` sin `descuentos` ni `maxPorPedido`. El precio de cada equipo es `suscripciones.monto`
  (`precio.ts`: `precioDelPeriodo`, sin `totalPedido` ni `descuentoPara`).
- **Servidor**: `POST /api/cliente/pedidos` acepta `{ terminos, emailMercadoPago?, equipo? }` (`equipo`: uno que ya
  tiene, sin envío); `cantidad` distinta de 1 o cualquier campo desconocido (como la lista `equipos` de antes) es 400.
  Los avisos al cliente y a Eric hablan de un equipo (sin "te falta pagar" ni "Pagó X de N").
- **`/suscripcion`**: "Agregar un equipo" con el precio y Pagar (sin selector de cantidad); la vuelta dice "¡Listo!" o
  "Todavía no vemos el pago"; cada pedido es una tarjeta "Mis equipos" con su estado, "Terminar el pago" si quedó a la
  mitad, arrepentimiento y baja. Los equipos que ya tenía se suscriben de a uno (botón Suscribir en cada uno).
- **Superadmin**: Precio y cobro sin descuento ni tope por pedido; la ficha muestra cada pedido con su equipo
  ("Pagado"/"Sin pagar", "Cancelar el pedido" si nunca se pagó). GuiaAyuda al día.
- **Legales**: el texto de la versión 2026-12-15 se ajustó (un equipo por compra, sin descuento) sin subir la versión:
  al momento del cambio nadie la había aceptado (los 4 clientes tenían la 2026-12-08), así que todos aceptan este texto.
- **El abuso que se había anotado** (pedir 10 equipos por el descuento y pagar 1) **desaparece**: no hay cantidad ni
  descuento.
- Tests: `comercialFlujo.test.ts` (400 con otra cantidad o una lista, dos compras separadas, un despacho por pedido, la
  serie y la licencia de otro pedido rechazadas, pedido sin checkout abandonado por el barrido), `comercial.test.ts`
  (precio del período) y `proxyTelemet.test.ts`.

## Una suscripción anual de Mercado Pago por equipo (15/12/2026, decisión de Eric)

Antes: una suscripción (preapproval) por pedido, por la cantidad de equipos del pedido. Ahora: **una por equipo**, para
controlar el cobro de cada equipo por separado (se cobra, se pausa, se cancela y se da de baja solo). La vigencia ya era
por equipo; cambió el cobro. Decisión y fuentes en `docs/superadmin-decisiones.md` (15/12/2026).

- **Cómo compra varios equipos**: con la documentación vigente de Mercado Pago no hay forma documentada de crear N
  suscripciones con un solo paso del cliente (cada `init_point` es de una suscripción, solo el pagador la autoriza; el
  `card_token_id` sirve una sola vez y vence a los 7 días). Eric eligió un checkout por equipo: en `/suscripcion` elige
  la cantidad y ve el precio por equipo y el total; "Pagar" abre el checkout del equipo 1 y, a la vuelta, "Pagar el
  equipo 2 de 3". Cada equipo del pedido tiene su botón Pagar en la lista ("Equipo X de N", "Pagaste X de N"); si corta
  a la mitad, lo retoma desde ahí (se reusa el mismo checkout: `init_point` guardado). "No lo voy a pagar" lo saca del
  pedido.
- **Esquema** (migración 015, se frena si hubiera datos: en producción no había ningún pedido, cobro ni licencia):
  `pedidos` queda como la compra (cantidad, precio, descuento, envío y despacho); `suscripciones` (nueva) una por equipo
  con su preapproval, `init_point`, monto, estado, suspensión propia y todo el ciclo E10; `cobros` y `licencias` son de
  una suscripción (una licencia por suscripción); `solicitudes_baja.suscripcion_id`. Sin "Quitar al renovar" (ni
  `quitar_al_renovar` ni `actualizarMonto`): quitar un equipo es dar de baja su suscripción.
- **Descuento por cantidad**: se calcula al comprar con la cantidad del pedido y queda en el monto de cada suscripción,
  también en las renovaciones (`totalPedido().porEquipo`, redondeado por equipo: la suma es el total que se muestra).
  Abuso posible: pedir 10 para el descuento y pagar 1. **Resuelto el mismo día: un equipo por pedido y sin descuento
  (ver arriba).**
- **Servidor**: `comercial/suscripciones.ts` (checkout de cada equipo, webhook, cobro, rechazo, suspender o reactivar la
  cuenta o un equipo, recordatorio, corte, aviso de renovación agrupado por cliente, cierre de licencias) y
  `comercial/pedidos.ts` (la compra: iniciar, envío, despacho, equipos que ya tenía, fin del año sin cargo).
  `external_reference` = id de la suscripción del equipo; `back_url` = `/suscripcion?pedido=…&equipo=…`; `reason`
  "Centinela: equipo 2 de 3 (anual)".
- **Ciclo E10**: pendientes canceladas al iniciar otro pedido, al eliminar la cuenta y por el barrido diario (ahora por
  equipo); el barrido además deja abandonados los equipos que nunca se empezaron a pagar en `diasCancelarPendienteMP`
  días (no tienen nada en Mercado Pago: `abandonarSinCheckout`).
- **Superadmin** (ficha): cada pedido con la tabla de sus equipos: estado de la suscripción, pagos, próximo cobro,
  licencia y serie, "Suspender equipo", "Reactivar equipo", "Dar de baja el equipo" y "Reintentar con Mercado Pago"
  (rutas `/api/admin/suscripciones/:id/…`). Suspender la cuenta sigue pausando todo; un equipo suspendido aparte sigue
  suspendido al reactivar la cuenta. Pagos con la columna Equipo. Métrica "Por despachar" en equipos. GuiaAyuda al día.
- **Facturas**: una por cada cobro de cada equipo (sin cambios en el módulo: ya era una por cobro).
- **Avisos**: rechazo, recordatorio y corte nombran el equipo; la renovación sale en un solo mail por cliente con cada
  equipo, su fecha y su monto; el pago de cada equipo avisa cuántos faltan; a Eric, con el primer pago del pedido y con
  cada pago que llega después de despachar.
- **Vigencia**: motivo nuevo `equipo_suspendido` (no vigente mientras dure; los demás equipos siguen). La app y
  `/suscripcion` lo muestran aparte de los vencidos.
- **Legales**: términos versión 2026-12-15 (una suscripción por equipo, autorizar cada una, descuento fijado, baja por
  equipo, suspensión de un equipo). La migración 015 sube la versión guardada: todos vuelven a aceptar (D9). Texto de
  la ventana en `src/componentes/AvisoSuscripcion.tsx`.
- **Tests**: `servidor/test/comercialFlujo.test.ts` (2 equipos con 10 %, retomar, una factura por cobro, rechazo y corte
  de un equipo solo, suspender la cuenta y un equipo, baja de un equipo, equipos sin checkout), `comercial.test.ts`
  (precio por equipo, estado del cliente, email de la baja, vigencia del equipo suspendido) y `proxyTelemet.test.ts`.
- **Pendiente de Eric**: la prueba real de punta a punta ahora es con 2 equipos (dos checkouts) y verificar en Mercado
  Pago que se vean dos suscripciones de un año, cada una con su próximo cobro.

## Canal de novedades y formularios que no se pisan (12/12/2026, pedido de Eric, ESTANDARES D12 y D13)

El superadmin deja de preguntar cada minuto: **la API avisa qué cambió** y cada pantalla vuelve a pedir lo suyo. (El 66 % de los pedidos de la API eran el superadmin sondeando; el hook además no pausaba con la pestaña oculta.)

- **Qué viaja**: solo el nombre del tema (`registros`, `correo`, `clientes`, `bajas`, `integraciones`, `parametros`, `bitacora`). Nunca datos.
- **API**: `GET /api/novedades` (Server-Sent Events; `servidor/src/lib/novedadesServidor.ts`, copia de `Proyectos/plantillas/novedades/servidor/` con su huella en el test) con la misma sesión del panel (la cookie de acceso, que el navegador manda sola a `/api`); sin sesión, 401. El stream vuelve a mirar que la cuenta siga activa y **vive como mucho lo que le queda a la cookie de acceso** (15 min): una sesión revocada deja de escuchar en la próxima renovación. `GET /api/novedades/sesion` es lo que el panel pide antes de cada conexión (su cliente de la API renueva la sesión si venció; EventSource no puede). Latido cada 20 s, tope de 5 conexiones por usuario, `novedades.cerrar()` en el apagado, y la pestaña Servidor no lo cuenta como pedido.
- **Emisión central** (`servidor/src/lib/novedades.ts`): `avisarMutaciones`, antes de las rutas de `/api`, avisa el tema de toda mutación de `/api/admin` y `/api/cliente` que sale bien (`temasDeRuta`; una sección nueva avisa sola su nombre); `registrarBitacora` avisa `bitacora`. A mano: el email recibido (`guardarRecibido`, por webhook o por la sincronización), el registro de la landing y los avisos de Mercado Pago. Lo que cambian las tareas comerciales (cada 10 min) no avisa: lo cubre el respaldo de 5 minutos.
- **nginx**: `location = /api/novedades` con `proxy_buffering off`, `proxy_read_timeout 75s` y sin gzip. El deploy verifica que sin sesión dé 401.
- **Panel** (`sitio/`): `lib/novedades.ts` (copia de la plantilla, con huella). `useActualizacion(cargar, cadaMs, temas)` usa la regla común: con el canal conectado no hay reloj corto (respaldo cada 5 min, al reconectar y al volver a la pestaña); si el canal no conecta, vuelve solo al sondeo de cada minuto; **con la pestaña oculta no pide nada** (antes seguía pidiendo) y dos cargas no se pisan. Los contadores del menú (`App.tsx`) pasan por la misma regla. La pestaña Servidor sigue con su minuto.
- **Formularios (D13)**: `sitio/src/lib/formularioSinPisar.ts` (copia de la plantilla). El panel no tenía ningún formulario que se rearmara con cada actualización (los de la ficha y de Parámetros se arman una vez); queda el guardián `sitio/test/guardianFormularios.test.ts`, que falla si aparece `useEffect(() => setForm(datos), [datos])`, y la carga saltea las actualizaciones automáticas mientras haya un `useFormulario` con cambios.
- **App de la raíz** (la de Telemet): solo `AvisoSuscripcion` (lo propio de Eric) dejó de pedir con la pestaña oculta. Equipos ya pausaba.
- Tests: `servidor/test/novedades.test.ts` (sin sesión, vencida, de otro propósito, con firma inválida o de una cuenta desactivada: 401; el stream no vive más que la sesión; qué tema avisa cada ruta) y `novedadesServidor.test.ts`; en `sitio/test/`, `novedades.test.ts`, `formularioSinPisar.test.tsx` y `guardianFormularios.test.ts`.

## Preferencias: el tema y las ayudas salen del menú (12/12/2026, pedido de Eric, ESTANDARES D11, G1 y D8)

- Ocupaban mucho lugar en el pie del menú lateral del superadmin. El pie lleva ahora solo el email "· con doble factor" y Salir. Los dos controles están en un bloque común, **Preferencias** (`sitio/src/componentes/Preferencias.tsx` y `preferencias.css`, copia de `Proyectos/plantillas/menu-lateral/`; variables `--pref-*` en `sitio/src/estilos.css`): un renglón "Tema" (Claro / Auto / Oscuro) y otro "Mostrar las ayudas".
- **Dónde**: arriba de todo en **Parámetros** (`App.tsx` lo arma y se lo pasa a `paginas/Configuracion.tsx`; se ve también mientras los parámetros cargan o si no se pudieron traer). El panel lo usa solo el superadmin, que siempre ve Parámetros. La app de la raíz no cambió (su tema sigue en Perfil, guardado en el dispositivo).
- Se guardan igual que antes (`PUT /api/auth/tema` y `/api/auth/ayudas`). `SelectorTema` perdió `compacto` y el interruptor pasó de los colores de la barra oscura a los de las tarjetas. La X de una ayuda avisa que se vuelven a mostrar desde Preferencias.
- Tests: `sitio/test/Preferencias.test.tsx` (el bloque y la **huella** de los cinco archivos de la plantilla del menú) y `sitio/test/estandarPanel.test.tsx` (el pie sin esos controles y Preferencias una sola vez, en Parámetros).

## Superadmin igual a los demás paneles y ARCA a la vista (10/12/2026)

Dos reclamos de Eric: "el panel superadmin no quedó igual que en los demás proyectos" y "no encuentro dónde cargar el
certificado de ARCA". Se comparó punto por punto con Al toque y Ticketya (SaaS y facturación) y ClimaDesk (Servidor,
Integraciones, GuiaAyuda).

**Por qué no aparecía ARCA:** la tarjeta `sitio/src/paginas/FacturacionArca.tsx` existía desde el 08/12 pero
`Integraciones.tsx` la importaba y **nunca la dibujaba** (el bundle publicado no tenía ni un botón de ARCA; solo el
semáforo decía "abajo, Facturación de ARCA"). En la base no había ningún secreto `arca_*`: nunca se pudo generar el
pedido. Ahora se dibuja en Integraciones, después de Mercado Pago, como "ARCA (facturación electrónica)", con un botón
"Ir a ARCA" en su fila del semáforo y enlace directo `https://clientes.telemet.com.ar/admin/integraciones#arca`.
Para que no vuelva a pasar: `noUnusedLocals` en los `tsconfig` de `sitio/` y `servidor/` (un import sin usar ya no
compila) y un test que exige `<FacturacionArca` en Integraciones.

**ARCA:** estado arriba (qué falta, o "lista"; en rojo si el certificado vence en 30 días o menos o ya venció), certificado con
su vencimiento y días que faltan, punto de venta (si ya se verificó con ARCA) y CUIT; pasos 1-3 del panel; confirmar
antes de generar otro pedido (reemplaza la clave); el punto de venta se verifica contra ARCA también si se guardó antes
que el certificado (`puntoVentaVerificado` en los datos del emisor; un certificado nuevo lo vuelve a pedir). La
GuiaAyuda trae los pasos en la web de ARCA, revisados contra la documentación oficial vigente: "Generación de
Certificados para Producción" y "¿Cómo asociar el Certificado Digital a un WSN?" (afip.gob.ar/ws), la tabla "Puntos de
Venta" (arca.gob.ar/facturacion/documentos/puntos-de-venta.pdf, 20/12/2024) y la guía "¿Cómo emito la factura
electrónica?" (07/05/2026). Centinela solo usa wsfe (no consulta el padrón): el certificado se asocia solo a
"Facturación Electrónica".

**Auditoría contra la sección D** (antes → ahora):

| # | Antes | Ahora |
|---|---|---|
| D1 | Solo el comando de consola para restablecer el autenticador. | También en el panel (Bitácora → Restablecer el Google Authenticator, como Al toque y Ticketya): pide tu contraseña, borra autenticador y contraseña, cierra sus sesiones, queda en la bitácora; una sola función `auth/autenticador.ts` para el panel y la consola. Vuelve con "Olvidé mi contraseña" + QR. |
| D2 | "Actividad": solo filtro por acción, últimas 300, sin quién. | "Bitácora": desde/hasta (Buenos Aires), qué (con cantidades y "Ingresos, salidas e intentos fallidos"), texto (detalle, IP, email), "Ver más" de a 100, quién, nombres en criollo e intentos fallidos en rojo (`GET /api/admin/bitacora`, `leerBitacora`). |
| D3 | Cumplía. | Sin cambios. |
| D4 | La tarjeta de ARCA no se dibujaba. | Se dibuja; "Ir a ARCA" desde el semáforo. Sin Probar/Conectar. |
| D5 | Cumplía, pero la sección se llamaba "Casilla". | "Correo", como en Al toque, Ticketya y AltoqueAds. |
| D6 | Cumplía. | Sin cambios (Bitácora sigue con "Act. HH:MM" y refresco). |
| D7 | Cumplía. | Sin cambios. |
| D8 | Recuadro gris sin forma de ocultarlo. | Recuadro azul de información con X que oculta todas, interruptor "Mostrar las ayudas" en el pie del menú, guardado en la cuenta (`usuarios.mostrar_ayudas`, migración 014, `PUT /api/auth/ayudas`), como ClimaDesk/Al toque/Ticketya. |
| D9 | Cumplía. | Sin cambios (Parámetros → Términos y privacidad). |
| D10 | Cumplía. | Sin cambios. |
| D11 | Mismo componente, pero el menú era blanco en tema claro, el tema estaba en Configuración, el pie solo tenía un ícono y los nombres y el orden eran otros. | Menú oscuro en los dos temas con la activa en el verde de la marca (como Ticketya), marca con "Superadmin" abajo, pie con tema (Claro/Auto/Oscuro), ayudas, email "con doble factor" y "Salir"; secciones Clientes, Bajas, Registros, Correo, Parámetros, Integraciones, Bitácora, Servidor. Los nombres viejos (`/admin/casilla`, `/configuracion`, `/actividad`) siguen andando y la barra queda con el nuevo. |

Tests: `servidor/test/panelEstandar.test.ts` (bitácora, autenticador, ayudas, ARCA de punta a punta con un certificado
firmado para la clave del pedido y ARCA falso) y `sitio/test/estandarPanel.test.tsx`.

**Lo que tiene que hacer Eric en ARCA** (también en la ayuda de la tarjeta): crear un punto de venta solo para Centinela
("Administración de puntos de venta y domicilios" → "A/B/M de puntos de ventas" → "Agregar"; sistema "Factura
Electrónica - RI IVA - Aplicativo y Webservices", o la de Monotributo - Webservices si fuera monotributista); en el panel
generar y descargar el pedido; subirlo en "Administración de Certificados Digitales" → "Agregar alias" (alias
`centinela`) y descargar el .crt; pegarlo en el panel; en "Administrador de Relaciones de Clave Fiscal" → "Nueva
Relación", servicio "Facturación Electrónica" (wsfe) con el computador fiscal `centinela`; y en el panel, punto de venta
y datos del emisor → Guardar (se verifica contra ARCA).

## Backup: copia de la plantilla común (09/12/2026, ESTANDARES E6)

El `backup.sh` estaba en tres versiones distintas. Desde hoy la fuente única es `Proyectos/plantillas/backup/` (README y test): `backup/backup.sh` y `backup/backup.test.sh` son copias tal cual y lo propio del proyecto va solo en `backup/backup.conf`. El CI corre `sudo bash backup/backup.test.sh`, que falla si el script no tiene la huella de la plantilla, y prueba con un docker de mentira la retención en Spaces y la prueba desde Spaces. Si se mejora, se mejora en la plantilla y se copia a los 7 el mismo día (ESTANDARES E6).
- Sin archivos: lo nuevo del script no cambia nada acá. Corrida del 09/12 después del deploy: backup y prueba desde Spaces OK (hash verificado, 20 tablas, 2508 filas). En Spaces, `centinela/`: 3 copias de la base antes, 4 después (se guardan todas).

## Imagen con el lockfile, verificada en el CI (08/12/2026, ESTANDARES B9)

ClimaDesk armaba su imagen sin el `package-lock.json` (con `npm install` y sin los overrides de la raíz). Revisado acá:
este proyecto **no tenía el problema** (la imagen ya usaba `npm ci` con el lock de `servidor/`). Contra la imagen de producción
(`plantillas/imagen-con-lock/verificar-imagen-lock.mjs` adentro del contenedor, con el lock del commit desplegado): todos
los paquetes instalados con la versión del lock (sin overrides). Desde ahora el job de la imagen corre
`scripts/verificar-imagen-lock.mjs` (copia de la plantilla) contra la imagen que va a bajar el VPS, armada o
reetiquetada: si un paquete difiere del lock, falta en el lock o no cumple un override, el deploy no corre.

## Landing legible por IA: /llms.txt, robots.txt con los rastreadores de IA y 404 de verdad (08/12/2026, ESTANDARES F18)

Pedido de Eric: "sí a las mejoras en las landings para que sean legibles por IA, que sea un estándar". Módulo común
`servidor/src/lib/legibleIa.ts` (copia tal cual de `Proyectos/plantillas/legible-ia`, con su test); lo propio de
Centinela en `servidor/src/lib/legibleCentinela.ts`. Tests: `servidor/test/legibleIa.test.ts` y `legibleCentinela.test.ts`.

- **`/llms.txt`** (`GET /api/llms.txt`, Nginx lo pide ahí): nombre y lema (Configuración → Marca), qué es (el `<title>`
  de la landing publicada), mensaje central, pilares y preguntas (Mensaje y preguntas, con el mismo `mensajeEfectivo`
  de la landing y su FAQPage), para quién (Casos de uso: nombre y riesgo), las páginas del `sitemap.xml` publicado con
  su título, los legales publicados (`legales/*/index.html`, con su descripción) y las redes de Web-redes (las del
  sameAs). **Sin precio** (no se lee `comercial`; el deploy lo verifica). `text/plain; charset=utf-8`,
  `Cache-Control: public, max-age=300`. Si la base no responde en 3 s: el mínimo (nombre de entrada `MARCA_INICIAL` y lo
  publicado); siempre 200. Si la API no responde, Nginx sirve `dist/llms.txt`, el mínimo que arma el build del sitio
  (nunca contenido viejo).
- **robots.txt**: ahora lo arma el build del sitio (`sitio/vite.config.ts`, plugin `legible-ia`) con lo publicado en
  `dist/`; se borró `public/robots.txt` de la app (el deploy copia el del sitio encima; es uno solo). El grupo `*` no
  cambia (solo `/api/`: host mixto, Google tiene que ver el noindex de lo privado). Grupo de IA (GPTBot, OAI-SearchBot,
  ChatGPT-User, ClaudeBot, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, Google-Extended): `Allow`
  `/llms.txt`, `/martin` y cada legal; `Disallow: /` (la app, `/admin`, `/suscripcion`, `/demo` y la API quedan afuera).
  Una landing o un legal nuevo se suma solo (sitemap / carpeta `legales/`).
- **Nginx**: un archivo inexistente con extensión de archivo (`.txt`, `.xml`, `.json`, `.html`, imágenes, `.php`…)
  responde 404 en vez del `index.html` con 200; las rutas de la app (sin esas extensiones) siguen yendo a la app.
  `location = /llms.txt` va a la API antes que esa regla, con el snippet de cabeceras de la landing (C2).
- **JSON-LD** de /martin revisado en producción: Product (sin precio ni `offers`), Organization con el sameAs de las 4
  redes y un FAQPage con las mismas 10 preguntas que se ven; nada que corregir.
- **Deploy**: después del robots, `deploy/verificar-legible-ia.sh` (copia de la plantilla) con el lema leído de
  `/api/marca` (sin lema, el nombre): `/llms.txt` 200 + text/plain + el lema, `.txt` y `.png` inexistentes 404 y el grupo
  de IA en robots.txt; además, sin `$` + número en el `/llms.txt` y `Allow: /martin` en robots.

## Prueba de restauración desde Spaces (piloto en Centinela, 08/12/2026)

Pedido de Eric: la prueba mensual restauraba la copia del disco del servidor, así que la copia externa (Spaces) nunca se
había probado. Ahora, en Centinela (`backup/backup.conf`: `PRUEBA_DESDE=spaces`, `PRUEBA_CRON="0 5 1 * *"`):
- Cada backup sube al lado su hash (`<archivo>.sha256`).
- `backup.sh probar` (sin archivo) baja de Spaces el último backup de la base de `centinela/` y su hash, verifica que
  coincidan, comprueba que se descifre y descomprima entero, lo restaura en un Postgres temporal aparte (contenedor
  `centinela-prueba-restauracion`, nunca la base real), compara tablas y filas con las del propio backup y borra el
  contenedor y lo bajado (también si falla).
- Si Spaces no responde, falta el hash, no coincide o no restaura: deja `ERROR: La prueba de restauración desde Spaces
  falló: <motivo>` en el registro, avisa por email y el semáforo de la pestaña Servidor se pone en rojo. **Nunca vuelve
  en silencio a la copia local.** `probar <archivo>` sigue siendo la prueba de una copia puntual (local o bajada).
- El día y la hora están en el repo (`PRUEBA_CRON`, lo instala `backup.sh instalar` en cada deploy).
- Panel: "Prueba de restauración" dice si la copia salió de Spaces o del servidor (`pruebaOrigen` del monitor).
- **Corrida de hoy** (08/12, 21:47–21:51): backup nuevo con su hash subido a Spaces y `probar`: bajó
  `centinela-20261208-214744.sql.gz.enc` de Spaces, hash verificado, restaurado en el Postgres temporal: 20 tablas y
  1.615 filas, iguales a las del backup. No quedó ni el contenedor ni lo bajado (la primera corrida dejó la carpeta por
  un trap que leía una variable local; se corrigió y se volvió a correr bien). El monitor ya muestra la prueba como
  "con la copia bajada de Spaces". Próxima automática: 01/01/2027, 05:00.

**Para replicarlo en los demás** (de a uno, en este orden, cada uno con su deploy en verde y una corrida manual antes de
pasar al siguiente):
1. Copiar `App-Centinela/backup/backup.sh` encima del de cada proyecto (es compatible: sin `PRUEBA_DESDE` hace la prueba
   de siempre, desde el disco).
2. En su `backup.conf`: `PRUEBA_DESDE=spaces` y su `PRUEBA_CRON`.
3. Deploy (corre `backup.sh instalar`), después `backup.sh backup` (la primera copia con hash) y `backup.sh probar`;
   verificar en el registro la línea `prueba de restauración OK desde Spaces (..., hash verificado)`.
4. Que su pestaña Servidor lea el origen de la prueba (en Centinela, `pruebaOrigen` en `servidor.json`).

| Orden | Proyecto | Día y hora propuestos (BsAs) | Nota |
|---|---|---|---|
| — | Centinela | día 1, 05:00 | Hecho (piloto). |
| 1 | Ticketya | día 3, 05:00 | |
| 2 | Mayorista | día 5, 05:00 | |
| 3 | Al toque | día 7, 05:00 | Spaces en SFO3. |
| 4 | ClimaDesk | día 9, 05:00 | |
| 5 | AltoqueAds y Web-redes (mismo VPS) | día 11, 05:00 y 05:30 | Hoy sin Spaces (decisión de Eric): mientras siga así, la prueba queda desde el disco. |

Días distintos para que nunca corran dos a la vez (cada prueba levanta un Postgres temporal); a las 05:00, lejos
de los backups (03:30), del reinicio de A8 (04:30), de la actualización mensual de A12 (01:30–02:45) y de
apt-daily-upgrade (06:00–07:00).

## Web publicada de una vez (B6, 08/12/2026)

Decisión de Eric: que la web no se vea nunca a medio actualizar, como en ClimaDesk y Ticketya. Antes el workflow copiaba
`dist/` con scp encima de lo que se estaba sirviendo. Ahora (`deploy/publicar-web.sh`, adaptado del `publicar-web.sh`
de ClimaDesk): el CI sube un `web.tgz` a `/opt/centinela/publicar/`; el script lo arma en
`/opt/centinela/publicado/versiones/<sha>`, verifica que estén todas las páginas (app, `/demo`, `/martin` y su
plantilla, `/admin`, `/suscripcion`, `/legales/terminos` y `/privacidad`, `robots.txt`), suma los archivos con hash de
la versión anterior de hasta 30 días (una pestaña abierta con la versión vieja puede pedirlos) y cambia el enlace
simbólico relativo `publicado/actual` con un rename atómico. Como en Centinela nginx corre en Docker, se monta la
carpeta de arriba (`./publicado:/var/www/publicado:ro`, `root /var/www/publicado/actual`), igual que ClimaDesk monta
`/var/www/climadesk`; la API (que sirve `/martin` y `/llms.txt` desde lo publicado) monta lo mismo con
`SITIO_DIR=/var/www/publicado/actual`. Los dos siguen el enlace en cada pedido: no hace falta reiniciar nada. Si la
verificación en el dominio falla, el paso siguiente corre `publicar-web.sh volver <sha>` y vuelve la versión anterior.
Quedan las tres últimas versiones. La primera vez, `desplegar.sh` corre `publicar-web.sh iniciar` (arma la versión
"inicial" con la `dist/` de antes, así nadie queda sin sitio entre el cambio del compose y la primera publicación); la
`dist/` vieja, con los restos de Expo, se borra después de la primera publicación.

## Backup a DigitalOcean Spaces (E6, 08/12/2026)

Decisión de Eric: el backup de Centinela sube a Spaces **reusando la clave y el bucket de Ticketya**, con la carpeta
propia `centinela/` (`backup.sh` sube a `s3://$SPACES_BUCKET/$PROYECTO/`). Las cuatro variables `SPACES_*` se pasaron por
tubería del `/opt/scripts/ticketya-backup.env` al `/opt/scripts/centinela-backup.env` (600), sin mostrarse ni quedar en
el repo. `backup/backup.conf`: `DESTINO=spaces` y la retención del estándar (en Spaces, todas las copias de la base; en
el servidor, las últimas 7, antes 14). Se cifra antes de subir (AES-256, la misma clave de siempre). La prueba de
restauración mensual (día 1, 05:00) baja la copia de Spaces desde el mismo día (ver "Prueba de restauración desde
Spaces"); `restaurar <archivo>` baja de Spaces lo que no esté en el disco. La pestaña Servidor
suma el semáforo "Copia en Spaces" (última subida, en rojo si el último backup no se subió), que lee el monitor del
registro del backup (`spacesUltimo` en `servidor.json`).
**Verificado en producción** (08/12, 17:31): backup corrido con el comando del script, subido a
`ticketya-backups/centinela/centinela-20261208-173040.sql.gz.enc` (34 KB); bajado de nuevo de Spaces, mismo sha256 que la
copia local; en el bucket quedan solo las carpetas `centinela/` y `ticketya/` (la de Ticketya no se tocó); el monitor ya
ve `spacesUltimo`. Próxima prueba de restauración automática: 01/01/2027, 05:00 (la manual de hoy salió bien).
**Ojo (consecuencia de reusar la clave, para que Eric decida)**: la clave es de Ticketya y alcanza todo su bucket, así que desde el servidor de
Centinela se podrían leer o borrar los backups de Ticketya (y al revés). Lo prolijo (A4) es una clave propia limitada
a `centinela/` o a un bucket propio: solo la puede crear Eric en DigitalOcean.

## Superadmin contra ESTANDARES.md: Servidor (D3), versión nueva (D7), ayuda en cada pantalla (D8) y tabla de cumplimiento (08/12/2026)

Pedido de Eric: ¿el superadmin de Centinela sigue los estándares? Faltaban D3, D7 y D8; se revisó todo ESTANDARES.md
contra `servidor/`, `sitio/`, `deploy/` y la config del VPS (la app de la raíz es de Telemet: no se tocó).

- **D3, pestaña Servidor** (`/admin/servidor`, calcada de Ticketya): semáforo de base, API, memoria y swap, CPU, disco,
  backup diario, prueba de restauración, certificado, actualizaciones, monitor del host, colas y tareas; API encendida,
  tamaño de la base y latencia; colas (medición a Web-redes y GA4, facturas a ARCA, bajas) y la tabla de tareas con su
  última vuelta bien y su último error (`ctx.tareas`, todas las de `index.ts` pasan por ahí); gráficos de 1 h a 6 meses y
  los 5 endpoints más lentos. **Muestras**: una por minuto en `muestras_servidor` (migración 012, 180 días) y lo de cada
  endpoint en `muestras_rutas` (7 días). Para que no pesen en un VPS de 512 MB: columnas `real`, valores con un decimal y
  un solo índice (~25 MB a 180 días; el backup comprimido suma unos pocos MB). Los cortes por día y hora pasan por el
  helper nuevo `servidor/src/lib/fechaSql.ts` (E7). **Host**: `deploy/monitor.sh` (cada 5 min) ya dejaba
  `/var/lib/centinela-monitor/servidor.json`; ahora suma la swap total y los backups (último, copias, MB, última prueba de
  restauración y si salió bien, del registro del backup). La API lo lee montado solo lectura (`docker-compose.yml`;
  `desplegar.sh` crea la carpeta antes de levantar la API). Gráficos en SVG propio (`GraficoLineas.tsx`, sin librería),
  colores por variables (`--serie-1..3`). El deploy verifica que `/api/admin/servidor` responda 401 sin sesión.
- **D7**: `sitio/src/componentes/AvisoVersion.tsx`, el mismo criterio que la app (cada 5 min y al volver a la pestaña
  compara el archivo principal publicado): en `/admin` y en `/suscripcion`, abajo, con "Actualizar".
- **D8**: `sitio/src/componentes/GuiaAyuda.tsx` (recuadro cerrado con el ícono "i": qué se hace en la pantalla y qué hace
  cada botón) en Clientes (lista y ficha), Bajas, Registros, Casilla, Integraciones (y Facturación de ARCA),
  Configuración (y Precio y cobro, Términos), Actividad y Servidor. Va cerrada, así que no hace falta "ocultar las
  ayudas" guardado en la cuenta. Un test falla si una pantalla de `sitio/src/paginas/` no la tiene (salvo el ingreso).
- **D2, retención configurable**: Configuración → Actividad (730 días por defecto, entre 365 y 3.650). El piso de 365 lo
  pone la base (migración 013, `bitacora_retencion_dias()` en el trigger): bajar la retención nunca borra el rastro reciente.
- **E1**: timeout por pedido de 2 minutos y 20 s para las cabeceras (`index.ts`).
- **E7 (4)**: guardián de base en `servidor/test/guardian.test.ts`: zona UTC, ningún `timestamp`/`date`/`time` sin zona y
  ningún corte de fechas en SQL fuera de `fechaSql.ts`.
- Tests: `servidor/test/monitor.test.ts`, `servidor/test/guardian.test.ts`, `sitio/test/servidor.test.tsx`.
- **En producción** (deploy de `2752441` + `AvisoVersion`): `/api/admin/servidor` responde 401 sin sesión; la API lee la
  foto del monitor (SSL 72 días, 1 actualización de seguridad pendiente, swap 199 MB, 5 copias de backup); las muestras
  se guardan cada minuto (CPU ~12 %, memoria ~56 %) con lo de cada endpoint; ninguna tarea con error; la API usa 25 MiB
  de 160. Se corrió una vez la prueba de restauración mensual (`backup.sh probar`, la del cron del 1.°) para que el
  semáforo no quedara en ámbar hasta enero: OK, 11 tablas y 234 filas.

### Tabla de cumplimiento (superadmin y lo propio de Eric)

| # | Estado | Cómo / por qué |
|---|---|---|
| A1–A3, A5–A9 | Cumple | `deploy/servidor.sh` en cada deploy (ufw, fail2ban, SSH, swap 2 GB, journal, Docker, unattended-upgrades, hora BsAs); Postgres en UTC. |
| A4 | Cumple | Clave de deploy y de acceso propias (20/11). |
| A10 | Cumple (procedimiento) | Se aplica al reemplazar el VPS; el deploy rehace todo y `backup.sh restaurar` vuelve la base. |
| A11 | Cumple | Todo en su VPS; DNS directo (Cloudflare "DNS only"). |
| A12 | Cumple | `deploy/actualizacion-mensual.sh`, 1.er lunes 02:00. |
| B1, B3, B4, B5 | Cumple | Imagen en GHCR; tests con Postgres real y migraciones; fila de deploys; migrar antes de reemplazar, seed idempotente. |
| B2 | Parcial | Los tres jobs (app, servidor, sitio) corren en paralelo, pero sin filtro por cambios: la imagen se etiqueta con el sha del commit y el deploy la pide; saltear el job dejaría al deploy sin imagen. Pendiente: re-etiquetar la anterior cuando `servidor/` no cambia. |
| B6 | Cumple | `nginx -t` con vuelta atrás; la web se publica de una vez con `deploy/publicar-web.sh` (versión aparte y cambio de enlace, vuelta atrás si la verificación falla; ver abajo). |
| B7, B8 | Cumple | Verificación en el dominio (ahora también `/api/admin/servidor`); Dependabot, `npm audit`, Node 26 LTS. |
| C1–C8 | Cumple | SSL por webroot con dry-run semanal y aviso a 20 días; cabeceras por zona; adjuntos y facturas solo con sesión; webhooks que fallan cerrados; sesiones con refresh rotativo y límite por IP y cuenta; secretos cifrados; `redact`; registro público sin pisar datos. |
| D1, D2 | Cumple | Google Authenticator y `restablecerAutenticador`; bitácora inmutable, ahora con retención configurable. |
| D3 | Cumple (nuevo) | Pestaña Servidor. |
| D4, D5, D6 | Cumple | Integraciones con semáforo y sin Probar/Conectar; casilla idempotente y sincronizada; "Act. HH:MM", Actualizar solo en la computadora, tirar para actualizar. |
| D7, D8 | Cumple (nuevo) | Aviso de versión nueva; GuiaAyuda en cada pantalla. |
| D9, D10, D11 | Cumple | Versión de términos con re-aceptación; bajas automáticas con lista y Reintentar; menú lateral común. |
| E1–E6, E8–E10 | Cumple | AppError/Zod/404/cierre ordenado y ahora timeout; salud con la base y HEALTHCHECK; monitor + vigilancia del Mayorista; alerta de 500; un envío de email con `{error}` y reintentos; `backup.sh` común, cifrado y subido a Spaces (desde el 08/12, ver abajo); pino con redact; comandos de consola; Mercado Pago con idempotencia y ciclo de vida. |
| E7 | Cumple | Utilidad de fecha con guardián; `timestamptz` en todo; helper SQL y guardián de base nuevos. |
| F1–F3, F13, F15–F18 | Cumple | Primer contacto por cookie del servidor, atribución en el alta, GA4 sin aviso de cookies y por Measurement Protocol, redes de Web-redes, registros a Web-redes, legible por IA. |
| F4–F12, F14 | No aplica | Centinela no tiene publicidad paga (F17): ni AltoqueAds ni Google Ads. |
| G1–G3, G5 | Cumple | Temas por variables con selector guardado por usuario; íconos SVG con guardián; factura A4 escapada; comprobante de ARCA con el módulo común. |
| G4 | No aplica en el panel | No hay campos de temperatura en el superadmin (sí en la app, que cumple). |
| G6 | No aplica | No imprime en térmicas. |
| H1, H2 | Cumple | Solo web; CLAUDE.md y PROGRESO al día. |
| H3 | No aplica | Nada que retirar (queda de Eric borrar el proyecto EAS huérfano). |

## Lo comercial: suscripción anual por equipo, proxy de Telemet, superadmin de clientes y legales (08/12/2026)

Decisiones de Eric en `docs/superadmin-decisiones.md` (08/12, con dos aclaraciones del mismo día). Migraciones 009 y 010.

- **Precio y cobro** (`servidor/src/comercial/precio.ts`, Configuración → Precio y cobro): $21.000 por mes por equipo,
  cobrado por año adelantado ($252.000); descuento por cantidad configurable, sin descuento de entrada. Un pedido = una
  suscripción anual de Mercado Pago (`frequency: 12, frequency_type: months`; la referencia de `/preapproval` acepta
  days/months sin tope y el prorrateo es solo mensual). Agregar equipos es un pedido nuevo; quitar uno de un pedido de
  varios rige desde la renovación (monto nuevo con `PUT /preapproval`, botón "Quitar al renovar" en la ficha).
  **Reemplazado el 15/12/2026: una suscripción por equipo, sin "Quitar al renovar" (ver arriba).**
- **Ciclo de vida E10** (`comercial/pendientesMP.ts`, `suspensionMP.ts`, `bajas.ts`): pendientes canceladas al
  iniciar otro pedido, al eliminar el cliente y por barrido diario (consola: `node dist/cancelarPendientesMP.js`);
  suspender pausa, reactivar reanuda, baja cancela; webhook `/api/webhooks/mercadopago` firmado e idempotente que
  siempre vuelve a consultar el recurso.
- **Factura** (`comercial/facturas.ts`, copia del módulo de Ticketya + `lib/comprobanteArca` de la plantilla): sale
  sola con cada cobro, A/B (o C si el emisor es monotributista), concepto servicios con el período del año; espera
  hasta 48 h el DNI o CUIT del cliente y si no, a consumidor final. Certificado (CSR generado en el servidor), punto de
  venta y datos del emisor en Integraciones → Facturación de ARCA. La factura se imprime en A4 con QR desde la
  página de la suscripción y la ficha.
- **Recorrido del cliente**: "Agregar" en la app → `/suscripcion` (cantidad, total anual, términos, Mercado Pago) →
  vuelta con el estado del pago → datos de envío y de factura → mail con el seguimiento cuando Eric despacha.
  `/suscripcion/arrepentimiento`: botón de arrepentimiento público (confirma por email).
- **Licencias** (`comercial/licencias.ts`): una por equipo pagado, código al azar de 132 bits. Eric carga la serie al
  despachar; se activa a mano en la ficha; `equipoVinculado()` es el punto de entrada para el aviso
  `equipo.vinculado` de Telemet (todavía no existe).
- **Corte por equipo** (`comercial/vigencia.ts`): cada equipo con sus períodos pagos; vencido = sin datos ni avisos;
  al volver a pagar, solo los períodos pagos (el período nuevo empieza el día del pago). Sin licencia: vigente durante
  el año sin cargo de su cliente; compartido sin licencia: se ve. Aviso el día del rechazo y recordatorio
  `diasRecordatorioCorte` días antes, nombrando los equipos (email; WhatsApp queda en la bitácora como no enviado
  hasta tener Twilio). Punto único de avisos: `servidor/src/avisos/avisos.ts`.
- **Proxy de Telemet** (`servidor/src/rutas/proxyTelemet.ts`): la app usa `/api/telemet` (`.env.production`,
  `VITE_API_URL`); el token se reenvía y nunca se loguea; vigencia y filtro por fechas en lecturas, historial,
  alertas y exportación; escrituras sobre un equipo solo si está vigente; lo desconocido, 404; error nuestro, 503
  claro. CSP de la app sin `api.telemet.com.ar`. El deploy verifica que el JS use el proxy y que responda 401 sin
  sesión. Medido el 08/12: API de 16 MiB a 46 MiB (con ARCA, SOAP y el proxy; límite del contenedor 160 MiB);
  `/app/perfil` directo ~0,3 s y por el proxy ~0,95 s desde la PC de Eric (lo que suma es el salto al VPS; el
  contenedor reenvía en ~0,4 s).
- **Año sin cargo** de los clientes que Telemet ya tenía: del 08/12/2026 al 08/12/2027 (configurable). Se decide al
  primer contacto: fecha de alta del perfil si viene; si no, sin registro nuevo desde el 08/12 y con equipos en
  Telemet = existente. Se corrige en la ficha. Mail de aviso con las fechas.
- **Superadmin**: Clientes (métricas arriba, lista con filtros, ficha con datos, pedidos, despacho, licencias, pagos,
  facturas, bajas, acceso y actividad; suspender, reactivar, eliminar), Bajas (D10), Integraciones (Mercado Pago y
  ARCA), Configuración (Precio y cobro, Términos). Toda mutación en la bitácora.
- **Legales** (`sitio/legales/`): términos y privacidad versión 2026-12-08 (comodato, suscripción anual, renovación
  automática, aviso antes del corte, arrepentimiento, envío). Ventana de aceptación en la app y en `/suscripcion`.
- **App de la raíz** (la comparte Telemet): `.env.production` (URL del proxy), `componentes/AvisoSuscripcion.tsx`
  (aviso de equipos vencidos y ventana de términos) montado en `App.tsx`, y el botón Agregar de `Equipos.tsx` lleva
  a `/suscripcion` (en la demo sigue igual).

**Pendientes de Eric**: access token de producción de Mercado Pago y clave secreta del webhook (Integraciones; en la
aplicación de Mercado Pago, Webhooks → `https://clientes.telemet.com.ar/api/webhooks/mercadopago`, eventos de Planes
y suscripciones); facturación de ARCA (generar el CSR, cargar el certificado, crear un punto de venta para Centinela
y completar los datos del emisor); una compra real de punta a punta con su tarjeta (verificar el cobro anual y la
fecha del próximo cobro a 12 meses) y su arrepentimiento; Twilio para WhatsApp (credenciales y plantillas UTILITY).
**Pendientes de Carlos**: los endpoints de `docs/pedido-telemet.md` (lista de clientes con `creado_en`, estado de la
cuenta, avisos firmados `equipo.vinculado` y `alerta`) y que la API acepte pedidos de la app solo desde el servidor
de Eric (hoy quien use su token directo contra `api.telemet.com.ar` saltea el proxy).
**Resuelto el mismo día (pedido del coordinador)**:
- *Sin Mercado Pago cargado* (hoy): `/suscripcion` pone primero "¿Ya tenés el equipo en la mano? Vincular un equipo"
  (el camino de siempre, `/equipo/agregar`), un mensaje amable de que todavía no se puede comprar desde ahí y no
  muestra ningún botón de pago.
- *Fin del año sin cargo* (migración 011): avisos por email y WhatsApp 30, 7 y 1 días antes (configurable) nombrando
  los equipos sin licencia (`avisarFinSinCargo`, tarea cada 10 minutos) y aviso en la app; nunca se corta con menos de
  `diasMinimosAviso` (7) días de aviso: si el primer aviso llega tarde o el cliente aparece después del fin, el sin
  cargo se estira solo (bitácora `sin_cargo_estirado`). Cambiar la fecha de fin en Configuración mueve la de los
  clientes que la tenían. Los equipos de antes se suscriben **sin envío** desde `/suscripcion` (pedido con sus ids de
  Telemet; licencias activas con esa serie; el año pago empieza al terminar el sin cargo; solo datos de factura).

## Demo: id estable de las alertas simuladas (05/12/2026)

En la cuenta de demostración (`/demo`) el escenario se cuenta desde ahora, así que cada alerta se corre un minuto por
minuto; su id salía de ese minuto y cambiaba cada minuto: una alerta marcada como leída volvía a aparecer sin leer (y
el test de `servidor/test/demo.test.ts` fallaba de a ratos si el minuto cambiaba en medio). Ahora el id sale del equipo
y del tipo (`idAlerta` en `servidor/src/lib/demo.ts`): cada equipo tiene a lo sumo una alerta de cada tipo. Se corrigió
el código y no el reloj del test, porque el problema también le pasaba a quien usaba la demo. Test: mismos ids un
minuto y una hora después, y distintos entre alertas.

## Landing /martin: el aviso de que el equipo perdió conexión, con las palabras de Eric (05/12/2026)

Decisión de Eric: la landing tiene que decir, textual, "Avisa que el equipo perdió conexión. Puede suceder por falta de
energía o por falta de internet." Cambian dos textos de Configuración → Mensaje y preguntas (sin el rango de 5 a 180
minutos, que no se pidió; sin prometer que funciona sin luz ni sin WiFi):
- Pilar "Aviso en el momento": "Mide minuto a minuto y, si sale del rango, te llega el aviso por WhatsApp y mail. Avisa
  que el equipo perdió conexión. Puede suceder por falta de energía o por falta de internet. Rango y demora configurables."
- Objeción "Si se corta la luz, tampoco anda.": "Cierto, no funciona sin luz. Pero avisa que el equipo perdió conexión,
  así te enterás igual."

Por la vía de la app: `MENSAJE_INICIAL` (seed de una base nueva) y la **migración 008** para producción, que cambia cada
texto solo si sigue siendo el que dejó la 006 (lo editado se respeta, uno por uno) y deja una entrada
`configuracion_editada` en la actividad. Tests: `servidor/test/mensaje.test.ts` (entrada, 006 + 008 = seed, 008 una
sola vez y respetando lo editado), `sitio/test/landing.test.ts`.

## Registros a Web-redes, sin AltoqueAds (05/12/2026, Web-redes/docs/una-landing-por-proyecto.md)

Centinela no tiene publicidad paga: deja de hablar con AltoqueAds y cada registro se le avisa a Web-redes, que lo
atribuye a la publicación y al ángulo por `utm_content` (registros por ángulo, por red y por proyecto).

- **Aviso** (`servidor/src/lib/medicion.ts`): el registro confirmado (misma definición de siempre: confirmó el email e
  ingresó, comprobado con Telemet) sale enseguida y en segundo plano a `REDES_REGISTROS_URL`
  (`https://redes.altoque.pro/api/ingest/registros`) con `Authorization: Bearer REDES_REGISTROS_TOKEN`, por la misma
  cola de Postgres y el mismo módulo cliente-altoqueads (cuerpo del contrato, id `registro:<id>`, reintentos 1, 5, 15
  min…). Una sola vuelta de la cola a la vez. Sin las dos variables, el aviso espera en la cola y GA4 sale igual. Nunca
  frena el registro. El token lo genera el panel de Web-redes y se pasa por tubería al `.env` (`/opt/centinela/.env`),
  nunca se muestra; para que lo tome: `docker compose up -d --force-recreate api`.
- **Atribución**: la de primer contacto guardada en el registro (cookie `ak_atrib` que pone el servidor, F15, con
  `utm_content`); no hay ingreso con Google en Centinela.
- **Pruebas**: un registro marcado "prueba" en Registros, o con `utm_campaign` que empieza con "PRUEBA", sale a
  Web-redes con `subtipo: "prueba"` (lo muestra aparte, fuera de las métricas), nunca a GA4 ni al email del superadmin.
- **Lo que dejó de ir a AltoqueAds**: el registro, el latido y el clic a las redes (`/api/clic-red` se retiró; el clic
  va solo a GA4 desde el navegador). Sin token ni dirección de AltoqueAds en Integraciones ni en Configuración.
- **Migración 007**: borra de la cola todo lo del destino AltoqueAds, encola para Web-redes los registros confirmados
  de antes (los de prueba, marcados), borra el token de AltoqueAds guardado y la dirección de AltoqueAds de Configuración.
- Integraciones: fila "Web-redes (aviso de cada registro)" con su semáforo (latido cada hora). Tests:
  `servidor/test/medicion.test.ts`, `registros.test.ts`, `redesLanding.test.ts`.

## Una sola landing: /martin con el título y los pilares del documento (05/12/2026, Web-redes/docs/una-landing-por-proyecto.md)

Tests: `servidor/test/mensaje.test.ts` (texto de entrada y migración 006), `sitio/test/landing.test.ts`.

- **Inventario de páginas de venta**: la única es `https://clientes.telemet.com.ar/martin` (sitemap: solo esa). El resto
  del dominio es la app de clientes (`/`, `/login`, `/registro`…), `/demo` (cuenta de demostración para las capturas) y
  `/admin` (superadmin), todas privadas con noindex. No había otras landings, subdominios ni variantes: no se eliminó ni
  redirigió nada. `telemet.com.ar` es el sitio de Telemet (no es de este repo).
- **Portada**: título = el lema "La tranquilidad de saber." (Configuración → Marca) y bajada = el mensaje central
  (Configuración → Mensaje y preguntas); antes era al revés. El antetítulo pasa a "Centinela". Sin lema (copia estática
  si la API no responde) el mensaje central queda de título. Sale el párrafo largo de la portada (lo dicen el primer
  pilar y los casos); la nota queda "Para todo lo que dependa de una temperatura. Lo instalás vos en cinco minutos, sin técnico."
- **Pilares y objeciones con el texto del documento** ("WhatsApp y mail", "Registro exportable", "Cinco minutos", las
  cinco respuestas tal cual). "Registro exportable" es verdad: el historial se descarga en PDF; no se promete Excel. Por
  la vía de la app: `MENSAJE_INICIAL` (seed de una base nueva) y la **migración 006** para producción, que cambia los
  pilares y las cinco primeras respuestas solo si seguían siendo los de entrada anteriores (lo editado se respeta; el
  mensaje central y las otras cinco preguntas no se tocan) y deja una entrada `configuracion_editada` en la actividad.
- El guardián de los tests ahora acepta "no funciona sin luz" (lo dice el documento); sigue prohibido prometer que
  funciona sin luz o sin WiFi, ANMAT, normas, precio y porcentajes.
- **Deploy**: verifica en /martin el lema en el `<h1>`, la bajada con el mensaje, tres pilares y las cinco objeciones.

## Mensaje central, pilares y preguntas en la landing (05/12/2026, Web-redes/docs/mensaje-quirurgico.md, Parte 4)

Tests: `servidor/test/mensaje.test.ts`, `sitio/test/landing.test.ts`.

- **Datos** (superadmin → Configuración → **Mensaje y preguntas**, parámetro `mensaje`, cada cambio queda en la actividad
  como `configuracion_editada`; seed idempotente, lo de entrada en `servidor/src/lib/mensaje.ts`): mensaje central
  ("Si la temperatura se va de rango o el equipo se queda sin luz, te enterás en el momento. No cuando abrís la
  puerta."), pilares (nombre + prueba; 1 a 6, hoy 3) y preguntas (pregunta + respuesta; 1 a 15, hoy 10: las 5
  objeciones primero y 5 de la FAQ anterior que no chocan). Agregar, editar, ordenar y quitar. Si faltan o vienen
  vacíos, la landing usa lo de entrada (`mensajeEfectivo`). Los casos de uso y el lema no cambian.
- **Posible unificación futura con Web-redes** (otro agente carga ahí los mismos datos: mensaje central, pilares y
  objeciones de Centinela). Hoy la landing lee solo lo de acá.
- **Landing /martin**: h1 de la portada = mensaje central (antes el lema); el lema pasa al antetítulo (reemplaza "Monitoreo
  de temperatura para lo que no puede fallar") y sigue en `<title>`, meta description, og:title y cierre. Bajada del hero
  reescrita (WhatsApp y mail, fuera de rango o deja de reportar por corte de luz o WiFi, los casos). Meta description =
  lema + mensaje + casos; og:description = mensaje. "Lo que te da Centinela" = los 3 pilares (salen las 4 tarjetas
  viejas, con "1.440 mediciones por día" y "al instante"). Un solo bloque "Lo que nos preguntan" y un solo FAQPage, los
  dos de la misma lista (marcas `{{pilares}}`, `{{preguntas}}`, `{{preguntas_jsonld}}`, `{{mensaje}}`). El `<title>`
  mantiene "monitoreo de temperatura" por SEO (la regla prohíbe "monitoreo remoto", no "monitoreo"). La imagen para
  compartir no cambia (lleva el lema, que no cambió).
- **FAQPage**: Google dejó de mostrar el resultado enriquecido de FAQ el 07/05/2026 (y sacó su documentación el
  15/06/2026); el marcado sigue siendo schema.org válido y lo leen otros buscadores, así que queda uno solo, idéntico
  a lo visible.
- **Respuestas ajustadas a la app**: sin luz no mide pero el aviso de "dejó de reportar" sale igual y después el de
  reconexión (`src/lib/alertas.ts`: tipos desconexion y reconexion; la app lo marca desconectado a los 15 min sin datos,
  `src/lib/equipos.ts`; cuándo y por qué canal sale el aviso lo decide la API de Telemet, no este repo). Demora
  configurable de 5 a 180 minutos, solo para fuera de rango (`src/lib/validaciones.ts`, `src/pantallas/EquipoConfigurar.tsx`).
  Historial: se descarga en **PDF** (24 h en el detalle, semanal en Históricos, `src/lib/reportes.ts`); la API tiene
  exportación xlsx (`servicios.exportar`) pero ninguna pantalla la usa, por eso no se promete Excel. WiFi: el único
  modelo es "Centinela WiFi", no hay otra conexión.
- **Mails**: Centinela no tiene mails de bienvenida ni de seguimiento a clientes (la verificación del registro la
  manda la API de Telemet); los que salen de acá son internos (avisos a Eric, códigos, casilla) y ya llevan la firma
  con el lema. No se creó nada nuevo.
- **Deploy**: además verifica en /martin el h1 del mensaje, los pilares, preguntas y un único FAQPage.

## Redes del proyecto en el pie de la landing (04/12/2026, Web-redes/docs/enlaces-redes-landings.md, ESTANDARES F16)

- Única landing pública: `/martin` (la sirve la API; si no responde, Nginx sirve la estática). Las demás páginas del
  dominio son la app, `/demo` y `/admin` (privadas, sin bloque).
- Datos solo de Web-redes: `GET https://redes.altoque.pro/api/publico/redes/centinela` (`REDES_URL`, con ese valor por
  defecto). Módulo común `servidor/src/lib/redesProyecto.ts` (copia tal cual de `plantillas/redes-proyecto`);
  lo propio en `servidor/src/lib/redesLanding.ts`: íconos SVG de trazo (instagram, tiktok, youtube, facebook y enlace
  genérico), copia del último dato en `parametros` (clave `redes_copia`; la API no tiene volumen con escritura) y
  `aplicarRedes` (bloque en la marca `<!--redes-proyecto-->` del pie y `sameAs` en el JSON-LD). Refresco en segundo
  plano cada 10 min (se inicia en `index.ts`); si Web-redes no responde, sale con lo último o sin el bloque.
- JSON-LD de `/martin`: se sumó un nodo `Organization` (Centinela) que recibe el `sameAs`; el `Product` queda igual.
- La copia estática (caída de la API) sale sin bloque: la marca es un comentario HTML.
- Clic: `escucharClicsRed` dentro de `sitio/src/landing/landing.ts` (CSP solo `'self'`): GA4 `clic_red` con `red`
  (gtag) y `POST /api/clic-red` (límite 60 cada 15 min por IP, cuerpo de hasta 2 KB) que encola
  `{ id: 'clic_red:<uuid>', tipo: 'clic_red', subtipo: <red>, landing, ...primer contacto de ak_atrib }` para AltoqueAds
  (cola de medición; `sinGa4: ['clic_red']` para no duplicar GA4). No es conversión de Google Ads.
- Tests: `servidor/test/redesProyecto.test.ts` (los de la plantilla) y `servidor/test/redesLanding.test.ts`.

## Para todo lo que depende de una temperatura, no solo cámaras y heladeras (04/12/2026, Web-redes/docs/centinela-todo-lo-que-depende-de-temperatura.md)

Tests: `servidor/test/casos.test.ts`, `servidor/test/demo.test.ts`, `sitio/test/landing.test.ts`, `sitio/test/configuracionCodigos.test.ts`.

- **Casos de uso como datos** (superadmin → Configuración → **Casos de uso**, parámetro `casos`, cada cambio queda en la
  actividad como `configuracion_editada`): nombre, riesgo concreto, si va en la portada y su aviso de ejemplo (fuera de
  rango con temperatura, o "dejó de reportar"). Agregar, editar, ordenar y quitar; mínimo 1, máximo 12, hasta 3 en la
  portada. De entrada (seed, `servidor/src/lib/casos.ts`): Sala de servidores, Heladera de medicamentos y vacunas, Cámara
  de frío, Freezer y "Depósito, laboratorio o lo que tengas que cuidar". Una sola fuente: la landing lee este parámetro.
- **Landing /martin**: la plantilla tiene dos marcas nuevas, casos (sección "Para todo lo que depende de una
  temperatura") y avisos (las tarjetas de la portada, de los casos marcados: hoy "Sala de servidores fuera de rango, 31 °C"
  y "Heladera de vacunas: dejó de reportar"). La API las aplica al servir /martin; la copia estática lleva los de entrada.
  Textos que cambiaron: antetítulo "Monitoreo de temperatura para lo que no puede fallar" (antes "…para cámaras y
  heladeras"); `<title>` "La tranquilidad de saber. Centinela, monitoreo de temperatura para lo que no puede fallar";
  meta description, og:description y JSON-LD (descripción del producto y `category`) nombran los casos; bajada del hero
  con los cuatro casos; "Tenés con qué demostrarlo… ante una inspección" pasó a "Tenés el historial" (podía leerse como
  cumplimiento); momentos sin "negocio" ni "cámaras"; FAQ nueva "¿Sirve para algo que no sea una heladera?"; "¿Certifica
  alguna norma?" ahora dice que no certifica ni reemplaza los controles que te pidan; "¿Evita que se me eche a perder la
  mercadería?" pasó a "¿Evita que algo se eche a perder o que falle un equipo?". Sin cambios: minuto a minuto, aviso por
  WhatsApp o email (también si deja de reportar), rango y retardo, historial exportable, 5 minutos, WiFi y luz, sin precio.
- **Imagen para compartir** rehecha ("Lo que depende de una temperatura, minuto a minuto: servidores, cámaras de frío,
  vacunas, freezers"). El script necesita Playwright: se usó el de `App-Ticketya/node_modules`.
- **Cuenta de demostración**: suma "Sala de servidores" (DEMO-04, 18 a 27 °C, fuera de rango hace 75 min) y "Heladera de
  vacunas" (DEMO-05, 2 a 8 °C, sin conexión hace 40 min), por el mismo mecanismo (parámetro `demo`). Como el seed no pisa
  un parámetro existente, en producción los agrega la migración 005 (solo si su código no está).
- **Deploy**: además verifica que /martin tenga los casos y los avisos de la portada.

## Lema "La tranquilidad de saber." en todos lados (04/12/2026, Web-redes/docs/centinela-lema.md)

Tests: `servidor/test/lema.test.ts`, `sitio/test/landing.test.ts`.

- **Dónde vive:** superadmin → Configuración → **Marca** (parámetro `marca`: nombre "Centinela" y lema "La tranquilidad de
  saber.", lo carga el seed una vez y queda en la actividad al editarlo). Lema vacío: no se muestra en ningún lado.
  Lógica en `servidor/src/lib/lema.ts` (sin dependencias: la usan la API, el build del sitio y el panel).
- **Landing /martin:** `sitio/martin/index.html` es una plantilla con `{{lema}}`, `{{#lema}}…{{/lema}}` y
  `{{^lema}}…{{/lema}}`. El build publica `martin/plantilla.html` (con las marcas) y `martin/index.html` (sin lema,
  la copia estática que sirve Nginx si la API no responde). La API sirve /martin aplicando el lema de Configuración.
  `<title>`: "La tranquilidad de saber. Centinela, monitoreo de temperatura de cámaras y heladeras"; la meta description
  y el og:title arrancan con el lema; el h1 del hero es el lema (bajada: minuto a minuto, aviso al instante por WhatsApp
  o email, también si deja de reportar, aunque no estés) y el cierre también ("Dormí tranquilo: si algo pasa, te avisa."
  pasa a bajada). Lo que promete no cambia (minuto a minuto, aviso al instante, historial, sin precio). Antes el h1 era
  "Si tu cámara se sale de temperatura, te enterás al instante. No el lunes." y el og:title, "si tu cámara se sale de
  temperatura, te enterás al instante". `/martin/plantilla.html` da 404 (nginx).
- **Imagen para compartir** (`sitio/public/martin/compartir.png`): rehecha con el lema. Lo tiene escrito: si el lema
  cambia, rehacerla con `node sitio/scripts/imagen-compartir.mjs "<lema>"` (Playwright en la PC; el diseño está en
  `sitio/scripts/imagen-compartir.html`) y commitearla.
- **Emails:** todo email que sale (la casilla de Martín martin@altoque.pro, los avisos de registro, códigos y errores, y
  recuperar la contraseña) lleva al final la firma "Centinela. La tranquilidad de saber." (`lib/firmaCorreo.ts`,
  aplicada en un solo lugar: el envío de `app.ts`). En la casilla se guarda lo escrito, sin la firma. Los avisos de
  temperatura y el email de verificación del registro los manda la API de Telemet: no se tocan desde acá.
- **App de clientes** (cambio mínimo en la raíz): `src/lib/lema.ts` pide `GET /api/marca` una vez y muestra el lema en
  Ingresar (en lugar de "Monitoreo de temperatura 24/7", que queda si no hay lema o falla) y en Registro ("La
  tranquilidad de saber. Completá tus datos para empezar.").
- **Deploy:** verifica que /martin no muestre marcas de la plantilla, que su `<title>` arranque con el lema de
  `/api/marca` y que la plantilla dé 404.

## Casilla que se conecta sola, sin webhooks duplicados, y sincronizada con Resend (04/12/2026)

- **Qué pasó**: a las 19:39 UTC, cuatro toques seguidos de "Conectar" (más uno anterior, a las 19:39:19) dejaron **5
  webhooks iguales** `email.received` en Resend apuntando a `/api/webhooks/resend`; solo el secreto del último quedó
  guardado, así que los otros 4 iban a fallar la firma en cada correo. Ninguno de otro proyecto se tocó.
- **Ahora** (`servidor/src/lib/conexionCasilla.ts`): la conexión es idempotente. Si ya hay un webhook de la cuenta con
  exactamente nuestra URL se reutiliza (su secreto se lee con `GET /webhooks/{id}`); si hay varios queda el del secreto
  guardado (o el más viejo) y se borran los sobrantes; un candado de Postgres (`pg_advisory_xact_lock`) pone en fila a
  dos conexiones simultáneas. Nunca se miran ni se tocan webhooks de otra URL (la cuenta es de todos los proyectos).
- **Sin botones de Probar ni Conectar** (pedido de Eric, ESTANDARES D4): la API key de Resend se verifica al guardarla
  (`webhooks.list`, que además exige acceso completo; si no vale, no se guarda) y en el mismo guardado se conecta la
  casilla. También se conecta sola al arrancar la API (cada deploy) y cada hora; si falla, queda "Con error" en el
  semáforo con el motivo, se avisa a Eric por email una vez por tanda y aparece "Reintentar la casilla" (único botón
  manual, para no esperar la vuelta de la hora después de arreglar algo). El token de AltoqueAds se verifica con un
  latido al guardarlo (antes había un "Probar"). El secreto de GA4 no se puede verificar (Google no lo confirma): se
  dice en la ayuda. Se sacaron "Conectar", "Mandar un email de prueba", el "Probar" de AltoqueAds y el formulario para
  pegar a mano el secreto del webhook; los botones se deshabilitan mientras hay un pedido en curso.
- **Sincronización** (`sincronizarCasilla` en `servidor/src/lib/casilla.ts`): al conectar, al arrancar y cada hora se
  traen de `GET /emails/receiving` (últimos 30 días) los recibidos para las direcciones de la casilla que falten en
  `mensajes_casilla`, deduplicados por el id de Resend y con la hora en que llegaron. Mismo tratamiento que el webhook
  (contenido, código resaltado); los códigos de más de una hora no se avisan de nuevo. El webhook es para la
  inmediatez, no la única vía.
- **Deploy**: `dist/verificarCasilla.js` (solo lee) imprime cuántos webhooks hay, cuántos son nuestros, si está
  habilitado y si el secreto guardado coincide; nunca la clave ni el secreto.
- Tests: `servidor/test/conexionCasilla.test.ts` (dos seguidas = uno, duplicados, cuatro a la vez, clave rechazada no se
  guarda, rutas viejas 404, sincronización) y `sitio/test/integraciones.test.ts`.
- **En producción** (deploy de `a1820ef`): había 5 webhooks con nuestra URL (10 en la cuenta); al arrancar, la API
  reutilizó el del secreto guardado y borró los otros 4 (quedan 6 en la cuenta, ninguno ajeno tocado); el deploy
  confirmó 1 webhook, habilitado, con `email.received` y el secreto coincidiendo. La sincronización trajo el email de
  Instagram de las 19:37 UTC (llegó antes de que hubiera webhook). Prueba de punta a punta: un email de
  martin@altoque.pro a sí mismo entró por el webhook en un segundo (un solo 200, antes eran 4 × 401 + 1 × 200).
- **Borrados que volvían** (arreglado en el commit siguiente): el webhook bueno sí andaba y Eric había borrado 5 emails
  entre las 20:08 y las 20:32 UTC; la primera sincronización los devolvió (y pudo repetir el aviso del código 215150 de
  TikTok, que tenía menos de una hora). Ahora borrar anota el id de Resend en `casilla_borrados` y ni la sincronización
  ni el webhook lo vuelven a guardar. Entre los dos deploys Eric volvió a borrar los 7 con la versión vieja, así que la
  migración 003 no encontró nada y la API los volvió a traer al arrancar; la 004 los reconoce por la bitácora
  (`email_eliminado` posterior, misma contraparte y asunto), los anota como borrados y los borra.

## Arreglos de la revisión del 04/12/2026 (registro público, disco, Node 26, pedido a Telemet)

- **El registro público ya no pisa registros ajenos** (ESTANDARES "Endpoints públicos"): `POST /api/registro` reescribía
  el nombre, el teléfono y la atribución de un registro pendiente de cualquier mail. Ahora, si el mail ya tiene registro
  (pendiente o confirmado), no se toca nada, ni siquiera la atribución: la que vale es la del momento del alta (F2), y
  dejar que un pedido sin verificar la cambie permitiría colgarle una campaña ajena. La respuesta es la misma en los dos
  casos (no sirve para averiguar mails registrados). Test en `servidor/test/registros.test.ts`.
- **Disco al 71 %** (8,7 GB): lo ocupan el sistema (2,1 GB), `/var` (2,1 GB, con 891 MB de Docker y el journal topeado
  en 300 MB) y el swap de 2 GB (A5). El monitor ya avisa por disco desde el 85 % (igual en los 6 monitores); con 2,6 GB
  libres hay margen. Los backups locales (14 copias, la base es chica) no pesan. El monitor marcaba "falta el backup
  diario" porque la base es del 04/12 y la primera copia era recién a las 03:30: el deploy ahora hace la primera copia si
  no hay ninguna.
- **Node 26 en la API y el CI**: el PR #28 de Dependabot (Node 22 → 26) se había cerrado con "ignore" diciendo que los
  demás seguían en 22, pero Al toque y Ticketya ya usan 26, y Node 26 es LTS activa desde el 28/10/2026 (calendario
  oficial `nodejs/Release`), con soporte hasta el 30/04/2029. Se pasó a mano (Dockerfile, `node-version` del CI y
  target de tsup). Regla en `.github/dependabot.yml`: las mayores de la imagen de Node no entran por Dependabot (propone
  impares y pares antes de octubre); se adoptan a mano cuando el calendario las marca LTS activa.
- **`docs/pedido-telemet.md`**: lo que Eric le tiene que pedir a Carlos (API entre servidores, estado de cuenta,
  webhooks firmados con HMAC) y las preguntas de seguridad (código de vinculación adivinable, doble factor del `/admin`,
  sesión en cookie `HttpOnly`).

## Cuenta de demostración, códigos de verificación y revisión de seguridad (04/12/2026, Web-redes/docs/centinela-correo-landing-demo.md)

- **Seguridad ("clientes.telemet.com.ar abre el panel de Pedro Revol")**: revisado, **no hay fuga**. Sin sesión, `/`, `/equipo/1`
  y `/alertas` llevan al ingreso (prueba con un navegador limpio: ningún pedido a la API de Telemet); el paquete publicado no
  trae tokens ni datos; la API de Telemet responde 401 sin token (`/app/perfil`, `/app/equipos`, `/app/alertas`). Lo que se
  vio fue una sesión guardada en el `localStorage` de ese navegador (alguien había entrado con esa cuenta). Por eso la
  demostración tiene su propia app y sus propias claves de sesión (abajo).
- **Cuenta de demostración** (`https://clientes.telemet.com.ar/demo`, usuario `demo@centinela.demo`): la misma app compilada
  con `.env.demo` (`npm run build` arma también `dist/demo`, base `/demo/`) le habla a `/api/demo`
  (`servidor/src/rutas/demoTelemet.ts`), una API simulada con la forma de la de Telemet. Datos 100 % simulados
  (`servidor/src/lib/demo.ts`, una lectura por minuto calculada, sin guardar nada): Cámara de carnes (normal), Cámara de
  lácteos (salida de rango hace 45 min y su alerta) y Freezer de helados (sin conexión hace 2 h y su alerta). Equipos,
  rangos y escenarios: parámetro `demo`, editable en Configuración → Cuenta de demostración. Contraseña `DEMO_CLAVE` en el
  `.env` (la genera el deploy) y cifrada en Web-redes → Integraciones (pasó por una tubería, sin mostrarse). No hay alta,
  recuperación ni emails; lo que se cambia desde la app queda en memoria hasta reiniciar la API. En modo demo la app no
  mide nada (no es un registro ni una visita) y guarda la sesión con el prefijo `centinela_demo_`. El deploy verifica
  `/demo` (versión, noindex, que el paquete no apunte a api.telemet.com.ar) y que `/api/demo` rechace un ingreso inválido.
- **Códigos de verificación en la casilla**: lo que llega de los servicios del parámetro `codigos` (Instagram, Facebook,
  TikTok, YouTube/Google, Upload-Post, HeyGen, por dominio del remitente) con un código queda arriba de todo en la Casilla
  (grande, "Copiar", "Ver email") durante las horas configuradas y se avisa por email a la dirección de Avisos
  (`servidor/src/lib/codigosVerificacion.ts`, migración 002). Editable en Configuración → Códigos de verificación.
- **Configurar equipo**: los campos de temperatura y el retardo tienen nombre accesible (`aria-label`); lo usa el medidor
  de demostraciones de Web-redes.

## Landing /martin, registro medido, superadmin y casilla (04/12/2026, Parte B de Web-redes/docs/centinela-proyecto.md)

- **Dominio elegido: ruta `https://clientes.telemet.com.ar/martin`** (en este VPS, A11). Por qué: es la única opción
  sin terceros (el DNS de telemet.com.ar está en Cloudflare y lo administra Telemet; un subdominio o un dominio propio
  necesitan DNS o compra) y la landing queda en el mismo origen que `/registro`: la cookie de atribución llega sola y no
  hace falta CORS de la API de Telemet. Mejor a futuro: un dominio propio de Eric (p. ej. centinelafrio.com.ar) con la
  casilla en ese dominio; ver "Pendientes".
- **Registro**: la cuenta la sigue creando la API de Telemet (`POST /auth/registro`, la que usa la app). La app avisa a
  la API propia (`POST /api/registro`: nombre, mail, teléfono; la atribución sale de la cookie `ak_atrib` de la landing,
  primer contacto, F1/F2). Al verificar el email la app entra sola y manda el token de acceso una vez
  (`POST /api/registro/confirmar`): el servidor pregunta `GET /app/perfil` a Telemet (solo lectura), y si ese mail tenía
  un registro pendiente lo confirma y lo cuenta: evento `registro` a AltoqueAds (proyecto "centinela", canal "Martín",
  utm_campaign `martin`, red = utm_source) y `sign_up` a GA4 por Measurement Protocol (cola `altoqueads_cola`). Un
  cliente de antes que inicia sesión no cuenta nada. El token no se guarda ni se loguea. Aviso por email al superadmin.
- **Landing** (`sitio/martin/index.html`, `sitio/src/landing/`): estática, indexable, canonical, OG, JSON-LD (Product
  + FAQPage), sitemap, FAQ honestas, botón "Registrate" → `/registro`. Quien escribe `/martin` a mano (sin referente
  externo) cuenta como `utm_source=martin`. GA4 `G-8RZ81W5V2G` (propiedad 567397312, creada por AltoqueAds) en la meta
  `ga4`; sin aviso de cookies (F13).
- **La cookie del primer contacto la pone el servidor (ESTANDARES F15, 04/12/2026)**: Safari (ITP) recorta a 24 h la
  cookie escrita por JavaScript cuando la visita llega desde un anuncio (gclid/utm en la dirección). Nginx pasa
  `/martin` a la API (`GET /api/landing/martin`, que sirve el mismo `dist/martin/index.html`, montado solo lectura en
  `SITIO_DIR`); si la dirección trae un anuncio y no hay una atribución con anuncio, la API pone `ak_atrib` con
  `Set-Cookie` (90 días, `Path=/`, `SameSite=Lax`, `Secure`; esa respuesta `Cache-Control: private, no-cache`). Si la
  API no responde, Nginx sirve el archivo tal cual. Reglas del módulo común `servidor/src/lib/atribucionAnuncios.ts`
  (copia de `Proyectos/plantillas/atribucion-anuncios`) con el formato de siempre (`servidor/src/lib/llegadaAtribucion.ts`):
  el registro lee lo mismo. El navegador (`navegador.ts`, de la plantilla cliente-altoqueads) ya no reescribe una
  `ak_atrib` con anuncio. El deploy verifica el `Set-Cookie` con `/martin?gclid=PRUEBA-deploy`. Centinela todavía no
  tiene Google Ads: la landing queda lista.
- **API propia** (`servidor/`): Express + Postgres (pg, migraciones SQL propias, `timestamptz` en todo), imagen en GHCR,
  superadmin único con Google Authenticator obligatorio (D1), bitácora inmutable (D2), integraciones cifradas con
  semáforo (D4), casilla (D5), alerta de errores 500 (E4), backup cifrado local (E6, `backup/`), monitor (E3).
- **Superadmin** `https://clientes.telemet.com.ar/admin` (`sitio/`): Registros (seguimiento, notas, prueba, borrar),
  Casilla, Integraciones, Configuración (direcciones de la casilla, avisos, medición, tema) y Actividad. Menú lateral
  común (D11), tirar para actualizar (D6), temas (G1).
- **Casilla del personaje: `martin@altoque.pro`** (editable en Configuración). El dominio de la landing no se pudo
  sumar a Resend: el plan llegó al límite de dominios (3). Funciona en cuanto se carga la API key de Resend de
  Centinela en Integraciones (la casilla se conecta sola).
- **Host mixto**: robots solo bloquea `/api/`; la app, `/admin` y `/api` con `X-Robots-Tag: noindex`; `/martin` sin.

## Estado (al 2026-11-21)

- **Pantallas** (`src/pantallas/`): Equipos (estado, ordenados por urgencia, resumen), Detalle de equipo (gráfico SVG
  propio), Configurar equipo (rangos de temperatura con ±), Agregar equipo, Alertas, Históricos (reporte PDF),
  Perfil, Login, Registro y Verificar email. Enlaces directos a `/equipo/:id` funcionan; sin sesión van al login y
  vuelven al equipo.
- **Sesión**: tokens de la API de Telemet en `localStorage`, renovación automática (`src/lib/api.ts`).
- **Interfaz**: dos temas automáticos, oscuro "Grafito" y claro "Clara", con selector Claro / Auto / Oscuro en el
  Perfil y en el encabezado de Equipos solo en la computadora (en el celular, solo en Perfil); íconos SVG; "Act.
  HH:MM" en equipos y alertas, con "Actualizar" solo en la computadora; aviso de versión nueva; tirar para
  actualizar en cualquier pantalla táctil (componente común con `tambienEnNavegador`, 2026-11-27).
- **Reportes PDF**: por el diálogo de impresión del navegador, siempre claros, A4, con HTML escapado.
- **Servidor**: según ESTANDARES A1-A9 por `deploy/servidor.sh` en cada deploy (2026-11-20); SSL con renovación
  probada una vez por semana (C1); cabeceras con CSP (C2); verificación en el dominio después de cada deploy (B7);
  Dependabot y `npm audit` (B8).
- **Vigilancia**: sin monitor local (no hay API ni clave de email en este servidor); el monitor del Mayorista mira la
  página cada 5 minutos y el certificado a diario, y avisa por email al cambiar de estado.
- **Backups**: no hacen falta: no hay base ni datos propios (el repo y el certificado se rehacen con el deploy e
  `init-ssl.sh`).
- Qué estándares aplican y cuáles no, con el motivo: sección "Estándares comunes" del `README.md`.

## Decisiones

- **2026-12-03 — Actualización mensual completa (ESTANDARES A12)**: además de la seguridad diaria (A8), una vez por mes de madrugada se instala el resto (noble-updates y Docker) con `deploy/actualizacion-mensual.sh` (común a los 6; lo instala `servidor.sh`, timer `actualizacion-mensual.timer`), reinicia si hace falta, verifica contenedores y salud, y avisa por email si algo no vuelve. Este servidor: 1.er lunes del mes (días 2 a 8), 02:00, el primero de los 6 (de canario). Centinela no tiene email propio: un problema queda en el registro y la vigilancia del Mayorista avisa si el sitio no vuelve. Prueba sin instalar: `/opt/scripts/actualizacion-mensual.sh --simular`; registro `/var/log/actualizacion-mensual.log`.
- **2026-09-18/21 — De app Android a webapp** (pedido de Eric): se borró la distribución Android y las
  notificaciones push; no conviven. Hoy es regla para todos los proyectos (ESTANDARES H1: solo web).
- **2026-09-21 — Sin acceso al backend de Telemet**: la sesión queda en `localStorage` (deuda de seguridad aceptada,
  no se puede pasar a cookies httpOnly sin cambiar la API) y el PDF se arma en el navegador, sin librerías.
- **2026-09-21 — `init-ssl.sh` con `--entrypoint certbot`**: el servicio certbot del compose tiene un entrypoint
  propio (el loop de renovación) que ignoraba `certonly`.
- **2026-11-19 — Vite + React + TypeScript, sin Expo ni React Native** (decisión de Eric): el JS bajó de 1,37 MB
  (455 KB gzip) a ~408 KB (126 KB gzip). Se portaron los estilos 1:1 y se compararon capturas antes y después
  píxel por píxel. De paso se arreglaron: eliminar equipo (llamaba a una función que no existía), el enlace "Ya tengo
  cuenta" negro sobre negro y los encabezados de registro.
- **2026-11-19 — Rediseño con dos temas automáticos**, colores solo por variables CSS. Centinela quedó como
  referencia de ESTANDARES G1 a G4 para todos los proyectos.
- **2026-11-19 — Reporte PDF reescrito**: HTML escapado (un nombre de equipo con `<script>` se ejecutaba en la pestaña
  del reporte, con acceso al token), pestaña abierta en el mismo toque (Safari la bloqueaba) y sin scripts en el HTML
  del reporte (CSP).
- **2026-11-19 — nginx**: se monta la carpeta `nginx/` (con un archivo suelto, después de `git reset` el contenedor
  seguía viendo el viejo) y las cabeceras van en un snippet incluido en cada `location`.
- **2026-11-20 — Clave de deploy propia** (ESTANDARES A4, con autorización de Eric): `VPS_SSH_KEY` con la clave de
  Centinela; se sacaron del servidor las claves compartidas viejas. Quedan la de acceso de Eric y la del deploy.
- **2026-11-21 — La marca del panel de anuncios es AltoqueAds** (pedido de Eric; antes se escribía con "k"): solo cambian
  dos comentarios, Centinela no manda eventos al panel.

- **2026-11-21 — Ayudas de pantalla que se pueden ocultar** (pedido de Eric, "todas de una vez"): los dos recuadros de
  ayuda (Agregar equipo e Históricos) usan el componente único `src/componentes/Ayuda.tsx`; su X ("Ocultar las
  ayudas", 44 px) oculta todas al instante y Perfil → Ayudas → "Mostrar las ayudas de cada pantalla" las vuelve a
  mostrar. Estado compartido en `src/lib/ayudas.ts`. Se guarda **en el dispositivo** (clave
  `centinela_ayudas_ocultas`), no en la cuenta: la API de Telemet no guarda preferencias y no hay base propia (igual
  que el tema). Si falla el guardado, vuelven y se avisa. Toda ayuda nueva va con `<Ayuda>`.

- **2026-11-27 — Celular sin botón Actualizar ni selector de tema en el inicio** (pedido de Eric, ESTANDARES D6 y G1):
  en pantallas de hasta 639 px (criterio único, clase `tpa-oculto-celular`) Equipos ya no muestra Actualizar ni el
  tema (queda en Perfil) y Alertas no muestra Actualizar; la hora "Act. HH:MM" y el refresco de cada minuto siguen.
  El "tirar para refrescar" propio (`TirarParaRefrescar.tsx`, andaba en cualquier pantalla táctil) se reemplazó por
  el componente común `src/componentes/TirarParaActualizar.tsx` (+ `tirarParaActualizarEstado.ts` y `.css`, copia de
  `Proyectos/plantillas/tirar-para-actualizar/`), montado una vez en `main.tsx` con `tambienEnNavegador`: en cualquier pantalla táctil (instalada o
  en el navegador, como el viejo, porque el contenido se desplaza dentro de `.desplazable` y el gesto nativo no anda), desde arriba de todo, sin modal abierto. Recarga los datos de la pestaña visible
  (`RecargaDePantalla.tsx`: Equipos y Alertas, que quedan montadas ocultas) o, si no hay, la página.

- **2026-12-03 — Registro alineado con la seguridad nueva de la API de Telemet** (SEC-04 y SEC-25 de iot-server):
  la contraseña nueva pide lo mismo que la API (al menos 8 caracteres, con letra y número, máximo 72 bytes;
  `problemaDePassword` en `src/lib/validaciones.ts`); el login sigue aceptando las contraseñas viejas. La API pasa a
  exigir la contraseña al verificar el mail (evita que un tercero active una cuenta registrada con el mail de otra
  persona): Registro la deja **solo en memoria** (`src/lib/registroPendiente.ts`, nunca URL, historial ni
  `localStorage`) y Verificar email la manda; si se recargó la pantalla, la pide. La API anterior ignora el campo,
  así que esta versión se puede publicar antes que la API. `BASE_URL` toma `VITE_API_URL` si se compila con esa
  variable (solo para las pruebas E2E de iot-server, que levantan la app contra una API local); en producción sigue
  siendo `https://api.telemet.com.ar`.

- **2026-12-03 — Recuperar la contraseña** (MEJ-04 de iot-server, la API ahora tiene el flujo): "¿Olvidaste tu
  contraseña?" pide el código (`POST /auth/recuperar`, ahora con `mail` en lugar de `email`) y lleva a
  `/restablecer` (`src/pantallas/Restablecer.tsx`): código de 6 dígitos, contraseña nueva con la política de la API
  y confirmación (`validarRestablecer`). El código vale una hora; se puede pedir otro desde la pantalla. Antes ese
  botón fallaba siempre: el endpoint no existía.
- **2026-12-03 — Soporte en el Perfil**: el enlace a la página de Telemet pasa de `telemet.netlify.app` a
  `https://telemet.com.ar/`, y se muestra como `telemet.com.ar`.
- **2026-12-03 — Favicon**: el mismo del backoffice (logo de Telemet, `public/favicon.png`, copia idéntica);
  `favicon.ico` se regeneró con esa imagen y se quitó `favicon.svg` (el termómetro). Los íconos para instalar
  la app (manifest y apple-touch-icon) no cambiaron.
- **2026-12-10 — Alta con el código de la tarjeta** (equipos con firmware 2, onboarding D17 de la API): "Agregar
  equipo" acepta, en el mismo campo, el código de alta de la tarjeta de la caja (`XXXX-XXXX-XXXX`, base32 de
  Crockford; `src/lib/codigoAlta.ts` lo reconoce y normaliza como la API) o, como antes, el código del equipo. Con
  código de alta llama a `POST /app/equipos/alta` (el usuario queda propietario; el código sirve una vez) y, si se
  cargaron, guarda descripción y ubicación con `/info`; después abre el equipo. El QR de la tarjeta apunta a
  `/setup?c=<código>`, que lleva a `/equipo/agregar?c=…` con el código ya cargado; sin sesión pasa por el login y
  vuelve. Los equipos con firmware 2 no se pueden agregar con el código del equipo (la API responde el 409 genérico).
  El proxy (`/api/telemet`) deja pasar `POST /app/equipos/alta` sin control, como registrar y vincular; la demo la
  rechaza como las otras altas. Si después del alta la descripción o la ubicación no se pueden guardar (por ejemplo,
  equipo sin licencia vigente), el alta queda hecha y se avisa que se cargan desde la configuración.
  Sin sesión, el código del QR se guarda en el dispositivo (`src/lib/altaPendiente.ts`, 24 horas): después de
  registrarse y verificar el mail (o de entrar), se abre "Agregar equipo" con el código y no hay que volver a
  escanear. Se borra al abrir esa pantalla o al cerrar sesión.
- **2026-12-12 — La licencia reconoce al equipo por el código de la etiqueta**: al despachar, Eric carga como serie
  el código de la etiqueta del equipo (8 hex, `00B20198`), pero Telemet identifica cada equipo por un UUID y trae el
  código aparte (`equipo.codigo`). La vigencia comparaba solo contra el UUID: el equipo despachado no se reconocía y el
  cliente veía "---". Ahora la licencia vale por el UUID o por el código (`esDeEquipo` en `comercial/licencias.ts`):
  el proxy lo toma de la lista de equipos (y lo recuerda 10 minutos junto con el rol, para el detalle, los datos y
  las alertas) y lo que se guarda de la cuenta (`equipos_telemet`) también trae el código. La primera vez que se
  empareja por el código, se anota el UUID en `licencias.telemet_equipo_id`: así los avisos, que solo traen el UUID,
  la encuentran sin esperar a que se refresque la cuenta. Lo mismo en "equipos para suscribir sin envío" (un equipo
  despachado ya no se ofrece pagar otra vez), en los nombres de los avisos de corte y en el resumen de acceso. Sin
  migración. El UUID solo se anota si la licencia es del cliente que mira (un código mal cargado no ancla la licencia
  de otro), y se borra cuando Eric cambia la serie (al editar la licencia o el despacho).
- **2026-12-13 — Sensor sin lectura**: Telemet ahora avisa cuando el equipo está en línea pero la sonda no mide
  (5 lecturas seguidas con error): el equipo trae `sensor_error` y `sensor_error_desde`, y hay dos tipos de alerta
  nuevos, `sensor_error` y `sensor_ok`. La app muestra el estado "Sin lectura" (ámbar; desconectado sigue teniendo
  prioridad), con su contador si hay alguno, la temperatura en gris (es la última que midió, no la actual) y el aviso
  "Sensor sin lectura · revisá la sonda" en la tarjeta y, con desde cuándo, en el detalle (`avisoSensor` en
  `src/lib/equipos.ts`). Las alertas nuevas tienen nombre e ícono propios (`infoTipo`) y color en el PDF. Sin esos
  campos (servidor anterior) todo queda como antes.
- **2026-12-13 — Desconectado: sin la temperatura vieja y "Sin señal"**: con el equipo
  desconectado la tarjeta mostraba la última temperatura como si fuera actual y la señal del último dato. Ahora la
  temperatura queda "—" (sin barra de rango) y la señal dice "Sin señal", con el ícono de WiFi tachado (`wifiApagado`)
  en gris (`temperaturaVisible` y `senal: 'sinSenal'` en `src/lib/equipos.ts`). Con la sonda caída ("Sin lectura") no
  cambia: último valor en gris y la señal real, porque el equipo sigue en línea.

## Pendientes conocidos

- **Dominio mejor (decide Eric)**: dominio propio (compra) + Resend con un plan que admita un dominio más, con MX/SPF/
  DKIM/DMARC en el DNS del dominio. Alternativa sin compra: que Telemet cargue en Cloudflare los registros de Resend para
  `clientes.telemet.com.ar` (casilla `martin@clientes.telemet.com.ar`), también con el plan de Resend ampliado.
- ~~Usuario de demostración~~: resuelto el 04/12 con la API simulada propia (`/demo`), sin pedirle nada a Telemet.
- **Dominio propio (decide Eric)**: no hay dominio de Centinela en este servidor; la casilla es `martin@altoque.pro`
  (dominio de Eric ya verificado en Resend). Recomendado: seguir así hasta que Centinela tenga marca propia.
- La prueba de punta a punta con una cuenta real de Telemet no se hizo (crearía una cuenta en la base de Telemet que no
  se puede borrar desde acá): se probó en el CI con un Telemet falso y en producción la cola hasta AltoqueAds.
- B2 (tests solo de lo que cambió): ver la tabla del 08/12/2026.


- Ayudas ocultas y tema valen por dispositivo: pasarían a la cuenta solo si Telemet agrega preferencias a su API.

- Sesión en `localStorage`: depende de que Telemet ofrezca cookies httpOnly en su API.
- De Eric: borrar en expo.dev el proyecto EAS huérfano ("Centinela") que quedó de la migración (no tiene costo).
