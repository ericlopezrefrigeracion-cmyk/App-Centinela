// @vitest-environment jsdom
// Formulario que no se pisa mientras se escribe (Proyectos/plantillas/formulario-sin-pisar): el caso que lo originó
// (escribir, llega una actualización automática y el texto escrito sigue ahí), las tres salidas (guardar, cancelar,
// salir de la pantalla) y la copia idéntica de la plantilla. Los valores esperados se escriben a mano.
//
// La huella: src/formularioSinPisar.ts tiene que ser igual en todos los proyectos. Si se mejora, se mejora en la
// plantilla, se corre `node huellas.mjs` ahí, se pega la huella nueva acá y se copian el archivo y este test a todos
// los proyectos el mismo día. Lo propio de cada proyecto (quién consulta `hayFormularioSucio`) va afuera.
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { hayFormularioSucio, useFormulario } from '../src/lib/formularioSinPisar'

/** Dónde está el archivo de la plantilla, visto desde este test (lo único que cambia en cada proyecto, con el import). */
const CARPETA = '../src/lib/'

const HUELLAS: Record<string, string> = {
  'formularioSinPisar.ts': '1bb7777a',
}

/** Lee el archivo del disco; los módulos de Node se cargan por nombre para no pedirle sus tipos a los proyectos que no los tienen. */
async function leer(archivo: string): Promise<string> {
  const modulos = { fs: 'node:fs', url: 'node:url' }
  const { readFileSync } = await import(/* @vite-ignore */ modulos.fs)
  const { fileURLToPath } = await import(/* @vite-ignore */ modulos.url)
  const aqui: string = import.meta.url
  return readFileSync(fileURLToPath(new URL(CARPETA + archivo, aqui).href), 'utf8')
}

/** FNV-1a de 32 bits sobre el texto sin retornos de carro (en Windows el archivo puede estar con CRLF). */
function huella(texto: string): string {
  let h = 0x811c9dc5
  const limpio = texto.replace(/\r/g, '')
  for (let i = 0; i < limpio.length; i++) {
    h ^= limpio.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

const CADA_MS = 60_000

/** Lo que contesta el servidor de mentira: cada pedido arma un objeto nuevo, como cada respuesta de verdad. */
const servidor = { texto: 'original', pedidos: 0 }
const pedir = () => { servidor.pedidos++; return { texto: servidor.texto } }

/** Una pantalla como las de los paneles: carga, se actualiza sola cada minuto y tiene un formulario sobre los datos. */
function Pantalla() {
  const [datos, setDatos] = useState(pedir)
  useEffect(() => {
    const reloj = setInterval(() => { if (!hayFormularioSucio()) setDatos(pedir()) }, CADA_MS)
    return () => clearInterval(reloj)
  }, [])
  const { form, setForm, sucio, guardado, descartar } = useFormulario(datos)
  return (
    <form onSubmit={e => { e.preventDefault(); servidor.texto = form.texto; guardado(); setDatos(pedir()) }}>
      <input aria-label="Texto" value={form.texto} onChange={e => setForm({ texto: e.target.value })} />
      <button type="submit">Guardar</button>
      <button type="button" onClick={descartar}>Cancelar</button>
      <button type="button" onClick={() => setDatos(pedir())}>Actualizar</button>
      <p role="status">{sucio ? 'con cambios' : 'sin cambios'}</p>
    </form>
  )
}

const campo = () => screen.getByLabelText('Texto') as HTMLInputElement
const pasarUnMinuto = () => act(() => { vi.advanceTimersByTime(CADA_MS) })

beforeEach(() => { vi.useFakeTimers(); servidor.texto = 'original'; servidor.pedidos = 0 })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('una pantalla que se actualiza sola con un formulario abierto', () => {
  it('sin tocar el formulario, sigue lo que manda el servidor', () => {
    render(<Pantalla />)
    servidor.texto = 'cambiado por otro'
    pasarUnMinuto()
    expect(campo().value).toBe('cambiado por otro')
    expect(screen.getByRole('status').textContent).toBe('sin cambios')
  })

  it('escribir, pasa el minuto y lo escrito sigue ahí: la actualización automática se saltea', () => {
    render(<Pantalla />)
    fireEvent.change(campo(), { target: { value: 'lo que estoy escribiendo' } })
    servidor.texto = 'cambiado por otro'
    pasarUnMinuto()
    pasarUnMinuto()
    // Un solo pedido: el de entrada. Los dos minutos pasaron sin pedir nada.
    expect(servidor.pedidos).toBe(1)
    expect(campo().value).toBe('lo que estoy escribiendo')
    expect(screen.getByRole('status').textContent).toBe('con cambios')
  })

  it('si igual llegan datos nuevos (el botón Actualizar u otra acción de la pantalla), tampoco pisan lo escrito', () => {
    render(<Pantalla />)
    fireEvent.change(campo(), { target: { value: 'lo que estoy escribiendo' } })
    servidor.texto = 'cambiado por otro'
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
    expect(servidor.pedidos).toBe(2)
    expect(campo().value).toBe('lo que estoy escribiendo')
  })

  it('cancelar vuelve a lo último que mandó el servidor y la pantalla se actualiza sola otra vez', () => {
    render(<Pantalla />)
    fireEvent.change(campo(), { target: { value: 'lo que estoy escribiendo' } })
    servidor.texto = 'cambiado por otro'
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(campo().value).toBe('cambiado por otro')
    servidor.texto = 'tercera versión'
    pasarUnMinuto()
    expect(campo().value).toBe('tercera versión')
  })

  it('guardar deja lo escrito y después sigue lo que manda el servidor', () => {
    render(<Pantalla />)
    fireEvent.change(campo(), { target: { value: 'lo que escribí' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(campo().value).toBe('lo que escribí')
    expect(screen.getByRole('status').textContent).toBe('sin cambios')
    expect(hayFormularioSucio()).toBe(false)
    servidor.texto = 'cambiado por otro'
    pasarUnMinuto()
    expect(campo().value).toBe('cambiado por otro')
  })
})

// Los datos de origen son el mismo objeto en cada dibujo, como los de una carga (un objeto nuevo cuenta como datos nuevos).
const UNO = { n: 1 }
const A = { texto: 'a' }
const B = { texto: 'b' }

describe('useFormulario', () => {
  it('setForm acepta una función, como el de useState', () => {
    const h = renderHook(() => useFormulario(UNO))
    act(() => h.result.current.setForm(f => ({ n: f.n + 1 })))
    act(() => h.result.current.setForm(f => ({ n: f.n + 1 })))
    expect(h.result.current.form).toEqual({ n: 3 })
  })

  it('guardado no cambia lo que se ve hasta que llegan datos nuevos', () => {
    const h = renderHook(({ origen }) => useFormulario(origen), { initialProps: { origen: { texto: 'uno' } } })
    act(() => h.result.current.setForm({ texto: 'lo mío' }))
    act(() => h.result.current.guardado())
    expect(h.result.current.form).toEqual({ texto: 'lo mío' })
    h.rerender({ origen: { texto: 'del servidor' } })
    expect(h.result.current.form).toEqual({ texto: 'del servidor' })
  })

  it('con datos que todavía no llegaron (null), toma los primeros que llegan', () => {
    const h = renderHook(({ origen }: { origen: { texto: string } | null }) => useFormulario(origen), { initialProps: { origen: null as { texto: string } | null } })
    expect(h.result.current.form).toBeNull()
    h.rerender({ origen: { texto: 'llegó' } })
    expect(h.result.current.form).toEqual({ texto: 'llegó' })
  })

  it('dos formularios en la misma pantalla: guardar uno no suelta el otro', () => {
    const a = renderHook(() => useFormulario(A))
    const b = renderHook(() => useFormulario(B))
    act(() => a.result.current.setForm({ texto: 'a2' }))
    act(() => b.result.current.setForm({ texto: 'b2' }))
    act(() => a.result.current.guardado())
    expect(hayFormularioSucio()).toBe(true)
    act(() => b.result.current.descartar())
    expect(hayFormularioSucio()).toBe(false)
    expect(b.result.current.form).toEqual({ texto: 'b' })
  })

  it('un formulario con cambios que sale de la pantalla deja de frenar las actualizaciones', () => {
    const h = renderHook(() => useFormulario(A))
    act(() => h.result.current.setForm({ texto: 'lo mío' }))
    expect(hayFormularioSucio()).toBe(true)
    h.unmount()
    expect(hayFormularioSucio()).toBe(false)
  })
})

describe('huella', () => {
  it('da el valor conocido de FNV-1a y no cambia con los retornos de carro', () => {
    // Valores de referencia del algoritmo (FNV-1a de 32 bits): "" = 811c9dc5, "a" = e40c292c, "foobar" = bf9cf968.
    expect(huella('')).toBe('811c9dc5')
    expect(huella('a')).toBe('e40c292c')
    expect(huella('foobar')).toBe('bf9cf968')
    expect(huella('foo\r\nbar')).toBe(huella('foo\nbar'))
  })
})

describe('la copia de la plantilla', () => {
  it.each(Object.keys(HUELLAS))('%s es igual a la plantilla', async (archivo) => {
    expect(huella(await leer(archivo)), `${archivo} no es igual a Proyectos/plantillas/formulario-sin-pisar/src/${archivo}: lo propio del proyecto va afuera`).toBe(HUELLAS[archivo])
  })
})
