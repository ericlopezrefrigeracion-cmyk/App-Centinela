# Pedido para Carlos (Telemet): API entre servidores y preguntas de seguridad

Documento de trabajo de Eric (04/12/2026) para hablar con Carlos. Sale de las decisiones de
`docs/superadmin-decisiones.md`. No es un mensaje: Eric lo usa para armar la charla o el mail.

## Para qué es

Telemet sigue siendo dueño de las cuentas, los equipos, las mediciones y las alertas. Eric se ocupa de lo comercial:
el plan, el cobro, el estado de pago, los avisos por WhatsApp y los legales. Para eso, el servidor de Eric
(`clientes.telemet.com.ar`) necesita hablar con el de Telemet (`api.telemet.com.ar`) de servidor a servidor.

Una regla manda todo lo demás: **si un cliente no paga, se le corta el acceso a los datos y las notificaciones.**
Siempre se le avisa antes. Nunca queda en "solo lectura": cuando vuelve a pagar, ve solo los datos que llegaron
mientras pagaba.

La llave común entre los dos sistemas es **el id de usuario de Telemet**, con el mail como respaldo.

## 1. Cómo se autentican los servidores

- **Una clave por servidor**, solo para esta integración. No es la de un usuario ni la del `/admin`.
- Va en la cabecera `Authorization: Bearer <clave>`, siempre por HTTPS.
- Tiene que poder **rotarse** sin cortar el servicio, con dos claves válidas a la vez durante el cambio.
- Si se puede, que acepte pedidos **solo desde la IP del servidor de Eric** (137.184.10.166).
- Todo lo que Eric cambie con esta clave tiene que quedar registrado del lado de Telemet: quién, qué, cuándo y el
  valor anterior.
- Errores en JSON con un código fijo, por ejemplo `{ "error": "cuenta_no_encontrada", "mensaje": "..." }`.

## 2. Endpoints que necesitamos

Fechas en ISO 8601 con zona (`2026-12-04T15:30:00Z`). Los ids, siempre los de Telemet.

### 2.1 Lista de clientes y equipos

`GET /integracion/clientes?cursor=<...>&limite=100&cambiados_desde=<fecha>`

- Paginado por cursor, para recorrer todo sin saltear ni repetir.
- `cambiados_desde` trae solo lo que cambió desde esa fecha, para sincronizar de a poco.

Cada cliente:

| Campo | Ejemplo | Para qué |
|---|---|---|
| `usuario_id` | `1234` | Llave común |
| `mail` | `ana@ejemplo.com` | Respaldo de la llave y aviso de cobro |
| `nombre`, `apellido`, `telefono` | | Ficha del cliente |
| `email_verificado` | `true` | Saber si el registro se completó |
| `creado_en` | | Fecha de alta |
| `estado` | `activo` / `suspendido` | El que pone Eric (ver 2.3) |
| `equipos` | lista | Ver abajo |

Cada equipo dentro del cliente:

| Campo | Para qué |
|---|---|
| `equipo_id` | Id interno de Telemet |
| `serie` | El número que figura en la etiqueta |
| `nombre`, `ubicacion` | Lo que cargó el cliente |
| `rol` | `dueño` o `compartido` (si otro se lo compartió) |
| `vinculado_en` | Para cobrar por equipo y por tiempo |
| `ultima_conexion` | Saber si funciona antes de cobrarle |

También `GET /integracion/clientes/{usuario_id}`, con el mismo formato y un solo cliente.

### 2.2 Últimas lecturas de un equipo

`GET /integracion/equipos/{equipo_id}/lecturas?desde=<fecha>&hasta=<fecha>`

- Para la vista sin inicio de sesión que va en el enlace del WhatsApp (decisión 6): muestra los datos de la última
  hora del equipo.
- Ese enlace lo firma y lo hace vencer el servidor de Eric. Telemet no tiene que exponer nada público.
- Si la cuenta está suspendida, este endpoint responde lo mismo que la app: sin datos.

### 2.3 Estado de la cuenta (lo cambia Eric)

`PUT /integracion/clientes/{usuario_id}/estado`

```json
{ "estado": "suspendido", "motivo": "falta_de_pago", "referencia": "cobro-2026-12-1234" }
```

- `estado`: `activo` o `suspendido`.
- La cabecera `Idempotency-Key` hace que repetir el mismo pedido no cambie nada dos veces. Nosotros reintentamos si
  hay un corte.
- La respuesta es el cliente con el estado nuevo.

Qué tiene que pasar con una cuenta **suspendida**:

1. La app no muestra datos. El login funciona, pero `/app/*` responde `403` con
   `{ "error": "cuenta_suspendida" }`, así la app puede mostrar "Tu suscripción está vencida" con el botón para
   pagar. No responde un 401: eso la mandaría al ingreso como si fuera un problema de contraseña.
2. Telemet no manda notificaciones de esa cuenta: ni mail ni push ni nada. Los equipos pueden seguir midiendo.
3. Al reactivar, **los datos del período suspendido no se muestran**: ni en el histórico ni en la exportación ni en
   las alertas. Para eso Telemet guarda los tramos (`suspendido_desde`, `suspendido_hasta`) y filtra.
4. Los usuarios a los que el dueño les **compartió** un equipo tampoco ven sus datos mientras la cuenta del dueño
   esté suspendida (ver la pregunta 4.4).

`GET /integracion/clientes/{usuario_id}/estados` devuelve el historial de cambios de estado, con fecha, motivo y
referencia.

## 3. Avisos (webhooks) de Telemet a Eric

Telemet hace un `POST` a `https://clientes.telemet.com.ar/api/webhooks/telemet` cada vez que pasa algo.

### 3.1 Firma

Cada aviso lleva tres cabeceras:

| Cabecera | Valor |
|---|---|
| `X-Telemet-Evento` | Id único del evento (UUID). Si llega dos veces, nosotros lo ignoramos. |
| `X-Telemet-Hora` | Segundos Unix del momento del envío. |
| `X-Telemet-Firma` | `sha256=` + HMAC-SHA256 en hexadecimal, con el secreto compartido, de `<hora>.<cuerpo exacto>`. |

- La firma cubre **la hora y el cuerpo tal como se mandan**, byte por byte. Así nadie puede reenviar un aviso viejo
  ni cambiarle un campo.
- Rechazamos los avisos con más de 5 minutos de diferencia de hora, y los que no tienen firma o la tienen mal.
- El secreto es distinto de la clave de la sección 1 y también tiene que poder rotarse.
- Respondemos `2xx` apenas lo guardamos. Si no respondemos (o respondemos `5xx`), Telemet reintenta con espera
  creciente durante al menos 24 horas, **con el mismo id de evento**.
- Un aviso no tiene que depender de que el anterior haya llegado. Si el orden importa, cada uno lleva su fecha
  (`ocurrido_en`).

### 3.2 Forma común

```json
{
  "id": "6f1c2b1e-...",
  "tipo": "equipo.vinculado",
  "ocurrido_en": "2026-12-04T15:30:00Z",
  "datos": { }
}
```

### 3.3 Eventos y sus campos

**`cuenta.alta`**: alguien se registró.

`usuario_id`, `mail`, `nombre`, `apellido`, `telefono`, `email_verificado`, `creado_en`.

Si también pueden mandar **`cuenta.email_verificado`** (con `usuario_id`, `mail` y `verificado_en`), nos sirve para
contar el registro completo sin depender del navegador del cliente.

**`equipo.vinculado`**: un equipo quedó asociado a una cuenta.

`usuario_id`, `mail`, `equipo_id`, `serie`, `nombre`, `ubicacion`, `rol` (`dueño` o `compartido`), `vinculado_en` y
`medio` (`qr`, `codigo` o `admin`).

**`equipo.desvinculado`**: un equipo dejó de estar asociado.

`usuario_id`, `equipo_id`, `serie`, `desvinculado_en` y `por` (`usuario`, `admin` o `telemet`).

**`alerta`**: el equipo salió de rango, se desconectó o volvió a la normalidad.

| Campo | Detalle |
|---|---|
| `alerta_id`, `equipo_id`, `serie`, `nombre_equipo` | Qué equipo |
| `usuario_id` | Del dueño |
| `destinatarios` | `usuario_id` y `mail` de cada uno que la tiene que recibir |
| `tipo` | `temperatura_alta`, `temperatura_baja`, `temperatura_critica`, `normalizada`, `sin_conexion`, `reconectado`, `sensor_sin_lectura`, `sensor_normalizado` |
| `valor`, `minimo`, `maximo`, `unidad` | `unidad` en `°C` |
| `inicio` | Cuándo empezó |
| `fin` | Si ya terminó |

Con esto, Eric manda el WhatsApp (un número por equipo) con el enlace a la vista de la última hora y registra cuándo
se vio. Telemet no manda WhatsApp.

**Hecho (15/12/2026).** Telemet ya lo manda (apagado con `INTEGRACION_WEBHOOK_ACTIVO` hasta que Eric le avise) y el
receptor está en producción (`servidor/src/avisos/telemet.ts`). Lo que quedó acordado con el informe de Telemet:

- Un aviso por alerta registrada, más uno cuando escala a crítica (una vez por episodio). Si el equipo tiene
  `alertas_cliente=false`, Telemet no manda; la vigencia la decide Centinela.
- `alerta_id` (entero o null; en `temperatura_critica` es el de la alerta que abrió el episodio, no sirve para dedupe),
  `equipo_id` (UUID de Telemet, el de `GET /app/equipos`), `serie` (8 hex en minúsculas), `usuario_id` (mail del dueño o
  null), `destinatarios` (`usuario_id` y `mail`, los dos el mail), `valor` en °C solo en los tipos de temperatura,
  `minimo` y `maximo` pueden ser null, `inicio` y `fin` en ISO UTC o null.
- Tipos (valor / inicio / fin): `temperatura_alta` y `temperatura_baja` (temperatura, ahora, null);
  **`temperatura_critica`** (nuevo: sigue fuera de rango pasado el retardo; última temperatura, cuando salió de rango,
  null); `normalizada` (temperatura, cuando salió, ahora); `sin_conexion` (null, último dato, null); `reconectado` (null,
  último dato antes del corte, ahora); **`sensor_sin_lectura`** (nuevo: conectado pero el sensor no mide; null, desde
  cuándo, null); **`sensor_normalizado`** (nuevo; null, desde cuándo no medía, ahora). El cierre de un episodio trae el
  mismo `inicio` que su apertura.
- Reintentos: todo lo que no sea 2xx se reintenta con el mismo id y cuerpo (30 s, 1, 2, 4 min… hasta 1 h entre
  intentos) y se descarta a las 24 h; timeout de 10 s, sin redirecciones. Puede llegar duplicado y desordenado.
- Un tipo de aviso o de alerta que Centinela no conoce se responde 2xx y queda en la bitácora.
- Telemet no manda WhatsApp: lo manda Centinela por Twilio, al número que el propietario carga en el detalle del equipo.
  La primera versión sale sin el enlace a las lecturas.

**`cuenta.estado`**: el estado se cambió desde el lado de Telemet, por ejemplo desde su `/admin`.

`usuario_id`, `estado`, `motivo`, `por` y `cambiado_en`. Así los dos sistemas no quedan distintos sin que nadie se
entere.

## 4. Preguntas de seguridad

### 4.1 Vincular un equipo con el código impreso

Hoy la app vincula un equipo con un código que escribe el cliente (`POST /app/equipos/registrar` y
`/app/equipos/vincular`). **Si ese código es el número de serie correlativo** (por ejemplo 1001, 1002, 1003), cualquiera
con una cuenta puede probar números seguidos y quedarse con los equipos de otro. Ve sus temperaturas, o le cambia los
rangos y le apaga las alertas.

Lo que proponemos, sea con QR o con código:

- **El código de vinculación no es la serie.** Es un valor al azar, generado con un generador seguro, de al menos
  128 bits en el QR (por ejemplo una dirección `https://clientes.telemet.com.ar/vincular?c=<22 caracteres al azar>`).
- Si además se imprime un código para escribir a mano: al menos 10 caracteres de un alfabeto sin letras que se
  confundan (sin 0/O ni 1/I/L), y un **límite de intentos** por cuenta y por IP.
- La serie correlativa puede seguir impresa para identificar el equipo, pero **nunca alcanza para vincularlo**.
- **Un solo dueño.** Si un equipo ya tiene dueño, el código no sirve para que otro se lo lleve: primero lo tiene que
  desvincular el dueño o Telemet. Para dárselo a otro usuario está "compartir", que hace el dueño.
- Cuando un equipo vuelve del comodato, **Telemet le cambia el código** antes de entregarlo a otro cliente.
- Cada vinculación y cada intento fallido quedan registrados. Se avisa por mail al dueño si alguien intenta vincular
  un equipo suyo.

Preguntas:

1. ¿Hoy el código es la serie, o es otro valor? ¿Cómo se genera?
2. ¿Qué pasa si alguien intenta vincular un equipo que ya tiene dueño?
3. ¿Hay límite de intentos en `registrar` y `vincular`?
4. ¿El QR que están pensando lleva un valor al azar o la serie?

### 4.2 El `/admin` de Telemet

1. ¿Tiene **doble factor** (por ejemplo Google Authenticator)? Desde ese panel se pueden ver y cambiar todas las
   cuentas, así que lo recomendamos obligatorio para todos los que entran.
2. ¿Tiene **límite de intentos**, por IP y por usuario, con bloqueo temporal?
3. ¿Queda registro de quién entró y qué cambió?
4. ¿Está abierto a internet o solo desde ciertas IP?

### 4.3 La sesión de la app

Hoy la API devuelve el token y la app lo guarda en `localStorage`. Cualquier script que llegue a correr en la página
(una librería comprometida, un error de escape) lo puede leer y usar desde otro lado.

¿Pueden dar la sesión con una **cookie `HttpOnly`**?

- La app (`clientes.telemet.com.ar`) y la API (`api.telemet.com.ar`) son del mismo sitio (`telemet.com.ar`), así que
  funciona sin cambiar de dominio.
- La cookie va con `HttpOnly`, `Secure` y `SameSite=Lax` (o `Strict`), y con `Domain` solo de la API.
- CORS con el origen exacto `https://clientes.telemet.com.ar` y `Access-Control-Allow-Credentials: true`. Nunca `*`.
- Contra pedidos falsificados, que la API revise la cabecera `Origin` en todo lo que cambia algo.
- Nosotros cambiamos la app para mandar los pedidos con credenciales y dejar de guardar el token.

Preguntas relacionadas:

1. ¿Cuánto dura el token?
2. ¿Hay renovación (refresh)?
3. ¿El token se invalida en el servidor al cerrar sesión y al cambiar la contraseña?

### 4.4 Cuentas suspendidas y equipos compartidos

Si el dueño de un equipo deja de pagar y ese equipo está compartido con otros usuarios, ¿esos usuarios dejan de verlo?

Proponemos que sí: el que paga es el dueño. Confirmar cómo lo pueden hacer de su lado.

## 5. Qué hace Eric con todo esto

- Arma el superadmin comercial: clientes, equipos, plan, cobros y estado.
- Cobra la suscripción anual con Mercado Pago (E10). Si no paga, avisa antes y después suspende con `PUT .../estado`.
- Manda los WhatsApp de alertas, un número por equipo, con el enlace firmado y la marca de "visto".
- Factura con el módulo común de comprobantes de ARCA.

Hasta tener estos endpoints, del lado de Eric no se escribe código del superadmin comercial.
