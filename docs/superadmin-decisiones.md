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
