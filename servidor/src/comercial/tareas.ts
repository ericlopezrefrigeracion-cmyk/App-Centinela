// Tareas de lo comercial (index.ts): cada 10 minutos, el corte de los cobros vencidos (ya avisados), el aviso de la
// renovación anual, las facturas pendientes o que esperaban datos, los cambios pendientes con Mercado Pago, las bajas
// con error y las licencias de los equipos dados de baja cuyo año terminó. Una vez por día, el barrido de las
// suscripciones pendientes de Mercado Pago y de los equipos que nunca se empezaron a pagar (E10, 6). Cada paso es independiente: si uno falla, los demás siguen.
import type { Contexto } from '../contexto'
import { reintentarSolicitudes } from './bajas'
import { reintentarFacturas } from './facturas'
import { barrerPendientesMP } from './pendientesMP'
import { avisarFinSinCargo } from './pedidos'
import { avisarRenovaciones, cerrarLicenciasVencidas, cortarVencidos, recordarCortes } from './suscripciones'
import { reintentarSincronizacionesMP } from './suspensionMP'

export async function tareasComerciales(ctx: Contexto): Promise<void> {
  const pasos: [string, () => Promise<unknown>][] = [
    ['recordatorio del corte', () => recordarCortes(ctx)],
    ['corte por falta de pago', () => cortarVencidos(ctx)],
    ['aviso de renovación', () => avisarRenovaciones(ctx)],
    ['aviso del fin del año sin cargo', () => avisarFinSinCargo(ctx)],
    ['facturas', () => reintentarFacturas(ctx)],
    ['Mercado Pago pendiente', () => reintentarSincronizacionesMP(ctx)],
    ['bajas', () => reintentarSolicitudes(ctx)],
    ['licencias vencidas', () => cerrarLicenciasVencidas(ctx)],
  ]
  for (const [nombre, paso] of pasos) {
    try { await paso() } catch (err) { ctx.log.error({ err, tarea: nombre }, 'Falló una tarea comercial') }
  }
}

export async function barridoDiarioMP(ctx: Contexto): Promise<void> {
  const r = await barrerPendientesMP(ctx, { aplicar: true })
  if (r.canceladas || r.abandonadosSinCheckout || r.errores.length) ctx.log.info({ canceladas: r.canceladas, sinCheckout: r.abandonadosSinCheckout, errores: r.errores.length, revisadas: r.revisadas }, 'Barrido de suscripciones pendientes de Mercado Pago')
}
