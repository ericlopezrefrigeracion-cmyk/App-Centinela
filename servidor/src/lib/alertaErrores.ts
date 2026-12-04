// Alerta por email de cada error 500 (ESTANDARES.md E4, copia de Web-AltoqueAds). Deduplicada: el mismo error en la
// misma ruta avisa una vez cada 15 minutos, y nunca más de 20 emails por hora. Sin cuerpos, cookies ni tokens.
import type { Request } from 'express'
import type { Logger } from 'pino'
import { ahora, formatearFechaHora, msEntre } from './fecha'
import type { Correo } from './correo'

export const MINUTOS_ENTRE_IGUALES = 15
export const MAXIMO_POR_HORA = 20

const escapar = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export interface AlertaErrores {
  avisar(err: unknown, req: Request): Promise<boolean>
}

export function crearAlertaErrores(o: { correo: Correo; para: () => Promise<string>; log: Logger; activa: boolean; reloj?: () => Date }): AlertaErrores {
  const reloj = o.reloj ?? ahora
  const ultimaPorFirma = new Map<string, Date>()
  let enviadas: Date[] = []
  return {
    async avisar(err, req) {
      if (!o.activa) return false
      const e = err instanceof Error ? err : new Error(String(err))
      const ruta = `${req.baseUrl ?? ''}${typeof req.route?.path === 'string' ? req.route.path : req.path}`
      const firma = `${e.name}:${e.message.slice(0, 200)}:${req.method} ${ruta}`
      const momento = reloj()
      const ultima = ultimaPorFirma.get(firma)
      if (ultima && msEntre(ultima, momento) < MINUTOS_ENTRE_IGUALES * 60_000) return false
      enviadas = enviadas.filter(t => msEntre(t, momento) < 60 * 60_000)
      if (enviadas.length >= MAXIMO_POR_HORA) return false
      ultimaPorFirma.set(firma, momento)
      enviadas.push(momento)
      if (ultimaPorFirma.size > 500) ultimaPorFirma.clear()
      const usuario = req.usuario ? req.usuario.id : 'sin sesión'
      const datos: [string, string][] = [['Ruta', `${req.method} ${ruta}`], ['IP', req.ip ?? '—'], ['Usuario', usuario], ['Error', `${e.name}: ${e.message}`], ['Cuándo', formatearFechaHora(momento)]]
      const html = `<div style="font-family:monospace;max-width:640px;margin:0 auto"><h2 style="color:#dc2626">Error 500 en Centinela</h2>
<table>${datos.map(([k, v]) => `<tr><td style="padding:4px 8px;font-weight:bold">${k}</td><td style="padding:4px 8px">${escapar(v)}</td></tr>`).join('')}</table>
<pre style="background:#f1f5f9;padding:16px;font-size:12px;overflow:auto">${escapar((e.stack ?? 'sin stack').slice(0, 4000))}</pre></div>`
      try {
        await o.correo.enviar({ para: await o.para(), asunto: `[Centinela] Error 500 — ${req.method} ${ruta}`.slice(0, 200), html })
        return true
      } catch (errEnvio) {
        o.log.warn({ err: errEnvio }, 'No se pudo mandar la alerta del error 500')
        return false
      }
    },
  }
}
