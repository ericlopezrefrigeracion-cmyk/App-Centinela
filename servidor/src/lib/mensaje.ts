// Mensaje central, pilares y preguntas de Centinela (pedido de Eric del 05/12/2026, Web-redes/docs/mensaje-quirurgico.md,
// Parte 4): el mismo mensaje de las redes, fuera de las redes. Es un parámetro editable (superadmin → Configuración →
// Mensaje y preguntas, con bitácora), no texto fijo en la página: la landing /martin lo usa en la bajada de la portada,
// las descripciones (meta y og), el bloque de los tres pilares y el único bloque de preguntas (visible y FAQPage del
// JSON-LD, que salen de la misma lista para que nunca difieran).
// Sin dependencias: también lo usa el armado del sitio (sitio/vite.config.ts) para la copia estática de la landing.
//
// Las respuestas están ajustadas a lo que hace la app de verdad (ver docs/PROGRESO.md, 05/12/2026): sin luz no mide pero
// el aviso de que dejó de reportar sale igual (alertas "desconexion" y "reconexion", src/lib/alertas.ts); necesita WiFi
// (no hay otra conexión); la demora del aviso va de 5 a 180 minutos (src/lib/validaciones.ts); el historial se
// descarga en PDF, del día o de la semana (src/lib/reportes.ts): por eso "registro exportable" y nunca Excel. Nunca prometer que evita la falla o la pérdida, que
// funciona sin luz o sin WiFi, aval de ANMAT ni cifras; palabras a evitar: IoT, telemetría, monitoreo remoto, sensor
// inteligente, solución, plataforma, dashboard, tiempo real (lo vigilan los tests).

import { escaparHtml } from './lema'

export interface Pilar {
  /** "Aviso en el momento" */
  nombre: string
  /** La prueba: qué hace el producto, dicho como hecho. */
  prueba: string
}

export interface Pregunta { pregunta: string; respuesta: string }

export interface MensajeLanding {
  /** El mensaje central: va como bajada de la portada (el título es el lema) y en las descripciones. */
  central: string
  /** Los pilares (tres): el bloque "Lo que te da Centinela". */
  pilares: Pilar[]
  /** Las preguntas: primero las objeciones, después las dudas frecuentes. Un solo bloque y un solo FAQPage. */
  preguntas: Pregunta[]
}

/** Palabras que no van en ningún texto de Centinela (Web-redes/docs/mensaje-quirurgico.md, "Palabras a evitar"). */
export const PALABRAS_A_EVITAR = ['iot', 'telemetría', 'telemetria', 'monitoreo remoto', 'sensor inteligente', 'solución', 'solucion', 'plataforma', 'dashboard', 'tiempo real']

/** Lo de entrada (el seed lo carga una vez; después se edita en el superadmin). */
export const MENSAJE_INICIAL: MensajeLanding = {
  central: 'Si la temperatura se va de rango o el equipo se queda sin luz, te enterás en el momento. No cuando abrís la puerta.',
  // Pilares y objeciones con el texto de Web-redes/docs/una-landing-por-proyecto.md (05/12/2026): en producción los cambia
  // la migración 006 (el seed no pisa un parámetro que ya está). El aviso de que el equipo perdió conexión, con las
  // palabras de Eric (05/12/2026), en el primer pilar y en la objeción de la luz: en producción, la migración 008.
  pilares: [
    {
      nombre: 'Aviso en el momento',
      prueba: 'Mide minuto a minuto y, si sale del rango, te llega el aviso por WhatsApp y mail. Avisa que el equipo perdió conexión. Puede suceder por falta de energía o por falta de internet. Rango y demora configurables.',
    },
    {
      nombre: 'Historial para responder "¿qué pasó?"',
      prueba: 'Registro exportable: desde cuándo, cuánto tiempo y hasta qué temperatura.',
    },
    {
      nombre: 'Se instala solo',
      prueba: 'Cinco minutos, sin técnico. Necesita WiFi y un enchufe.',
    },
  ],
  preguntas: [
    // Las cinco objeciones, con la respuesta del documento.
    { pregunta: 'Si se corta la luz, tampoco anda.', respuesta: 'Cierto, no funciona sin luz. Pero avisa que el equipo perdió conexión, así te enterás igual.' },
    { pregunta: 'Ya paso a mirar todos los días.', respuesta: 'Entre una pasada y la otra hay muchas horas; una heladera cerrada aguanta pocas.' },
    { pregunta: 'Ya tengo un termómetro con máxima y mínima.', respuesta: 'Te dice que pasó. No avisa mientras pasa ni dice a qué hora empezó.' },
    { pregunta: '¿Y si me llena de alarmas por abrir la puerta?', respuesta: 'Se configura una demora: avisa solo si sigue fuera de rango pasado ese tiempo.' },
    { pregunta: 'No tengo WiFi ahí.', respuesta: 'Necesita WiFi. Si no hay, hoy no es para ese lugar.' },
    // Lo que ya tenía la landing y no choca.
    { pregunta: '¿Sirve para algo que no sea una heladera?', respuesta: 'Sí. Sirve para cualquier lugar, equipo o producto que dependa de una temperatura: una sala de servidores, una cámara de frío, una heladera de medicamentos y vacunas, un freezer, un depósito o un laboratorio.' },
    { pregunta: '¿Cómo me llegan los avisos?', respuesta: 'Por WhatsApp y por mail. También los ves en la app, con la hora de cada uno.' },
    { pregunta: '¿Evita que algo se eche a perder o que falle un equipo?', respuesta: 'No lo evita: te avisa en el momento para que puedas actuar a tiempo. El que salva la mercadería es quien recibe el aviso.' },
    { pregunta: '¿Certifica alguna norma?', respuesta: 'No. Centinela no certifica ninguna norma ni reemplaza los controles que te pidan. Te avisa y te deja el historial, que podés descargar cuando lo necesites.' },
    { pregunta: '¿Qué pasa cuando me registro?', respuesta: 'Creás tu cuenta en la app de Centinela y confirmás tu email con un código. Con la cuenta ya podés entrar a la app; te contactamos para que tengas tu equipo.' },
  ],
}

const limpio = (t: string | null | undefined) => (t ?? '').replace(/\s+/g, ' ').trim()

/**
 * El mensaje listo para usar: textos limpios y, si algo falta (vacío o roto), lo de entrada. La landing nunca queda sin
 * título, sin pilares o sin preguntas.
 */
export function mensajeEfectivo(m: Partial<MensajeLanding> | null | undefined): MensajeLanding {
  const central = limpio(m?.central) || MENSAJE_INICIAL.central
  const pilares = (Array.isArray(m?.pilares) ? m.pilares : [])
    .map(p => ({ nombre: limpio(p?.nombre), prueba: limpio(p?.prueba) }))
    .filter(p => p.nombre && p.prueba)
  const preguntas = (Array.isArray(m?.preguntas) ? m.preguntas : [])
    .map(p => ({ pregunta: limpio(p?.pregunta), respuesta: limpio(p?.respuesta) }))
    .filter(p => p.pregunta && p.respuesta)
  return {
    central,
    pilares: pilares.length ? pilares : MENSAJE_INICIAL.pilares,
    preguntas: preguntas.length ? preguntas : MENSAJE_INICIAL.preguntas,
  }
}

/** Escapado para HTML que además neutraliza las llaves (un texto con "{{casos}}" no se vuelve a reemplazar). */
const html = (t: string) => escaparHtml(t).replace(/\{/g, '&#123;').replace(/\}/g, '&#125;')

/** Las tarjetas de los pilares ({{pilares}} en la plantilla). */
export function htmlPilares(pilares: Pilar[]): string {
  return pilares
    .map(p => `<article class="tarjeta"><h3>${html(p.nombre)}</h3><p>${html(p.prueba)}</p></article>`)
    .join('\n          ')
}

/** El bloque de preguntas visible ({{preguntas}}): cada una se abre y se cierra. */
export function htmlPreguntas(preguntas: Pregunta[]): string {
  return preguntas
    .map(p => `<details>\n          <summary>${html(p.pregunta)}</summary>\n          <p>${html(p.respuesta)}</p>\n        </details>`)
    .join('\n        ')
}

/**
 * Las preguntas del FAQPage ({{preguntas_jsonld}}): el mismo texto que se ve, como JSON. "<" va como \u003c para que
 * nada cierre el <script>, y las llaves como \u007b \u007d (JSON válido, sin marcas que otro paso reemplace).
 */
export function jsonLdPreguntas(preguntas: Pregunta[]): string {
  const lista = preguntas.map(p => ({ '@type': 'Question', name: p.pregunta, acceptedAnswer: { '@type': 'Answer', text: p.respuesta } }))
  // Las llaves solo dentro de los textos (las de los objetos JSON quedan como están).
  return JSON.stringify(lista)
    .replace(/"(?:[^"\\]|\\.)*"/g, s => s.replace(/\{/g, '\\u007b').replace(/\}/g, '\\u007d'))
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
}

/**
 * Aplica el mensaje a la plantilla: {{mensaje}} (texto escapado, sirve en atributos), {{pilares}}, {{preguntas}} y
 * {{preguntas_jsonld}}. Nada de esto queda en la salida.
 */
export function aplicarMensaje(plantilla: string, m: Partial<MensajeLanding> | null | undefined): string {
  const e = mensajeEfectivo(m)
  return plantilla
    .replaceAll('{{preguntas_jsonld}}', jsonLdPreguntas(e.preguntas))
    .replaceAll('{{preguntas}}', htmlPreguntas(e.preguntas))
    .replaceAll('{{pilares}}', htmlPilares(e.pilares))
    .replaceAll('{{mensaje}}', html(e.central))
}
