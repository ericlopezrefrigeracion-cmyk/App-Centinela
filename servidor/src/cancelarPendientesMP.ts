// Suscripciones pendientes de Mercado Pago creadas por Centinela (ESTANDARES E10, punto 6): lista las que el barrido
// diario cancelaría (huérfanas, reemplazadas o vencidas). --aplicar las cancela (cada una queda en la actividad);
// --todas muestra todo lo pendiente de la cuenta (también lo de otras apps, que nunca se toca).
//   docker compose run --rm --no-deps api node dist/cancelarPendientesMP.js [--aplicar] [--todas]
import pino from 'pino'
import type { Contexto } from './contexto'
import { leerConfig } from './config'
import { crearCifrador } from './lib/cifrado'
import { crearDb } from './lib/db'
import { barrerPendientesMP } from './comercial/pendientesMP'
import { clienteMP } from './comercial/cuentaMP'

const aplicar = process.argv.includes('--aplicar')
const todas = process.argv.includes('--todas')
const config = leerConfig()
const db = crearDb(config.DATABASE_URL, 1)
const ctx = { config, db, cifrador: crearCifrador(config.MASTER_KEY), log: pino({ level: 'warn' }) } as unknown as Contexto
try {
  if (todas) {
    const mp = await clienteMP(ctx)
    if (!mp) throw new Error('Falta el access token de Mercado Pago (Integraciones)')
    for (const p of await mp.buscarPendientes()) console.log(`${p.id}  ${p.creada ?? '?'}  ${p.monto ?? '?'}  ${p.externalReference ?? '-'}  ${p.backUrl ?? '-'}  ${p.motivo ?? ''}`)
  }
  const r = await barrerPendientesMP(ctx, { aplicar })
  console.log(`Revisadas: ${r.revisadas}. Candidatas de Centinela: ${r.candidatas.length}.`)
  for (const c of r.candidatas) console.log(`${c.id}  ${c.motivo}  equipo ${c.suscripcionId ?? '-'}  ${c.creada ?? '?'}  ${c.monto ?? '?'}`)
  if (aplicar) console.log(`Canceladas: ${r.canceladas}. Sin cambio: ${r.sinCambio}. Equipos sin checkout abandonados: ${r.abandonadosSinCheckout}. Errores: ${r.errores.length}.`)
  else if (r.candidatas.length) console.log('Para cancelarlas: --aplicar')
  for (const e of r.errores) console.error(`${e.id}: ${e.error}`)
} finally {
  await db.end()
}
