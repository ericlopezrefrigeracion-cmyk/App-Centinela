// Servidor (ESTANDARES.md D3, calcada de la de Ticketya): el semáforo de cada parte de ahora, unos números sueltos, las
// colas y las tareas, y los gráficos del rango elegido (una muestra por minuto, 180 días) con los endpoints más lentos.
// Se actualiza cada minuto. Solo lectura.
import { useCallback, useState } from 'react'
import { GraficoLineas } from '../componentes/GraficoLineas'
import { GuiaAyuda } from '../componentes/GuiaAyuda'
import { IndicadorActualizacion, useActualizacion } from '../componentes/IndicadorActualizacion'
import { Icono } from '../componentes/iconos'
import { api } from '../lib/api'
import { duracion, etiquetaEje, fechaHora, numero } from '../lib/fecha'
import { RANGOS, semaforos, TEXTO_TAREA, type DatosServidor, type RangoServidor } from '../lib/servidor'

const ICONO = { ok: 'ok', atencion: 'alerta', problema: 'error' } as const
const NIVEL = { ok: 'bien', atencion: 'atención', problema: 'problema' } as const
const ESCALA: Record<RangoServidor, 'corto' | 'semana' | 'largo'> = { '1h': 'corto', '24h': 'corto', '7d': 'semana', '30d': 'largo', '6m': 'largo' }
/** Cuánto atrás miran los endpoints lentos: se guardan 7 días (en los rangos más largos, esos). */
const ATRAS_LENTAS: Record<RangoServidor, string> = { '1h': 'en la última hora', '24h': 'en 24 horas', '7d': 'en 7 días', '30d': 'en 7 días', '6m': 'en 7 días' }

export function Servidor() {
  const [rango, setRango] = useState<RangoServidor>('24h')
  const [d, setD] = useState<DatosServidor | null>(null)
  const cargar = useCallback(async () => { setD(await api<DatosServidor>(`/admin/servidor?rango=${rango}`)) }, [rango])
  const act = useActualizacion(cargar)

  const pct = (v: number) => `${numero(v, 0)} %`
  const entero = (v: number) => numero(v, 0)
  const e = d?.ahora
  // Errores sobre pedidos: en la escala de los pedidos quedaban pegados al cero.
  const serie = (d?.serie ?? []).map(p => ({ ...p, erroresPct: p.peticiones ? (p.errores / p.peticiones) * 100 : null, etiqueta: etiquetaEje(p.t, ESCALA[rango]) }))

  return (
    <>
      <div className="encabezado">
        <div><h1>Servidor</h1><p className="sub">Cómo está el VPS de Centinela (137.184.10.166) y cómo evolucionó.</p></div>
        <IndicadorActualizacion {...act} />
      </div>
      <GuiaAyuda titulo="Qué se ve en Servidor" acciones={[
        { boton: 'Actualizar', hace: 'Vuelve a pedir todo ahora (igual se actualiza solo cada minuto y al volver a la pestaña). En el celular, tirá la pantalla hacia abajo.' },
        { boton: 'Última hora … Últimos 6 meses', hace: 'Cambia el período de los gráficos. Cada punto junta las muestras de 1 minuto, 5 minutos, 1 hora, 6 horas o 1 día según el período.' },
      ]}>
        <p>Arriba, un semáforo por parte del servidor: verde está bien, ámbar pide atención y rojo es un problema. El mismo monitor que
          te manda los emails de aviso (cada 5 minutos) deja acá el certificado, las actualizaciones, la swap y los backups.</p>
        <p>Abajo, las colas (lo que espera salir: avisos a Web-redes y Analytics, facturas a ARCA, bajas), las tareas que corren
          solas con su última vuelta y los gráficos (una muestra por minuto, se guardan 6 meses). Pasá el mouse por una línea
          para ver el valor de cada punto. Esta pantalla no cambia nada.</p>
      </GuiaAyuda>
      {!e ? <p className="sub">{act.fallo ? 'No se pudo cargar el servidor.' : 'Cargando…'}</p> : (
        <>
          <ul className="semaforos">
            {semaforos(e).map(s => (
              <li key={s.parte} className={`semaforo semaforo-${s.nivel}`}>
                <p className="semaforo-titulo"><span className={`nivel-${s.nivel}`}><Icono nombre={ICONO[s.nivel]} /></span>{s.parte}<span className="sr-solo"> ({NIVEL[s.nivel]})</span></p>
                <p className="sub chico">{s.detalle}</p>
              </li>
            ))}
          </ul>

          <div className="metricas">
            <div className="metrica"><span className="sub chico">API encendida</span><span className="metrica-valor">{duracion(e.api.uptimeSeg)}</span><span className="sub chico">Memoria {numero(e.api.rssMb, 0)} MB · Node {e.api.node}</span></div>
            <div className="metrica"><span className="sub chico">Base de datos</span><span className="metrica-valor">{numero(e.db.tamanoMb, 0)} MB</span><span className="sub chico">{e.db.conexiones ?? '—'} conexiones · Postgres {e.db.version ?? '—'}</span></div>
            <div className="metrica"><span className="sub chico">Latencia de la API</span><span className="metrica-valor">{e.peticiones.latenciaP95Ms === null ? '—' : `${numero(e.peticiones.latenciaP95Ms, 0)} ms`}</span><span className="sub chico">El 95 % de los pedidos tarda menos (último minuto)</span></div>
          </div>

          <section className="tarjeta" aria-labelledby="t-colas">
            <h2 id="t-colas">Colas</h2>
            {!e.colas ? <p className="sub">Sin datos (la base no respondió).</p> : (
              <dl className="datos">
                <dt>Medición</dt><dd>{e.colas.medicion.pendientes} pendientes{e.colas.medicion.reintentando ? ` (${e.colas.medicion.reintentando} reintentando)` : ''} · avisos de registro a Web-redes y conversiones a Analytics{e.colas.medicion.masVieja ? ` · el más viejo, del ${fechaHora(e.colas.medicion.masVieja)}` : ''}</dd>
                <dt>Facturas a ARCA</dt><dd>{e.colas.facturas.pendientes} esperando{e.colas.facturas.atrasadas ? ` (${e.colas.facturas.atrasadas} hace más de una hora)` : ''} · {e.colas.facturas.rechazadas} rechazadas (se ven en la ficha del cliente)</dd>
                <dt>Bajas</dt><dd>{e.colas.bajas.pendientes} por procesar · {e.colas.bajas.conError} con error (se ven en Bajas)</dd>
              </dl>
            )}
          </section>

          <section className="tarjeta desplazable-x" aria-labelledby="t-tareas">
            <h2 id="t-tareas">Tareas</h2>
            <table className="tabla">
              <thead><tr><th>Tarea</th><th>Cada</th><th>Estado</th><th>Última vez bien</th><th>Último error</th></tr></thead>
              <tbody>
                {e.tareas.map(t => (
                  <tr key={t.nombre}>
                    <td>{t.nombre}{t.corriendo ? <span className="sub chico"> (corriendo)</span> : null}</td>
                    <td>{t.cadaMin >= 1440 ? `${numero(t.cadaMin / 1440, 0)} d` : t.cadaMin >= 60 ? `${numero(t.cadaMin / 60, 0)} h` : `${t.cadaMin} min`}</td>
                    <td><span className={`etiqueta ${t.nivel === 'ok' ? 'e-ok' : t.nivel === 'error' ? 'e-error' : t.nivel === 'atrasada' ? 'e-falta' : 'e-sin_uso'}`}>{TEXTO_TAREA[t.nivel]}</span></td>
                    <td>{fechaHora(t.ultimoOk)}{t.duracionMs !== null ? <span className="sub chico"> · {numero(t.duracionMs / 1000, 1)} s</span> : null}</td>
                    <td className="chico" style={{ overflowWrap: 'anywhere' }}>{t.ultimoError ? `${fechaHora(t.ultimoError)}: ${t.error ?? ''}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <div className="filtros" role="group" aria-label="Período de los gráficos">
            {RANGOS.map(([k, t]) => <button key={k} type="button" className="filtro" aria-pressed={rango === k} onClick={() => setRango(k)}>{t}</button>)}
          </div>
          {serie.length === 0 ? <p className="aviso aviso-info">No hay muestras en este período todavía: el servidor guarda una por minuto.</p> : (
            <div className="graficos">
              <Grafico titulo="CPU, memoria y disco usados (%)" ayuda="Por encima del 85 % sostenido conviene agrandar el servidor.">
                <GraficoLineas titulo="CPU, memoria y disco" datos={serie} series={[{ clave: 'cpuUsoPct', nombre: 'CPU' }, { clave: 'memUsadaPct', nombre: 'Memoria' }, { clave: 'discoUsadoPct', nombre: 'Disco' }]} formato={pct} referencia={{ valor: 85, nombre: '85 %' }} />
              </Grafico>
              <Grafico titulo="Carga del procesador" ayuda="Por encima de la línea de núcleos, saturado. Con 1 núcleo ocioso salta sola: mirala junto al uso real.">
                <GraficoLineas titulo="Carga" datos={serie} series={[{ clave: 'carga1', nombre: 'Promedio' }, { clave: 'carga1Max', nombre: 'Pico' }]} formato={v => numero(v, 2)}
                  referencia={{ valor: e.host.cpus, nombre: e.host.cpus === 1 ? '1 núcleo' : `${e.host.cpus} núcleos` }} />
              </Grafico>
              <Grafico titulo="Swap usada (MB)" ayuda="El servidor tiene 512 MB de memoria y 2 GB de swap; el monitor avisa por email desde 1.500 MB.">
                <GraficoLineas titulo="Swap" datos={serie} series={[{ clave: 'swapUsadaMb', nombre: 'Swap' }]} formato={entero} />
              </Grafico>
              <Grafico titulo="Pedidos a la API" ayuda="Cuántos pedidos atendió la API en cada punto (sin el chequeo de salud).">
                <GraficoLineas titulo="Pedidos" datos={serie} series={[{ clave: 'peticiones', nombre: 'Pedidos' }]} formato={entero} />
              </Grafico>
              <Grafico titulo="Errores de la API (%)" ayuda="Pedidos que terminaron en un error del servidor, sobre el total del punto.">
                <GraficoLineas titulo="Errores" datos={serie} series={[{ clave: 'erroresPct', nombre: 'Errores' }]} formato={v => `${numero(v, 1)} %`} />
              </Grafico>
              <Grafico titulo="Tiempo de respuesta (ms)" ayuda="API: el 95 % de los pedidos tarda menos (típico: promedio del punto; peor: el peor minuto). Base: una consulta de prueba.">
                <GraficoLineas titulo="Tiempo de respuesta" datos={serie} series={[{ clave: 'latenciaP95PromMs', nombre: 'API (típico)' }, { clave: 'latenciaP95Ms', nombre: 'API (peor minuto)' }, { clave: 'dbLatenciaMs', nombre: 'Base de datos' }]} formato={entero} />
                {d.lentas.length > 0 && (
                  <div>
                    <p className="sub chico" style={{ margin: '8px 0 0' }}>Los más lentos {ATRAS_LENTAS[rango]} (promedio · el más lento · pedidos)</p>
                    <ul className="lista-simple chico">
                      {d.lentas.map(f => (
                        <li key={f.ruta} className="fila" style={{ justifyContent: 'space-between' }}>
                          <span className="codigo-licencia">{f.ruta}</span>
                          <span><strong>{numero(f.promedioMs, 0)} ms</strong><span className="sub"> · {numero(f.maxMs, 0)} ms · {f.pedidos}</span></span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Grafico>
              <Grafico titulo="Pendientes en las colas" ayuda="Medición, facturas y bajas esperando, el máximo de cada punto.">
                <GraficoLineas titulo="Colas" datos={serie} series={[{ clave: 'colaPendientes', nombre: 'Pendientes' }]} formato={entero} />
              </Grafico>
              <Grafico titulo="Tamaño de la base (MB)">
                <GraficoLineas titulo="Tamaño de la base" datos={serie} series={[{ clave: 'dbTamanoMb', nombre: 'Base de datos' }]} formato={entero} />
              </Grafico>
              <Grafico titulo="Memoria de la API (MB)" ayuda="El contenedor tiene un tope de 160 MB.">
                <GraficoLineas titulo="Memoria de la API" datos={serie} series={[{ clave: 'apiRssMb', nombre: 'API' }]} formato={entero} referencia={{ valor: 160, nombre: 'Tope 160 MB' }} />
              </Grafico>
              <Grafico titulo="Conexiones a la base" ayuda="Todas las abiertas, el máximo de cada punto. Postgres admite 20.">
                <GraficoLineas titulo="Conexiones" datos={serie} series={[{ clave: 'dbConexiones', nombre: 'Conexiones' }]} formato={entero} referencia={{ valor: 20, nombre: 'Máximo 20' }} />
              </Grafico>
            </div>
          )}
        </>
      )}
    </>
  )
}

function Grafico({ titulo, ayuda, children }: { titulo: string; ayuda?: string; children: React.ReactNode }) {
  return (
    <section className="tarjeta grafico-tarjeta">
      <h2>{titulo}</h2>
      {ayuda && <p className="sub chico">{ayuda}</p>}
      {children}
    </section>
  )
}
