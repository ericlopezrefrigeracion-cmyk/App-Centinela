// Parámetros → Precio y cobro y Legales (decisiones de Eric del 08/12/2026). El precio por equipo, los meses que se
// cobran por adelantado, el descuento por cantidad (sin descuento de entrada), los días de gracia y de aviso, el año
// sin cargo de los clientes que Telemet ya tenía y la versión de los términos (subirla hace que todos vuelvan a
// aceptar, D9). Un precio nuevo rige para los pedidos nuevos. Cada cambio queda en la actividad.
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { useState } from 'react'
import { Icono } from '../componentes/iconos'
import { fechaCalendario, pesos } from '../lib/fecha'
import { numeroDeTexto } from './Configuracion'
import type { ConfigComercial as Comercial, ConfigLegales } from '../../../servidor/src/comercial/precio'

export function ConfigComercial({ inicial, legales, guardar }: { inicial: Comercial; legales: ConfigLegales; guardar: (parte: { comercial?: Comercial; legales?: ConfigLegales }) => Promise<void> }) {
  const [c, setC] = useState(inicial)
  const [version, setVersion] = useState(legales.version)
  const num = (campo: keyof Comercial) => ({
    value: String(c[campo]), inputMode: 'numeric' as const,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setC({ ...c, [campo]: numeroDeTexto(e.target.value) }),
  })
  const anual = c.precioMensual * c.meses
  return (
    <>
      <section className="tarjeta">
        <h2>Precio y cobro</h2>
        <GuiaAyuda titulo="Precio y cobro" acciones={[
          { boton: 'Agregar un descuento / quitar', hace: 'Suma o saca un descuento por cantidad de equipos comprados juntos (desde cuántos y qué porcentaje). Se calcula al comprar y queda fijado en la suscripción de cada equipo, también en sus renovaciones.' },
          { boton: 'Guardar', hace: 'El precio nuevo rige para los pedidos nuevos; las suscripciones ya hechas siguen con el suyo. Queda en la Bitácora.' },
        ]}><p>Cuánto se cobra por equipo y cada cuánto, y los descuentos por cantidad. Cada equipo es su propia suscripción de Mercado Pago (desde el 15/12/2026) y los equipos de un pedido que no se pagan en los días de "Cancelar pagos sin terminar" quedan abandonados solos.</p></GuiaAyuda>
        <p className="sub">Hoy: {pesos(c.precioMensual)} por mes por equipo, {c.meses === 12 ? 'cobrado por año adelantado' : `cobrado cada ${c.meses} meses`}: {pesos(anual)} por equipo. Un precio nuevo rige para los pedidos nuevos; las suscripciones ya hechas siguen con el suyo.</p>
        <div className="grilla-campos">
          <div><label htmlFor="p-precio">Precio por mes por equipo ($, IVA incluido)</label><input id="p-precio" {...num('precioMensual')} /></div>
          <div><label htmlFor="p-meses">Meses que se cobran juntos (12: anual)</label><input id="p-meses" {...num('meses')} /></div>
          <div><label htmlFor="p-max">Equipos como máximo por pedido</label><input id="p-max" {...num('maxPorPedido')} /></div>
          <div><label htmlFor="p-gracia">Días entre el cobro rechazado y el corte</label><input id="p-gracia" {...num('diasGracia')} /></div>
          <div><label htmlFor="p-record">Recordatorio, días antes del corte</label><input id="p-record" {...num('diasRecordatorioCorte')} /></div>
          <div><label htmlFor="p-renov">Aviso de renovación, días antes</label><input id="p-renov" {...num('diasAvisoRenovacion')} /></div>
          <div><label htmlFor="p-pend">Cancelar pagos sin terminar después de (días)</label><input id="p-pend" {...num('diasCancelarPendienteMP')} /></div>
          <div><label htmlFor="p-arrep">Plazo de arrepentimiento (días corridos)</label><input id="p-arrep" {...num('diasArrepentimiento')} /></div>
          <div><label htmlFor="p-fact">Horas que la factura espera el DNI o CUIT</label><input id="p-fact" {...num('horasEsperaDatosFactura')} /></div>
        </div>
        <h3>Descuento por cantidad</h3>
        {c.descuentos.length === 0 && <p className="sub chico">Sin descuento.</p>}
        {c.descuentos.map((d, i) => (
          <div key={i} className="fila" style={{ alignItems: 'flex-end' }}>
            <div style={{ flex: 1, minWidth: 140 }}><label htmlFor={`d-desde-${i}`}>Desde (equipos)</label><input id={`d-desde-${i}`} inputMode="numeric" value={String(d.desde)} onChange={e => setC({ ...c, descuentos: c.descuentos.map((x, j) => (j === i ? { ...x, desde: numeroDeTexto(e.target.value) } : x)) })} /></div>
            <div style={{ flex: 1, minWidth: 140 }}><label htmlFor={`d-pct-${i}`}>Descuento (%)</label><input id={`d-pct-${i}`} inputMode="decimal" value={String(d.porcentaje)} onChange={e => setC({ ...c, descuentos: c.descuentos.map((x, j) => (j === i ? { ...x, porcentaje: numeroDeTexto(e.target.value) } : x)) })} /></div>
            <button type="button" className="boton boton-icono boton-peligro" aria-label="Quitar el descuento" onClick={() => setC({ ...c, descuentos: c.descuentos.filter((_, j) => j !== i) })}><Icono nombre="basura" /></button>
          </div>
        ))}
        <button type="button" className="boton" style={{ marginTop: 8 }} onClick={() => setC({ ...c, descuentos: [...c.descuentos, { desde: 5, porcentaje: 0 }] })}><Icono nombre="mas" /> Agregar un descuento</button>
        <h3>Año sin cargo de los clientes que Telemet ya tenía</h3>
        <p className="sub chico">Del {fechaCalendario(c.gratisExistentes.desde)} al {fechaCalendario(c.gratisExistentes.hasta)}. Rige para los que se identifiquen como clientes de antes (ficha de cada cliente). Antes del fin se les avisa por email y WhatsApp con los equipos que se cortarían y pueden suscribirlos sin envío; nunca se corta con menos de los días mínimos de aviso (se estira solo). Si cambiás la fecha de fin, se mueve la de los clientes que tenían esta.</p>
        <div className="grilla-campos">
          <div><label htmlFor="g-avisos">Avisos antes del fin (días, separados por coma)</label><input id="g-avisos" value={c.avisosFinSinCargo.join(', ')} onChange={e => setC({ ...c, avisosFinSinCargo: e.target.value.split(/[\s,;]+/).filter(Boolean).map(Number) })} /></div>
          <div><label htmlFor="g-min">Días mínimos de aviso antes de cortar</label><input id="g-min" {...num('diasMinimosAviso')} /></div>
          <div><label htmlFor="g-desde">Desde (AAAA-MM-DD)</label><input id="g-desde" value={c.gratisExistentes.desde} onChange={e => setC({ ...c, gratisExistentes: { ...c.gratisExistentes, desde: e.target.value.trim() } })} /></div>
          <div><label htmlFor="g-hasta">Hasta (AAAA-MM-DD)</label><input id="g-hasta" value={c.gratisExistentes.hasta} onChange={e => setC({ ...c, gratisExistentes: { ...c.gratisExistentes, hasta: e.target.value.trim() } })} /></div>
        </div>
        <button type="button" className="boton boton-principal" style={{ marginTop: 10 }} onClick={() => void guardar({ comercial: c })}>Guardar</button>
      </section>
      <section className="tarjeta">
        <h2>Términos y privacidad</h2>
        <GuiaAyuda titulo="Términos y privacidad" acciones={[
          { boton: 'Guardar', hace: 'Cambia la versión vigente: todos los clientes vuelven a aceptar con la ventana de la app y de /suscripcion (D9).' },
        ]}><p>Los textos están en /legales; acá solo se sube la versión cuando cambian.</p></GuiaAyuda>
        <p className="sub">Versión vigente: {fechaCalendario(legales.version)}. Los textos están en <a href="/legales/terminos" target="_blank" rel="noopener">/legales/terminos</a> y <a href="/legales/privacidad" target="_blank" rel="noopener">/legales/privacidad</a>. Si cambian, subí la versión (la fecha de hoy): todos los clientes vuelven a aceptar en la app (D9).</p>
        <label htmlFor="l-version">Versión (AAAA-MM-DD)</label>
        <input id="l-version" value={version} onChange={e => setVersion(e.target.value.trim())} />
        <button type="button" className="boton boton-principal" style={{ marginTop: 10 }} onClick={() => void guardar({ legales: { version } })}>Guardar</button>
      </section>
    </>
  )
}
