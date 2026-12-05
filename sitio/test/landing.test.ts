// Landing /martin: quien escribe la dirección a mano cuenta como el canal del personaje; con utm o gclid manda la URL;
// quien viene de otro sitio sin parámetros queda orgánico. Y el HTML cumple lo de "Lo que nunca se dice".
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { urlParaAtribucion } from '../src/landing/atribucionLanding'
import { aplicarLema } from '../../servidor/src/lib/lema'
import { aplicarCasos, CASOS_INICIALES } from '../../servidor/src/lib/casos'
import { aplicarMensaje, MENSAJE_INICIAL, PALABRAS_A_EVITAR } from '../../servidor/src/lib/mensaje'

describe('atribución de la landing', () => {
  it('sin parámetros y sin sitio de referencia: canal martin escrito a mano', () => {
    const u = new URL(urlParaAtribucion('https://clientes.telemet.com.ar/martin', ''))
    expect([u.searchParams.get('utm_source'), u.searchParams.get('utm_medium'), u.searchParams.get('utm_campaign')]).toEqual(['martin', 'social', 'martin'])
  })
  it('con los utm de la bio manda la URL tal cual', () => {
    const url = 'https://clientes.telemet.com.ar/martin?utm_source=instagram&utm_medium=social&utm_campaign=martin'
    expect(urlParaAtribucion(url, 'https://l.instagram.com/')).toBe(url)
  })
  it('desde un buscador sin parámetros: sin atribución inventada', () => {
    expect(urlParaAtribucion('https://clientes.telemet.com.ar/martin', 'https://www.google.com/')).toBe('https://clientes.telemet.com.ar/martin')
  })
  it('una navegación dentro del mismo sitio no cuenta como externa', () => {
    expect(new URL(urlParaAtribucion('https://clientes.telemet.com.ar/martin', 'https://clientes.telemet.com.ar/login')).searchParams.get('utm_source')).toBe('martin')
  })
})

describe('contenido de la landing', () => {
  const html = readFileSync(join(import.meta.dirname, '..', 'martin', 'index.html'), 'utf8')
  const texto = html.replace(/<[^>]+>/g, ' ').toLowerCase()
  it('botón principal "Registrate" hacia /registro, canonical absoluto y la declaración de IA', () => {
    expect(html).toContain('<a class="boton" href="/registro" data-registro>Registrate</a>')
    expect(html).toContain('<link rel="canonical" href="https://clientes.telemet.com.ar/martin">')
    expect(texto).toContain('personaje creado con ia por centinela')
  })
  // La página armada como la sirve la API con lo de entrada (lema, casos y mensaje).
  const armada = aplicarMensaje(aplicarCasos(aplicarLema(html, 'La tranquilidad de saber.'), CASOS_INICIALES), MENSAJE_INICIAL)
  const textoArmado = armada.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').toLowerCase()
  it('preguntas honestas: sin luz no mide pero avisa, necesita WiFi, no certifica normas', () => {
    expect(textoArmado).toContain('no certifica ninguna norma ni reemplaza los controles')
    expect(textoArmado).toContain('no funciona sin luz. pero avisa que el equipo perdió conexión, así te enterás igual')
    expect(textoArmado).toContain('avisa que el equipo perdió conexión. puede suceder por falta de energía o por falta de internet.')
    expect(textoArmado).toContain('necesita wifi')
    expect(textoArmado).toContain('dejó de reportar')
  })
  it('el lema (pedido del 04/12/2026, queda como está) en el título, la descripción, el og:title, el título de la portada y el cierre', () => {
    expect(html).toContain('<title>{{#lema}}{{lema}} {{/lema}}Centinela, monitoreo de temperatura para lo que no puede fallar</title>')
    expect(html).toContain('<meta name="description" content="{{#lema}}{{lema}} {{/lema}}{{mensaje}} ')
    expect(html).toContain('<meta property="og:title" content="Centinela{{#lema}}: {{lema}}{{/lema}}">')
    expect(html).toContain('{{#lema}}<h1>{{lema}}</h1>')
    expect(html).toContain('{{#lema}}<h2>{{lema}}</h2>')
    expect(texto).not.toContain('si tu cámara se sale de temperatura, te enterás al instante')
    expect(texto).toContain('minuto a minuto')
    expect(textoArmado).toContain('historial')
  })
  it('título "La tranquilidad de saber." y el mensaje central de bajada (una-landing-por-proyecto, 05/12/2026)', () => {
    expect(html).toContain('<meta property="og:description" content="{{mensaje}}">')
    const central = MENSAJE_INICIAL.central
    // Con lema: h1 = lema y bajada = mensaje central; un solo h1.
    expect(armada).toContain(`<h1>La tranquilidad de saber.</h1>
          <p class="bajada bajada-mensaje">${central}</p>`)
    expect((armada.match(/<h1[ >]/g) ?? []).length).toBe(1)
    expect(armada).toContain('<p class="antetitulo">Centinela</p>')
    // Sin lema (copia estática): el mensaje central queda de título, también un solo h1.
    const sinLema = aplicarMensaje(aplicarLema(html, ''), MENSAJE_INICIAL)
    expect(sinLema).toContain(`<h1 class="titulo-mensaje">${central}</h1>`)
    expect((sinLema.match(/<h1[ >]/g) ?? []).length).toBe(1)
    expect(armada).toContain(`<meta name="description" content="La tranquilidad de saber. ${central} `)
    // La bajada vieja ("Monitoreo de temperatura para lo que no puede fallar") ya no está en la página: la reemplaza el
    // mensaje (en el <title> queda "monitoreo de temperatura", por búsqueda).
    expect(armada.slice(armada.indexOf('<body')).toLowerCase()).not.toContain('monitoreo de temperatura para lo que no puede fallar')
  })
  it('tres pilares y un solo bloque de preguntas con las cinco objeciones, igual al único FAQPage', () => {
    expect(html).toMatch(/<div class="tarjetas tarjetas-pilares">\s*\{\{pilares\}\}\s*<\/div>/)
    expect((armada.match(/<h3>Aviso en el momento<\/h3>|<h3>Historial para responder|<h3>Se instala solo<\/h3>/g) ?? []).length).toBe(3)
    expect((armada.match(/<h2 id="t-faq">/g) ?? []).length).toBe(1)
    expect((armada.match(/"@type": "FAQPage"/g) ?? []).length).toBe(1)
    for (const o of ['si se corta la luz, tampoco anda.', 'ya paso a mirar todos los días.', 'ya tengo un termómetro con máxima y mínima.', '¿y si me llena de alarmas por abrir la puerta?', 'no tengo wifi ahí.']) {
      expect(textoArmado).toContain(o)
    }
    // El JSON-LD es válido y sus preguntas son exactamente las que se ven, en el mismo orden.
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(armada)![1]!)
    const faq = ld['@graph'].find((n: { '@type': string }) => n['@type'] === 'FAQPage')
    const vistas = [...armada.matchAll(/<summary>([^<]*)<\/summary>/g)].map(m => m[1])
    expect(faq.mainEntity.map((q: { name: string }) => q.name)).toEqual(vistas)
    expect(vistas).toHaveLength(MENSAJE_INICIAL.preguntas.length)
  })
  it('sin palabras a evitar en ningún lado (texto visible, meta, og ni JSON-LD)', () => {
    const todo = armada.toLowerCase()
    for (const p of PALABRAS_A_EVITAR) expect(todo).not.toContain(p)
  })
  it('la copia estática (sin lema) no deja ninguna marca a la vista', () => {
    expect(aplicarMensaje(aplicarCasos(aplicarLema(html, ''), CASOS_INICIALES), MENSAJE_INICIAL)).not.toContain('{{')
    expect(aplicarLema(html, '')).toContain('<title>Centinela, monitoreo de temperatura para lo que no puede fallar</title>')
    expect(aplicarLema(html, 'La tranquilidad de saber.')).toContain('<h1>La tranquilidad de saber.</h1>')
  })
  it('nunca: precio, "cumple con", ANMAT ni porcentajes; y no promete evitar la pérdida', () => {
    // "no funciona sin luz" sí (lo dice el documento); prometer que funciona sin luz o sin WiFi, no.
    expect(textoArmado).not.toMatch(/\$\s?\d|precio|cuesta|anmat|cumple con|\d+\s?%|(?<!no )funciona sin (luz|wifi)/)
    expect(textoArmado).not.toMatch(/excel|xlsx/)
    expect(textoArmado).toContain('cinco minutos')
    expect(textoArmado).toContain('no lo evita: te avisa en el momento')
  })
  it('para todo lo que depende de una temperatura (pedido del 04/12/2026): bajada nueva y casos de Configuración', () => {
    expect(texto).not.toContain('para cámaras y heladeras')
    expect(texto).not.toContain('de cámaras y heladeras')
    // Los casos y los avisos de la portada no están escritos en la página: salen de Configuración → Casos de uso.
    expect(html).toMatch(/<ul class="casos">\s*\{\{casos\}\}\s*<\/ul>/)
    expect(html).toContain('{{avisos}}')
    expect(texto).not.toContain('cámara 1 fuera de rango')
    // La meta y el JSON-LD nombran los casos.
    expect(armada).toMatch(/<meta name="description" content="[^"]*salas de servidores[^"]*heladeras de medicamentos y vacunas/)
    expect(html).toMatch(/"description": "Sensor de temperatura con WiFi para todo lo que depende de una temperatura \(salas de servidores/)
    // La copia estática lleva los casos de entrada, con la portada variada.
    const estatica = aplicarMensaje(aplicarCasos(aplicarLema(html, ''), CASOS_INICIALES), MENSAJE_INICIAL)
    expect(estatica).toContain('<h3>Sala de servidores</h3>')
    expect(estatica).toContain('<p class="aviso-titulo">Heladera de vacunas: dejó de reportar</p>')
  })
})
