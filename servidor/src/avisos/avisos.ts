// Punto único de los avisos a los clientes (aclaración de Eric del 08/12/2026): los avisos por WhatsApp (Twilio) y por
// email los manda este servidor, y todos pasan por acá. Así hay un solo lugar que decide:
//   - Alertas de los equipos (temperatura, sin conexión…): si ese equipo no está vigente (vencido por falta de pago,
//     de baja, sin suscripción o con la cuenta suspendida; comercial/vigencia.ts), no sale ninguna, por ningún canal.
//     El corte es por equipo: los demás equipos del cliente siguen avisando. Una cuenta que todavía no conocemos (nunca
//     abrió la app desde que existe el proxy) no se bloquea. El módulo de alertas (cuando llegue el aviso firmado `alerta` de Telemet,
//     docs/pedido-telemet.md 3.3) tiene que mandar todo con enviarAviso(tipo 'alerta_equipo').
//   - Avisos de la cuenta (cobro rechazado, aviso de corte, corte, renovación): salen siempre, también a una cuenta
//     cortada, porque son los que le dicen cómo volver.
// WhatsApp: todavía no hay integración de Twilio en Centinela (credenciales, número y plantillas aprobadas por Meta).
// Hasta tenerla, el canal responde "sin_canal" y queda en la bitácora que no salió; el email sale igual.
import type { Contexto } from '../contexto'
import { registrarBitacora } from '../lib/bitacora'
import { clientePorMail, vigenciaDe } from '../comercial/vigencia'
import { enviarAlCliente, type EmailCliente } from '../comercial/emails'

export type Canal = 'email' | 'whatsapp'
export type TipoAvisoCliente = 'alerta_equipo' | 'cuenta'
export type ResultadoCanal = 'enviado' | 'bloqueado' | 'sin_canal' | 'sin_destino' | 'error'

/** El canal de WhatsApp, cuando exista (Twilio con plantillas UTILITY). Los tests pasan uno falso. */
export interface CanalWhatsApp { enviar(telefono: string, e: EmailCliente): Promise<void> }

export interface Aviso extends EmailCliente {
  tipo: TipoAvisoCliente
  mail: string | null
  telefono?: string | null
  telemetUsuarioId?: string | null
  /** Alertas de equipo: el equipo (id de Telemet). */
  equipoId?: string | null
  canales: Canal[]
  /** Para la bitácora: a qué cliente o pedido se refiere. */
  entidad?: { tipo: string; id: string }
}

export async function enviarAviso(ctx: Contexto, a: Aviso, whatsapp: CanalWhatsApp | null = null): Promise<Record<Canal, ResultadoCanal>> {
  const r: Record<Canal, ResultadoCanal> = { email: 'sin_destino', whatsapp: 'sin_destino' }
  if (a.tipo === 'alerta_equipo') {
    const c = await clientePorMail(ctx, { mail: a.mail, telemetUsuarioId: a.telemetUsuarioId })
    const v = c && a.equipoId ? await vigenciaDe(ctx, c, a.equipoId) : null
    if (c && (!a.equipoId || !v?.vigente)) {
      for (const canal of a.canales) r[canal] = 'bloqueado'
      await registrarBitacora(ctx.db, { accion: 'aviso_bloqueado', entidad: 'cliente', entidadId: c.id, detalle: { equipo: a.equipoId ?? null, motivo: v?.motivo ?? 'sin_equipo', asunto: a.asunto, canales: a.canales } })
      return r
    }
  }
  for (const canal of a.canales) {
    try {
      if (canal === 'email') {
        if (!a.mail) continue
        await enviarAlCliente(ctx, a.mail, a)
        r.email = 'enviado'
      } else {
        if (!a.telefono) continue
        if (!whatsapp) { r.whatsapp = 'sin_canal'; continue }
        await whatsapp.enviar(a.telefono, a)
        r.whatsapp = 'enviado'
      }
    } catch (err) {
      r[canal] = 'error'
      ctx.log.warn({ err, canal }, 'No salió un aviso al cliente')
    }
  }
  if (a.tipo === 'cuenta' && a.canales.includes('whatsapp') && r.whatsapp !== 'enviado') {
    await registrarBitacora(ctx.db, { accion: 'whatsapp_no_enviado', entidad: a.entidad?.tipo, entidadId: a.entidad?.id ?? null, detalle: { asunto: a.asunto, resultado: r.whatsapp } })
  }
  return r
}
