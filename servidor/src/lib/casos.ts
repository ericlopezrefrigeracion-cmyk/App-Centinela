// Casos de uso de Centinela (pedido de Eric del 04/12/2026, Web-redes/docs/centinela-todo-lo-que-depende-de-temperatura.md):
// Centinela no es solo para cámaras y heladeras, es para todo lo que depende de una temperatura (salas de servidores,
// cámaras de frío, heladeras de medicamentos y vacunas, freezers, depósitos, laboratorios…). Los casos son un parámetro
// editable (superadmin → Configuración → Casos de uso, con bitácora), no una lista en la página: la landing /martin
// muestra cada caso con su riesgo concreto y, en la portada, el aviso de ejemplo de los casos marcados "en la portada".
// Sin dependencias: también lo usa el armado del sitio (sitio/vite.config.ts) para la copia estática de la landing.
//
// Salud y medicamentos: nada de prometer cumplimiento de cadena de frío, ANMAT, normas ni certificaciones. Se puede
// decir que avisa y que deja historial exportable (lo vigila sitio/test/landing.test.ts sobre los casos de entrada).

import { escaparHtml } from './lema'

/** Fuera de rango (punto rojo, con la temperatura) o sin conexión (punto gris, "dejó de reportar"). */
export type TipoAviso = 'fuera_de_rango' | 'sin_conexion'
export const TIPOS_AVISO: TipoAviso[] = ['fuera_de_rango', 'sin_conexion']

export interface CasoUso {
  /** "Sala de servidores", "Heladera de medicamentos y vacunas"… */
  nombre: string
  /** El riesgo concreto, en una o dos frases. */
  riesgo: string
  /** Si su aviso de ejemplo va en la portada de la landing (conviene dos, de casos distintos). */
  portada: boolean
  /** El aviso de ejemplo, como llega por WhatsApp. `valor` (la temperatura) solo para fuera de rango. */
  aviso: { tipo: TipoAviso; titulo: string; valor: string; detalle: string }
}

/** Los casos de entrada (el seed los carga una vez; después se editan en el superadmin). */
export const CASOS_INICIALES: CasoUso[] = [
  {
    nombre: 'Sala de servidores',
    riesgo: 'El aire acondicionado de la sala se corta un viernes a la noche y los equipos levantan temperatura todo el fin de semana sin que nadie se entere.',
    portada: true,
    aviso: { tipo: 'fuera_de_rango', titulo: 'Sala de servidores fuera de rango', valor: '31 °C', detalle: 'Rango: 18 a 27 °C · desde las 02:14' },
  },
  {
    nombre: 'Heladera de medicamentos y vacunas',
    riesgo: 'Un corte de luz de noche o la puerta mal cerrada en la farmacia o el vacunatorio, y la heladera pasa horas fuera de su rango sin que nadie lo vea.',
    portada: true,
    aviso: { tipo: 'sin_conexion', titulo: 'Heladera de vacunas: dejó de reportar', valor: '', detalle: 'Puede ser un corte de luz o de internet · 03:40' },
  },
  {
    nombre: 'Cámara de frío',
    riesgo: 'En una ola de calor el compresor no da abasto y la mercadería de toda la semana queda en juego.',
    portada: false,
    aviso: { tipo: 'fuera_de_rango', titulo: 'Cámara de frío fuera de rango', valor: '9,4 °C', detalle: 'Rango: 0 a 4 °C · desde las 03:12' },
  },
  {
    nombre: 'Freezer',
    riesgo: 'Una puerta que no cerró bien o un corte de luz largo, y lo congelado se empieza a descongelar de a poco.',
    portada: false,
    aviso: { tipo: 'sin_conexion', titulo: 'Freezer del local: dejó de reportar', valor: '', detalle: 'Puede ser un corte de luz o de internet · 02:47' },
  },
  {
    nombre: 'Depósito, laboratorio o lo que tengas que cuidar',
    riesgo: 'Alimentos, muestras, cultivos o mercadería que tiene que quedarse en un rango: si se sale, te enterás en el momento, no cuando ya pasó.',
    portada: false,
    aviso: { tipo: 'fuera_de_rango', titulo: 'Depósito fuera de rango', valor: '29 °C', detalle: 'Rango: 15 a 25 °C · desde las 14:05' },
  },
]

/** Los casos cuyo aviso va en la portada; si no hay ninguno marcado, los dos primeros (la portada nunca queda vacía). */
export function casosDePortada(casos: CasoUso[]): CasoUso[] {
  const marcados = casos.filter(c => c.portada)
  return marcados.length ? marcados : casos.slice(0, 2)
}

/** Las tarjetas de los casos ({{casos}} en la plantilla de la landing). */
export function htmlCasos(casos: CasoUso[]): string {
  return casos
    .map(c => `<li class="caso"><h3>${escaparHtml(c.nombre)}</h3><p>${escaparHtml(c.riesgo)}</p></li>`)
    .join('\n          ')
}

/** Los avisos de ejemplo de la portada ({{avisos}}), separados como mensajes seguidos de WhatsApp. */
export function htmlAvisos(casos: CasoUso[]): string {
  return casosDePortada(casos)
    .map(c => {
      const punto = c.aviso.tipo === 'fuera_de_rango' ? 'punto-rojo' : 'punto-gris'
      const valor = c.aviso.tipo === 'fuera_de_rango' && c.aviso.valor.trim() ? `\n          <p class="aviso-temp">${escaparHtml(c.aviso.valor.trim())}</p>` : ''
      return `<div class="aviso-cabecera"><span class="punto ${punto}" aria-hidden="true"></span> Centinela · WhatsApp</div>
          <p class="aviso-titulo">${escaparHtml(c.aviso.titulo)}</p>${valor}
          <p class="aviso-detalle">${escaparHtml(c.aviso.detalle)}</p>`
    })
    .join('\n          <div class="aviso-separador"></div>\n          ')
}

/** Aplica los casos a la plantilla de la landing: {{casos}} y {{avisos}}. Nada de esto queda en la salida. */
export function aplicarCasos(html: string, casos: CasoUso[]): string {
  return html.replaceAll('{{casos}}', htmlCasos(casos)).replaceAll('{{avisos}}', htmlAvisos(casos))
}
