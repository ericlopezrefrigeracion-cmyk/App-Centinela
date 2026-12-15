# Superadmin comercial de Centinela: decisiones de Eric

Decisiones del 04/12/2026, tomadas sobre la investigación de ese día. Antes de escribir código hay que esperar los endpoints de Carlos.

## Cómo funciona hoy
- **Telemet** (servidor de Carlos) maneja las cuentas, los equipos, las mediciones y las alertas.
- **El servidor de Eric** tiene la app (solo pantallas), la landing `/martin`, el superadmin `/admin` y una base propia con los registros de la landing, la bitácora y la configuración. Todavía no tiene cobros, WhatsApp ni webhook de alertas.

## Decisiones
1. **Quién manda en qué:** Telemet es dueño de la cuenta, los equipos y las mediciones. Eric es dueño de lo comercial: plan, cobro, estado de pago, números de WhatsApp, avisos y legales. La llave común es el id de usuario de Telemet, con el mail como respaldo.
2. **API entre servidores:** Carlos va a pasar los endpoints para trabajar en conjunto. Hace falta:
   - lista de clientes y equipos;
   - estado de la cuenta (activo o suspendido) que Eric pueda cambiar;
   - avisos firmados de alta, vinculación, desvinculación y alerta.
3. **Si no paga:**
   - Siempre se avisa antes.
   - Se cortan las notificaciones **y** el acceso a la información.
   - Nunca queda en solo lectura en tiempo real: al volver a pagar, solo se ven los datos que llegaron mientras pagaba.
4. **Cobro:**
   - Suscripción **anual por adelantado**, que absorbe el costo del equipo.
   - El equipo se entrega en **comodato**.
5. **Sin prueba gratis:**
   - El equipo se envía gratis a todo el país después del pago de la suscripción anual.
   - Puede haber **descuentos por cantidad**.
6. **Avisos:**
   - Se puede vincular **un número de WhatsApp por equipo** para recibir las notificaciones.
   - Hay que **dejar registro de que se vio** la notificación.
   - La notificación de WhatsApp lleva un **enlace a una vista externa sin inicio de sesión** con los datos de la última hora del equipo. Ese enlace tiene que ser firmado, vencer y no dar acceso a nada más. Abrirlo queda como "visto".
7. **Venta y facturación:** las hace **Eric**. Se usa el módulo de facturación de Ticketya (plantilla `comprobante-arca`) y los estándares comunes (E10 Mercado Pago, D9 legales, D10 bajas), o se los mejora.
8. **Clientes que Telemet ya tiene:** al menos **un año** sin cobrar, con fecha clara de inicio avisada por email.
9. **Carga de equipos:** la está resolviendo Carlos, por QR o algo parecido. Hay que tener en cuenta que vincular con un código correlativo impreso deja que un extraño vincule un equipo ajeno.
10. **WhatsApp:** hay que verificar el negocio en Meta antes de lanzar. Hoy el portfolio está limitado a 250 destinatarios distintos por día, y ese límite lo comparten todos los números del portfolio, ClimaDesk incluido.

## Qué se reutiliza
- **Ticketya:** cobro por cantidad (`lib/abono.ts`), Mercado Pago (`lib/mercadopago.ts`, webhook en `rutas/abono.ts`), facturación y bajas o arrepentimiento (`lib/arrepentimiento.ts`, `lib/bajaOrganizacion.ts`).
- **Al toque:** aviso de aumentos con 30 días y métricas (`rutas/adminAnalisis.ts`).
- **ClimaDesk:** plantillas de WhatsApp por Twilio, estados de entrega y el mail cuando Meta cambia una plantilla.

## Decisiones del 08/12/2026: superadmin comercial sin esperar los endpoints

Eric decidió arrancar el superadmin comercial ya, con lo que se puede hacer del lado propio. Lo que dependa de
Telemet queda como estado del lado de Eric, con el punto de integración listo, sin llamadas inventadas.

1. **Superadmin igual al de los otros proyectos.** Menú lateral (D11) con Clientes: lista y ficha con datos, equipos
   pedidos, pagos, facturas, estado, actividad y métricas, como en Al toque y Ticketya.
2. **Precio.** $21.000 por mes por equipo, **cobrado por año adelantado** ($252.000 por año por equipo). El precio y el
   descuento por cantidad se editan en el superadmin; el descuento todavía no está definido: configurable y sin
   descuento de entrada.
3. **Cobro.** Suscripción automática de Mercado Pago (preapproval) que se cobra sola cada 12 meses. Ciclo de vida
   completo según E10 (6): las pendientes se cancelan al borrar la cuenta, al reintentar y por barrido; suspender
   pausa, reactivar reanuda, la baja cancela; siempre se avisa antes de cortar. Si no paga, se cortan avisos y acceso
   (decisión del 04/12); hasta que existan los endpoints de Telemet, el corte queda registrado como estado del lado
   de Eric.
4. **Factura.** Sale sola con cada cobro, a nombre de Eric (su CUIT y su punto de venta), con el módulo de Ticketya.
   Las credenciales de ARCA se cargan cifradas en Integraciones.
5. **Botón "Agregar equipo"** en la app de clientes: lleva directo a pagar, como las cajas de Ticketya (cantidad,
   total anual, pago). Después se piden los datos de envío: nombre o razón social, DNI o CUIT, teléfono, dirección,
   localidad, provincia, código postal y aclaración u horario de entrega. En la app de la raíz (la toca Telemet) el
   cambio es mínimo; la lógica va en `servidor/` y `sitio/`.
6. **Envío.** Eric despacha y carga en el superadmin el número de seguimiento y la empresa. El cliente recibe un mail
   por Resend con el seguimiento.
7. **Emparejar el pago con el equipo.** Cada equipo pagado genera una licencia con un código de vinculación único y
   no adivinable (nota del 04/12: un correlativo impreso deja que un extraño vincule un equipo ajeno). Al despachar,
   Eric carga en la licencia el número de serie del equipo físico. Cuando existan los endpoints de Telemet (Carlos
   resuelve la vinculación por QR), la licencia pasa a "activa" sola cuando ese equipo aparece en la cuenta del
   cliente; mientras tanto, Eric la marca a mano en el superadmin.
8. **Clientes que Telemet ya tiene: un año sin cobrar**, del 08/12/2026 al 08/12/2027. Las fechas son configurables,
   no van escritas en el código.
9. **Legales (D9).** Términos y privacidad de Centinela con el comodato del equipo, la suscripción anual, la
   renovación automática, el aviso antes del corte, el arrepentimiento (Ley 24.240) y el envío. Versión nueva con
   re-aceptación. Política de bajas D10.

### Cómo quedó resuelto (08/12/2026)

- **Mercado Pago anual:** la referencia vigente de `POST /preapproval` acepta `frequency_type` `days` o `months` y no
  fija un máximo para `frequency`; no hay unidad "años". Se usa `frequency: 12, frequency_type: "months"`. El
  prorrateo de Mercado Pago (`billing_day_proportional`) solo existe para suscripciones mensuales (`frequency: 1`), así
  que **cada pedido es su propia suscripción anual** por la cantidad de equipos de ese pedido: sumar equipos a mitad de
  año no cambia el monto de otra suscripción ni necesita prorrateo. La prueba real (primer cobro y
  `next_payment_date` a 12 meses) la hace Eric con una tarjeta propia.
- **Quién es "cliente que Telemet ya tiene":** al primer contacto con el servidor de Eric (abrir la app o la página
  de compra) se le pregunta a Telemet, con el token del cliente, `GET /app/perfil` (la cuenta) y `GET /app/equipos`
  (lo mismo que ya pide la app). Es "existente" si **no** tiene un registro de la landing o de `/registro` creado desde
  el inicio del año sin cargo (todos los registros nuevos pasan por ahí desde el 04/12) **y** ya tiene al menos un
  equipo vinculado en Telemet. Si el perfil trae una fecha de alta, manda la fecha. Eric lo puede corregir en la ficha
  (con actividad). Cuando Carlos entregue `GET /integracion/clientes` con `creado_en`, se usa esa fecha.
- **Corte:** queda como estado en la ficha ("acceso cortado, falta aplicarlo en Telemet") hasta tener
  `PUT /integracion/clientes/{id}/estado`.

## Aclaración de Eric del 08/12/2026: el corte por falta de pago lo hacemos nosotros

No se espera a Telemet.

1. **Notificaciones.** Los avisos por WhatsApp (Twilio) y por email los manda el servidor de Eric. Si una cuenta está
   cortada por falta de pago (o suspendida), no sale ninguna alerta de sus equipos. Todo aviso pasa por un punto
   único (`servidor/src/avisos/avisos.ts`, `enviarAviso`): las alertas de equipo se bloquean con la cuenta cortada;
   los avisos de la cuenta (cobro rechazado, recordatorio, corte) salen siempre. El módulo de alertas todavía no
   existe (depende del aviso `alerta` de Telemet): cuando se haga, manda todo por ahí.
2. **Datos.** Si la cuenta está cortada, la app no muestra equipos, mediciones ni historial: muestra "Tu suscripción
   está vencida" con el botón para pagar.
   - Quién decide: el servidor (`GET /api/cliente/acceso`), no el navegador.
   - Al volver a pagar, solo se ven los datos de cuando pagaba (decisión del 04/12): los períodos con el acceso
     cortado quedan ocultos y la app filtra por fecha lecturas, historial y alertas.
   - Límite (superado por la decisión siguiente, el proxy): ver abajo.
3. **Siempre se avisa antes del corte**, por email y WhatsApp, con fechas: el día del rechazo y un recordatorio
   `diasRecordatorioCorte` días antes (Configuración → Precio y cobro), y con bitácora en cada cambio de estado.
   WhatsApp sale cuando esté la integración de Twilio en Centinela; mientras tanto queda en la bitácora que no salió.

## Dos decisiones más de Eric del 08/12/2026: corte por equipo y proxy

1. **El corte por falta de pago es por equipo, no por cuenta**, porque el pago es por equipo. Cada equipo tiene sus
   períodos pagos, su vencimiento y su estado (`servidor/src/comercial/vigencia.ts`):
   - un cliente con 3 equipos y 1 vencido sigue viendo los otros 2;
   - del equipo vencido no ve datos y no le salen avisos;
   - al volver a pagarlo, ve solo los datos de los períodos pagos (el período nuevo empieza el día del pago);
   - los avisos previos al corte nombran el equipo (nombre en la app y serie).
   - **Mercado Pago** (reemplazado el 15/12/2026 por una suscripción por equipo, ver al final): una suscripción por pedido, por la cantidad de equipos de ese pedido (la doc de preapproval no
     prorratea las anuales y una suscripción por equipo multiplicaría checkouts y cobros). El estado y el corte se
     manejan por equipo: todos los equipos de un pedido comparten su cobro, así que un rechazo afecta a esos equipos
     y no a los de otros pedidos. **Agregar** equipos es siempre un pedido nuevo (su propia suscripción anual).
     **Quitar** un equipo de un pedido de varios rige desde la renovación: sigue vigente hasta el fin del año pago, el
     monto de la suscripción baja desde el próximo cobro (`PUT /preapproval/{id}` con el monto nuevo, con el descuento
     que corresponda a la cantidad que queda), al cobrarse la renovación su licencia pasa a baja y el equipo se
     devuelve (comodato). No se devuelve la parte del año. Quitar el único equipo es dar de baja el pedido.
   - Equipos sin licencia (los que el cliente tenía antes): vigentes mientras dure su año sin cargo. Compartidos por
     otra cuenta sin licencia: se ven (Telemet todavía no dice quién es el dueño).
   - La cuenta solo se corta entera si Eric la suspende.
2. **Proxy de Telemet, ya.** La app le habla a `/api/telemet` (solo cambió la URL base: `VITE_API_URL` en
   `.env.production`) y el servidor reenvía a `api.telemet.com.ar` con el token del cliente, que nunca se guarda ni se
   loguea (`servidor/src/rutas/proxyTelemet.ts`). Ahí se aplica la vigencia de cada equipo y el filtro por fechas
   (lecturas, historial, alertas y exportación); las escrituras sobre un equipo (rangos, usuarios) pasan solo si
   está vigente; lo de la cuenta (ingreso, registro, perfil, vincular) pasa sin control; lo que no está en la lista
   no pasa. Si algo nuestro falla, error claro (503) y nunca datos sin filtrar. La CSP de la app ya no permite
   conectarse a `api.telemet.com.ar`. La demo sigue con su API simulada (`/api/demo`).
   - **Lo que no cierra:** el cliente sigue teniendo su token de Telemet; quien lo use contra `api.telemet.com.ar` a
     mano puede saltear el proxy. Lo cierra Telemet (que acepte pedidos de la app solo desde el servidor de Eric, o
     que suspenda cuentas por `PUT /integracion/clientes/{id}/estado`).

## Verificación del 08/12/2026 (coordinador): sin Mercado Pago cargado y fin del año sin cargo

- Mientras Mercado Pago no esté cargado, "Agregar" lleva a `/suscripcion`, que muestra primero vincular un equipo (el
  camino de siempre) y un mensaje claro; no hay botón de pago.
- El fin del año sin cargo no corta a nadie sin aviso: avisos 30, 7 y 1 días antes (email y WhatsApp) con los equipos;
  al menos 7 días de aviso siempre (se estira solo); los equipos de antes se suscriben sin envío y su año pago empieza
  cuando termina el sin cargo.

## Decisión de Eric del 15/12/2026: una suscripción anual de Mercado Pago por equipo

Reemplaza "una suscripción por pedido" y "Quitar al renovar" (08/12/2026). Para controlar los pagos de cada equipo por
separado:

1. **Cada equipo con su propio preapproval**: se cobra, se pausa, se cancela y se da de baja solo, sin tocar los demás.
   La vigencia ya era por equipo (`comercial/vigencia.ts`); cambió el cobro.
2. **Descuento por cantidad**: se calcula al comprar según cuántos equipos lleva el cliente y queda en el monto de cada
   suscripción (también en las renovaciones).
3. **Quitar un equipo** es cancelar su suscripción (baja de ese equipo: sigue hasta el fin de su año pago).
4. **Factura de ARCA**: una por cada cobro de cada equipo.

**Cómo compra varios equipos (investigado el 15/12/2026 en la documentación oficial vigente de Mercado Pago
Argentina):**
- Suscripción sin plan con pago pendiente: cada `POST /preapproval` devuelve su propio `init_point`; solo el pagador
  la autoriza (un `PUT` con `authorized` con las credenciales del vendedor da error); no se documenta juntar varias en un
  checkout. developers: subscriptions/integration-configuration/subscription-no-associated-plan/pending-payments.
- Suscripción sin plan con pago autorizado: `card_token_id` generado con CardForm de MercadoPago.js; "es válido por 7
  días y puede usarse una sola vez", con código de seguridad (sin él se rechaza). No está documentado generar varios
  tokens con una sola carga del formulario. developers: subscriptions/integration-configuration/card-token,
  …/authorized-payments, reference/subscriptions/_preapproval/post, checkout-api-payments/…/integrate-via-core-methods.
- `POST /preapproval` no acepta `card_id` ni cliente guardado; el token sin código de seguridad se rechaza.

Opciones que se le presentaron: (A) un checkout por equipo, documentado; (B) un formulario de tarjeta y N suscripciones
autorizadas, solo con confirmación escrita de Mercado Pago; (C) seguir con una por pedido. **Eric eligió A.**

**Cómo quedó** (detalle en `docs/PROGRESO.md`, 15/12/2026): el pedido crea una suscripción por equipo y abre el
checkout del primero; los demás se pagan desde `/suscripcion` ("Equipo X de N", botón Pagar en cada uno, se retoma si
corta a la mitad con el mismo checkout); los que nunca se pagan quedan abandonados por el ciclo E10 (barrido diario,
`diasCancelarPendienteMP`). En la ficha: estado, pagos, suspender, reactivar y dar de baja por equipo. Términos versión
2026-12-15 con re-aceptación.

## Segunda decisión de Eric del 15/12/2026: un equipo por pedido, sin descuento por cantidad

Reemplaza los puntos 2 (descuento) y el pago de varios equipos de la decisión anterior:

1. **Un solo equipo por pedido**, sin elegir la cantidad: cada compra es un equipo con su suscripción y su checkout.
   Para sumar otro, otra compra. El servidor rechaza (400) cualquier otra cantidad.
2. **Sin descuento por cantidad por ahora**: se sacó de Precio y cobro, del cálculo y del esquema (migración 017). Si
   vuelve, se diseña de nuevo sobre compras de un equipo.
3. **El abuso posible** que se había anotado (pedir muchos equipos para llevarse el descuento y pagar uno) desaparece.
4. Términos: se ajustó el texto de la versión 2026-12-15 sin subirla, porque nadie la había aceptado todavía.
