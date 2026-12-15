// Métricas del superadmin comercial (como las de Al toque y Ticketya) y el estado de cada cliente en una palabra.
import type { Contexto } from '../contexto'
import { una } from '../lib/db'
import { hoyBsAs, inicioDelDiaBsAs } from '../lib/fecha'

export type EstadoCliente = 'eliminado' | 'suspendido' | 'cortado' | 'pago_rechazado' | 'al_dia' | 'pago_en_curso' | 'sin_cargo' | 'baja' | 'sin_pedidos'

/**
 * El estado del cliente para la lista, de lo más urgente a lo más tranquilo: eliminado, suspendido por el superadmin,
 * con algún equipo cortado por falta de pago, con un cobro rechazado (en gracia), al día (alguna suscripción activa),
 * con un checkout sin terminar, con el año sin cargo vigente, dado de baja (solo suscripciones canceladas) o sin pedidos.
 * estadosSuscripciones: el estado de la suscripción de cada equipo (una por equipo desde el 15/12/2026).
 */
export function estadoCliente(d: { eliminado: boolean; suspendido: boolean; acceso: 'activo' | 'cortado'; gratisHasta: string | null; hoy: string; estadosSuscripciones: string[] }): EstadoCliente {
  const e = d.estadosSuscripciones
  if (d.eliminado) return 'eliminado'
  if (d.suspendido) return 'suspendido'
  if (d.acceso === 'cortado' || e.includes('cortada')) return 'cortado'
  if (e.includes('pago_rechazado')) return 'pago_rechazado'
  if (e.includes('activa') || e.includes('suspendida')) return 'al_dia'
  if (e.includes('pendiente_pago')) return 'pago_en_curso'
  if (d.gratisHasta && d.hoy < d.gratisHasta) return 'sin_cargo'
  if (e.includes('cancelada')) return 'baja'
  return 'sin_pedidos'
}

/** Los números de arriba de Clientes (sin cuentas de prueba ni eliminadas). */
export async function metricasComerciales(ctx: Contexto) {
  const hoy = hoyBsAs()
  const inicioMes = inicioDelDiaBsAs(`${hoy.slice(0, 8)}01`)
  const inicioAnio = inicioDelDiaBsAs(`${hoy.slice(0, 5)}01-01`)
  const f = await una<Record<string, string | null>>(ctx.db, `
    WITH c AS (SELECT * FROM clientes WHERE eliminado_en IS NULL AND NOT prueba),
         s AS (SELECT suscripciones.* FROM suscripciones JOIN c ON c.id = suscripciones.cliente_id),
         co AS (SELECT cobros.* FROM cobros JOIN c ON c.id = cobros.cliente_id)
    SELECT
      (SELECT count(*) FROM c) AS clientes,
      (SELECT count(*) FROM c WHERE origen = 'existente') AS existentes,
      (SELECT count(*) FROM c WHERE origen = 'existente' AND gratis_hasta > $3) AS sin_cargo,
      (SELECT count(DISTINCT cliente_id) FROM s WHERE estado IN ('activa', 'pago_rechazado')) AS pagando,
      (SELECT count(*) FROM s WHERE estado IN ('activa', 'pago_rechazado', 'cortada', 'suspendida')) AS equipos_pagos,
      (SELECT count(*) FROM licencias l JOIN c ON c.id = l.cliente_id WHERE l.estado = 'activa') AS licencias_activas,
      (SELECT count(*) FROM licencias l JOIN c ON c.id = l.cliente_id WHERE l.estado = 'despachada') AS por_activar,
      (SELECT count(*) FROM licencias l JOIN s ON s.id = l.suscripcion_id WHERE l.estado = 'por_despachar' AND s.estado NOT IN ('cancelada', 'abandonada')) AS por_despachar,
      (SELECT COALESCE(sum(monto), 0) FROM s WHERE estado IN ('activa', 'pago_rechazado')) AS ingreso_anual,
      (SELECT COALESCE(sum(monto), 0) FROM co WHERE devuelto_en IS NULL AND creado_en >= $1) AS cobrado_mes,
      (SELECT COALESCE(sum(monto), 0) FROM co WHERE devuelto_en IS NULL AND creado_en >= $2) AS cobrado_anio,
      (SELECT COALESCE(sum(monto), 0) FROM co WHERE devuelto_en IS NOT NULL) AS devuelto,
      (SELECT count(*) FROM s WHERE estado = 'pago_rechazado') AS rechazados,
      (SELECT count(*) FROM s WHERE estado = 'cortada') AS cortados,
      (SELECT count(*) FROM s WHERE estado = 'pendiente_pago') AS checkouts_abiertos,
      (SELECT count(*) FROM s WHERE mp_pendiente IS NOT NULL) AS mp_pendientes,
      (SELECT count(*) FROM facturas WHERE estado IN ('pendiente', 'rechazada')) AS facturas_con_problema,
      (SELECT count(*) FROM solicitudes_baja WHERE estado = 'error') AS bajas_con_error,
      (SELECT count(*) FROM solicitudes_baja WHERE estado = 'procesada' AND procesada_en >= $1) AS bajas_mes,
      (SELECT count(*) FROM cambios_telemet t JOIN c ON c.id = t.cliente_id WHERE aplicado_en IS NULL) AS telemet_pendientes`,
  [inicioMes, inicioAnio, hoy])
  const n = (k: string) => Number(f?.[k] ?? 0)
  return {
    clientes: n('clientes'), existentes: n('existentes'), sinCargo: n('sin_cargo'), pagando: n('pagando'),
    equiposPagos: n('equipos_pagos'), licenciasActivas: n('licencias_activas'), porActivar: n('por_activar'), porDespachar: n('por_despachar'),
    ingresoAnual: n('ingreso_anual'), cobradoMes: n('cobrado_mes'), cobradoAnio: n('cobrado_anio'), devuelto: n('devuelto'),
    rechazados: n('rechazados'), cortados: n('cortados'), checkoutsAbiertos: n('checkouts_abiertos'), mpPendientes: n('mp_pendientes'),
    facturasConProblema: n('facturas_con_problema'), bajasConError: n('bajas_con_error'), bajasMes: n('bajas_mes'), telemetPendientes: n('telemet_pendientes'),
  }
}
