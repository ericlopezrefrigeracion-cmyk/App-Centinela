// Pestaña Servidor del superadmin (ESTANDARES.md D3): la foto de ahora (API, base, CPU, memoria, disco, backups, SSL,
// actualizaciones, colas y tareas), la evolución del rango elegido (muestras por minuto, 180 días) y los endpoints más
// lentos. Solo lectura: no cambia nada, así que no deja nada en la bitácora.
import { Router } from 'express'
import { z } from 'zod'
import type { Contexto } from '../contexto'
import { autenticar } from '../auth/autenticar'
import { estadoServidor, RANGOS_SERVIDOR, rutasLentas, serieServidor, type FuenteMonitor, type RangoServidor } from '../lib/monitor'

export function fuenteMonitor(ctx: Contexto): FuenteMonitor {
  return { db: ctx.db, estadoHost: ctx.config.ESTADO_HOST, peticiones: ctx.peticiones, tareas: ctx.tareas, arranque: ctx.arranque }
}

export function rutasAdminServidor(ctx: Contexto): Router {
  const r = Router()
  r.get('/servidor', autenticar(ctx), async (req, res) => {
    const rango = z.enum(Object.keys(RANGOS_SERVIDOR) as [RangoServidor, ...RangoServidor[]]).catch('24h').parse(req.query.rango)
    const f = fuenteMonitor(ctx)
    const [ahora, serie, lentas] = await Promise.all([estadoServidor(f), serieServidor(ctx.db, rango), rutasLentas(ctx.db, rango)])
    res.json({ ahora, serie, lentas })
  })
  return r
}
