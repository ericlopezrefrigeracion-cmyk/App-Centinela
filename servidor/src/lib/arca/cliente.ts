// Copia de Ticketya (packages/arca/src/cliente.ts), sin cambios.
// ArcaClient: adaptador propio sobre facturajs (WSAA + WSFEv1) y el padrón (constancia de
// inscripción, con soap). El resto del sistema solo conoce esta interfaz: facturajs se puede
// reemplazar o forkear sin tocar nada más.
//
// Tokens WSAA: facturajs los cachea en un archivo. ARCA no entrega un token nuevo para el mismo
// certificado y servicio mientras el anterior siga vigente; si el archivo se perdiera (reinicio
// del contenedor), el técnico se quedaría horas sin facturar. Por eso el caché vive en la base
// (cifrado, vía AlmacenTokens) y el archivo es solo temporal durante cada operación.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AfipServices, AfipSoap } from 'facturajs'
import soap from 'soap'
import { pedidoCae, fechaDeArca, mensajeRechazo, type DatosCae, type TipoCae } from './fiscal'

export interface CredencialesArca {
  cuit: string
  certificadoPem: string
  clavePrivadaPem: string
  homologacion: boolean
}

/** Donde se guarda el caché de tokens (un JSON opaco) de cada certificado. */
export interface AlmacenTokens {
  leer(): Promise<string | null>
  guardar(json: string): Promise<void>
}

export type ResultadoCae =
  | { resultado: 'autorizada'; cae: string; caeVto: string; observaciones: string[] }
  | { resultado: 'rechazada'; motivo: string }

export interface ComprobanteConsultado { numero: number; cae: string; caeVto: string; total: number; fecha: string }

export interface DatosPadron {
  razonSocial: string | null
  domicilio: string | null
  condicionIva: 'RESPONSABLE_INSCRIPTO' | 'MONOTRIBUTO' | 'EXENTO' | null
  /** Letra de la categoría del monotributo (A a K), si es monotributista. */
  categoriaMonotributo: string | null
  /** Actividad principal declarada (descripción de ARCA). */
  actividad: string | null
  /**
   * Mes de inicio de actividades ("AAAA-MM"): el período más antiguo de alta en sus impuestos o
   * actividades. ARCA informa períodos (año y mes), no el día.
   */
  inicioActividadesMes?: string | null
}

/** Lo que el resto del sistema puede pedirle a ARCA. Los tests usan un falso con esta forma. */
export interface ClienteArca {
  ultimoAutorizado(puntoVenta: number, tipo: TipoCae): Promise<number>
  consultar(puntoVenta: number, tipo: TipoCae, numero: number): Promise<ComprobanteConsultado | null>
  solicitarCae(d: DatosCae): Promise<ResultadoCae>
  padron(cuit: string): Promise<DatosPadron | null>
  /** La respuesta completa del padrón (para diagnosticar desde el superadmin). */
  padronCrudo?(cuit: string): Promise<unknown>
  /** Puntos de venta para Web Services del contribuyente (los de "Factura en línea" no figuran). */
  puntosDeVenta?(): Promise<PuntoVentaWs[]>
}

export interface PuntoVentaWs { numero: number; bloqueado: boolean; dadoDeBaja: boolean }

const SERVICIO_PADRON = 'ws_sr_constancia_inscripcion'
const WSDL_PADRON = {
  prod: 'https://aws.afip.gov.ar/sr-padron/webservices/personaServiceA5?WSDL',
  homo: 'https://awshomo.afip.gov.ar/sr-padron/webservices/personaServiceA5?WSDL',
}

/** Error de comunicación (ARCA caída, timeout): se reintenta. Un rechazo NO es esto. */
export class ErrorComunicacionArca extends Error {}

export function crearClienteArca(cred: CredencialesArca, almacen: AlmacenTokens): ClienteArca {
  const cuit = Number(cred.cuit.replace(/\D/g, ''))

  /** Corre `fn` con un archivo de tokens temporal sincronizado con el almacén. */
  async function conTokens<T>(fn: (cacheTokensPath: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(path.join(tmpdir(), 'arca-'))
    const archivo = path.join(dir, 'tokens.json')
    const previo = await almacen.leer()
    if (previo) await writeFile(archivo, previo, { mode: 0o600 })
    try {
      return await fn(archivo)
    } finally {
      const nuevo = await readFile(archivo, 'utf8').catch(() => null)
      if (nuevo && nuevo !== previo) await almacen.guardar(nuevo)
      await rm(dir, { recursive: true, force: true })
    }
  }

  const config = (cacheTokensPath: string) => ({
    homo: cred.homologacion, cacheTokensPath, tokensExpireInHours: 12,
    certContents: cred.certificadoPem, privateKeyContents: cred.clavePrivadaPem,
  })

  async function conServicios<T>(fn: (s: AfipServices) => Promise<T>): Promise<T> {
    return conTokens(async ruta => {
      try {
        return await fn(new AfipServices(config(ruta)))
      } catch (e) {
        // Los rechazos de negocio de WSFE llegan como AfipResponseError; todo lo demás es red.
        if (e instanceof Error && e.name === 'AfipResponseError') throw e
        throw new ErrorComunicacionArca(e instanceof Error ? e.message : String(e))
      }
    })
  }

  /** Respuesta completa del padrón (constancia de inscripción) para una CUIT; null si no existe. */
  async function personaDelPadron(cuitConsultado: string): Promise<unknown> {
    return conTokens(async ruta => {
      try {
        // getTokens es privado en los tipos de facturajs pero es la única forma de pedir el token de otro servicio.
        const wsaa = new AfipSoap(config(ruta)) as unknown as { getTokens(s: string): Promise<{ tokens: { token: string; sign: string } }> }
        const credencial = await wsaa.getTokens(SERVICIO_PADRON)
        const cliente = await soap.createClientAsync(cred.homologacion ? WSDL_PADRON.homo : WSDL_PADRON.prod)
        const [res] = await cliente.getPersona_v2Async({
          token: credencial.tokens.token, sign: credencial.tokens.sign, cuitRepresentada: cuit, idPersona: Number(cuitConsultado.replace(/\D/g, '')),
        })
        return (res?.personaReturn ?? null) as unknown
      } catch (e) {
        if (e instanceof Error && /no existe persona/i.test(e.message)) return null
        throw new ErrorComunicacionArca(e instanceof Error ? e.message : String(e))
      }
    })
  }

  return {
    async ultimoAutorizado(puntoVenta, tipo) {
      const r = await conServicios(s => s.getLastBillNumber({ Auth: { Cuit: cuit }, params: { PtoVta: puntoVenta, CbteTipo: tipo } }))
      return Number(r.CbteNro)
    },

    async consultar(puntoVenta, tipo, numero) {
      try {
        const r = await conServicios(s => s.execRemote<{ ResultGet?: Record<string, unknown> }>('wsfev1', 'FECompConsultar', {
          Auth: { Cuit: cuit }, params: { FeCompConsReq: { CbteTipo: tipo, CbteNro: numero, PtoVta: puntoVenta } },
        }))
        const g = r.ResultGet
        if (!g?.CodAutorizacion) return null
        return {
          numero, cae: String(g.CodAutorizacion), caeVto: fechaDeArca(String(g.FchVto)), total: Number(g.ImpTotal),
          fecha: fechaDeArca(String(g.CbteFch)),
        }
      } catch (e) {
        // 602: "No existen datos en nuestros registros para los parámetros ingresados".
        if (e instanceof Error && e.name === 'AfipResponseError' && String((e as Error & { code?: unknown }).code) === '602') return null
        throw e
      }
    },

    async solicitarCae(d) {
      let r: Awaited<ReturnType<AfipServices['createBill']>>
      try {
        r = await conServicios(s => s.createBill({ Auth: { Cuit: cuit }, params: pedidoCae(d) as never }))
      } catch (e) {
        if (e instanceof Error && e.name === 'AfipResponseError') {
          return { resultado: 'rechazada', motivo: mensajeRechazo([{ codigo: (e as Error & { code?: number }).code, mensaje: e.message }]) }
        }
        throw e
      }
      const det = r.FeDetResp.FECAEDetResponse[0]
      const obs = listar((det as { Observaciones?: { Obs?: { Code?: number; Msg?: string } | { Code?: number; Msg?: string }[] } } | undefined)?.Observaciones?.Obs)
        .map(o => ({ codigo: o.Code, mensaje: String(o.Msg) }))
      if (det?.Resultado === 'A' && det.CAE) {
        return { resultado: 'autorizada', cae: String(det.CAE), caeVto: fechaDeArca(String(det.CAEFchVto)), observaciones: obs.map(o => o.mensaje) }
      }
      return { resultado: 'rechazada', motivo: mensajeRechazo(obs.length ? obs : [{ mensaje: 'Sin detalle' }]) }
    },

    async padron(cuitConsultado) {
      const persona = await personaDelPadron(cuitConsultado)
      return persona === null ? null : interpretarPadron(persona as Nodo)
    },

    padronCrudo: personaDelPadron,

    async puntosDeVenta() {
      try {
        const r = await conServicios(s => s.execRemote<{ ResultGet?: { PtoVenta?: Record<string, unknown> | Record<string, unknown>[] } }>('wsfev1', 'FEParamGetPtosVenta', { Auth: { Cuit: cuit } }))
        return listar(r.ResultGet?.PtoVenta).map(p => ({
          numero: Number(p.Nro), bloqueado: String(p.Bloqueado ?? 'N').toUpperCase() === 'S',
          dadoDeBaja: !!p.FchBaja && String(p.FchBaja).toUpperCase() !== 'NULL',
        }))
      } catch (e) {
        // 602: sin puntos de venta para Web Services.
        if (e instanceof Error && e.name === 'AfipResponseError' && String((e as Error & { code?: unknown }).code) === '602') return []
        throw e
      }
    },
  }
}

function listar<T>(v: T | T[] | undefined | null): T[] {
  return v == null ? [] : Array.isArray(v) ? v : [v]
}

type Nodo = Record<string, unknown> | undefined

/**
 * Datos útiles de la constancia de inscripción (A5): razón social o nombre, domicilio fiscal y
 * condición de IVA (monotributo; impuesto 30 = responsable inscripto; 32 = exento). Sin ninguno
 * de esos, la condición queda vacía: el técnico la elige (no se adivina). Del monotributo, también
 * la categoría ("B LOCACIONES DE SERVICIOS" → "B") y la actividad; si no, la actividad principal
 * del régimen general (orden 1).
 */
export function interpretarPadron(persona: Nodo): DatosPadron | null {
  if (!persona) return null
  const g = persona.datosGenerales as Nodo
  if (!g) return null
  const razon = (g.razonSocial as string | undefined)?.trim()
    || [g.apellido, g.nombre].filter(Boolean).join(', ').trim() || null
  const dom = g.domicilioFiscal as Nodo
  const domicilio = dom ? [dom.direccion, dom.localidad, dom.descripcionProvincia].filter(Boolean).join(', ') || null : null
  const impuestos = listar((persona.datosRegimenGeneral as Nodo)?.impuesto as Nodo | Nodo[])
    .map(i => Number(i?.idImpuesto))
  const monotributo = !!persona.datosMonotributo
  const condicionIva = monotributo ? 'MONOTRIBUTO' : impuestos.includes(30) ? 'RESPONSABLE_INSCRIPTO' : impuestos.includes(32) ? 'EXENTO' : null
  const mono = persona.datosMonotributo as Nodo
  const descripcionCategoria = String((mono?.categoriaMonotributo as Nodo)?.descripcionCategoria ?? '').trim()
  const categoriaMonotributo = /^([A-K])(?![A-Za-z])/i.exec(descripcionCategoria)?.[1]?.toUpperCase() ?? null
  const actividades = listar((persona.datosRegimenGeneral as Nodo)?.actividad as Nodo | Nodo[])
    .sort((a, b) => Number(a?.orden ?? 99) - Number(b?.orden ?? 99))
  const actividadNodo = (mono?.actividadMonotributista as Nodo) ?? actividades[0]
  const actividad = (actividadNodo?.descripcionActividad as string | undefined)?.trim() || null
  return { razonSocial: razon, domicilio, condicionIva, categoriaMonotributo, actividad, inicioActividadesMes: mesMasAntiguo(persona) }
}

/** El período (AAAAMM) más antiguo de los impuestos, la categoría y las actividades, como "AAAA-MM". */
function mesMasAntiguo(persona: Nodo): string | null {
  const mono = persona?.datosMonotributo as Nodo
  const general = persona?.datosRegimenGeneral as Nodo
  const nodos = [
    ...listar(mono?.impuesto as Nodo | Nodo[]), mono?.categoriaMonotributo as Nodo, ...listar(mono?.actividadMonotributista as Nodo | Nodo[]),
    ...listar(general?.impuesto as Nodo | Nodo[]), ...listar(general?.actividad as Nodo | Nodo[]),
  ]
  const periodos = nodos.map(n => String(n?.periodo ?? '')).filter(p => /^(19|20)\d{2}(0[1-9]|1[0-2])$/.test(p)).sort()
  return periodos[0] ? `${periodos[0].slice(0, 4)}-${periodos[0].slice(4)}` : null
}
