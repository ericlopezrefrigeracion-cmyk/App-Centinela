// Gráfico de líneas en SVG propio (pestaña Servidor): una escala por gráfico, colores de las series por variables del
// tema (--serie-1..3), marcas redondas y, si hace falta, una línea de referencia (los núcleos, el 85 %). Cada punto
// lleva su valor en un <title> (se ve al pasar el mouse) y el gráfico entero tiene una descripción para lectores.
import { useEffect, useRef, useState } from 'react'
import { indicesEtiquetas, marcasEje } from '../lib/grafico'

export interface Serie<T> { clave: keyof T & string; nombre: string }

const ALTO = 200
const IZQ = 52
const DER = 8
const ARRIBA = 10
const ABAJO = 24

export function GraficoLineas<T extends { etiqueta: string }>({ datos, series, formato, referencia, titulo }: {
  datos: T[]; series: Serie<T>[]; formato: (v: number) => string; referencia?: { valor: number; nombre: string }; titulo: string
}) {
  const caja = useRef<HTMLDivElement>(null)
  const [ancho, setAncho] = useState(600)
  useEffect(() => {
    const el = caja.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const o = new ResizeObserver(e => { const w = e[0]?.contentRect.width; if (w && w > 0) setAncho(Math.round(w)) })
    o.observe(el)
    return () => o.disconnect()
  }, [])

  const valor = (d: T, c: keyof T & string): number | null => { const v = d[c]; return typeof v === 'number' && Number.isFinite(v) ? v : null }
  const maximo = Math.max(referencia?.valor ?? 0, ...datos.flatMap(d => series.map(s => valor(d, s.clave) ?? 0)))
  const eje = marcasEje(maximo)
  const anchoUtil = Math.max(1, ancho - IZQ - DER)
  const altoUtil = ALTO - ARRIBA - ABAJO
  const x = (i: number) => IZQ + (datos.length <= 1 ? anchoUtil / 2 : (i / (datos.length - 1)) * anchoUtil)
  const y = (v: number) => ARRIBA + altoUtil - (v / eje.tope) * altoUtil
  const etiquetas = indicesEtiquetas(datos.length, Math.max(2, Math.floor(anchoUtil / 70)))
  const ultimo = datos.at(-1)
  const resumen = `${titulo}. ${series.map(s => `${s.nombre}: ${ultimo && valor(ultimo, s.clave) !== null ? formato(valor(ultimo, s.clave)!) : 'sin dato'}`).join(', ')} (último punto).`

  return (
    <div ref={caja} className="grafico">
      <svg width={ancho} height={ALTO} role="img" aria-label={resumen}>
        {eje.marcas.map(m => (
          <g key={m}>
            <line x1={IZQ} x2={ancho - DER} y1={y(m)} y2={y(m)} className="grafico-grilla" />
            <text x={IZQ - 6} y={y(m) + 4} textAnchor="end" className="grafico-texto">{formato(m)}</text>
          </g>
        ))}
        {etiquetas.map(i => (
          <text key={i} x={x(i)} y={ALTO - 6} textAnchor={i === 0 ? 'start' : i === datos.length - 1 ? 'end' : 'middle'} className="grafico-texto">{datos[i]!.etiqueta}</text>
        ))}
        {referencia && (
          <g>
            <line x1={IZQ} x2={ancho - DER} y1={y(referencia.valor)} y2={y(referencia.valor)} className="grafico-referencia" />
            <text x={ancho - DER} y={y(referencia.valor) - 4} textAnchor="end" className="grafico-texto">{referencia.nombre}</text>
          </g>
        )}
        {series.map((s, n) => {
          const puntos = datos.map((d, i) => [i, valor(d, s.clave)] as const).filter((p): p is readonly [number, number] => p[1] !== null)
          return (
            <g key={s.clave} className={`serie-${(n % 3) + 1}`}>
              <polyline fill="none" strokeWidth={2} points={puntos.map(([i, v]) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} />
              {puntos.map(([i, v]) => (
                <circle key={i} cx={x(i)} cy={y(v)} r={puntos.length === 1 ? 3 : 4} className={puntos.length === 1 ? undefined : 'grafico-punto'}>
                  <title>{`${datos[i]!.etiqueta} · ${s.nombre}: ${formato(v)}`}</title>
                </circle>
              ))}
            </g>
          )
        })}
      </svg>
      {series.length > 1 && (
        <ul className="grafico-leyenda">
          {series.map((s, n) => <li key={s.clave}><span className={`grafico-muestra serie-${(n % 3) + 1}`} aria-hidden="true" />{s.nombre}</li>)}
        </ul>
      )}
    </div>
  )
}
