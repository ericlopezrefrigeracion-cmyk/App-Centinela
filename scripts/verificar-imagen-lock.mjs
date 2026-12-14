#!/usr/bin/env node
// Verifica que las dependencias instaladas en una imagen sean exactamente las del package-lock.json del repo
// (ESTANDARES.md B9). Fuente única: plantillas/imagen-con-lock (se copia tal cual a scripts/ de cada proyecto).
//
// Uso (dentro de la imagen, desde el CI):
//   node verificar-imagen-lock.mjs <carpeta con package-lock.json y package.json> <carpeta instalada en la imagen>
//
// Falla (sale con 1) si:
//   - un paquete instalado tiene otra versión que la del lock en la misma ruta (la imagen resolvió por su cuenta);
//   - hay un paquete instalado que el lock no tiene (instalado con "npm install" o a mano);
//   - una copia instalada de un paquete con override de la raíz no cumple el override;
//   - no encontró ningún paquete (ruta equivocada: un control que no controla nada no sirve).
// Los paquetes del lock que no están instalados (dev, opcionales de otra plataforma, otros workspaces) no son error.
import { readFileSync, readdirSync, lstatSync, existsSync } from 'node:fs'
import { join } from 'node:path'

// ---- semver mínimo (sin dependencias: corre en la imagen de producción tal cual) ----
export function partes(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version).trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}
function comparar(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}
// Rangos simples, los que se usan en los overrides: "1.2.3", "^1.2.3", "~1.2.3", ">=1.2.3". Otro rango → null
// (no se puede verificar acá; se informa pero no falla, porque igual lo cubre la comparación contra el lock).
export function cumple(version, rango) {
  const v = partes(version)
  const r = String(rango).trim()
  if (!v) return null
  let m
  if ((m = /^(\^|~|>=|=)?\s*v?(\d+\.\d+\.\d+)$/.exec(r))) {
    const base = partes(m[2])
    const op = m[1] ?? '='
    if (op === '=') return comparar(v, base) === 0
    if (op === '>=') return comparar(v, base) >= 0
    if (comparar(v, base) < 0) return false
    if (op === '~') return v[0] === base[0] && v[1] === base[1]
    // ^: fija el primer número distinto de cero
    if (base[0] > 0) return v[0] === base[0]
    if (base[1] > 0) return v[0] === 0 && v[1] === base[1]
    return v[0] === 0 && v[1] === 0 && v[2] === base[2]
  }
  return null
}

// ---- lo instalado ----
// Devuelve las rutas relativas (con "/") de cada paquete instalado debajo de una carpeta node_modules, recursivo
// (incluye los node_modules anidados). Salta enlaces (workspaces), carpetas con punto (.bin, .prisma, .cache) y
// archivos sueltos.
export function instalados(raiz, carpetaRel) {
  const salida = []
  const abs = join(raiz, carpetaRel)
  if (!existsSync(abs)) return salida
  for (const nombre of readdirSync(abs)) {
    if (nombre.startsWith('.')) continue
    const rel = `${carpetaRel}/${nombre}`
    const st = lstatSync(join(raiz, rel))
    if (st.isSymbolicLink() || !st.isDirectory()) continue
    if (nombre.startsWith('@')) {
      for (const sub of readdirSync(join(raiz, rel))) {
        if (sub.startsWith('.')) continue
        const relSub = `${rel}/${sub}`
        const stSub = lstatSync(join(raiz, relSub))
        if (stSub.isSymbolicLink() || !stSub.isDirectory()) continue
        salida.push(relSub)
        salida.push(...instalados(raiz, `${relSub}/node_modules`))
      }
    } else {
      salida.push(rel)
      salida.push(...instalados(raiz, `${rel}/node_modules`))
    }
  }
  return salida
}

export function nombreDe(ruta) {
  const i = ruta.lastIndexOf('node_modules/')
  return ruta.slice(i + 'node_modules/'.length)
}

export function verificar(carpetaLock, raiz) {
  const lock = JSON.parse(readFileSync(join(carpetaLock, 'package-lock.json'), 'utf8'))
  const pkg = JSON.parse(readFileSync(join(carpetaLock, 'package.json'), 'utf8'))
  const paquetes = lock.packages ?? {}
  const errores = []
  const avisos = []

  // Carpetas node_modules a recorrer: la raíz y la de cada workspace del lock que esté en la imagen.
  const carpetas = ['node_modules']
  for (const [clave, datos] of Object.entries(paquetes)) {
    if (clave && !clave.includes('node_modules/') && !datos.link) carpetas.push(`${clave}/node_modules`)
  }
  const rutas = carpetas.flatMap((c) => instalados(raiz, c))

  for (const ruta of rutas) {
    let version
    try {
      version = JSON.parse(readFileSync(join(raiz, ruta, 'package.json'), 'utf8')).version
    } catch {
      continue // carpeta sin package.json (restos de un paquete, no es un paquete)
    }
    const enLock = paquetes[ruta]
    if (!enLock) errores.push(`${ruta}@${version}: instalado pero no está en el lock`)
    else if (enLock.version !== version) errores.push(`${ruta}: instalado ${version}, el lock dice ${enLock.version}`)
  }

  // Overrides de la raíz (solo los de la forma "paquete": "rango"; los anidados los cubre el lock).
  const overrides = Object.entries(pkg.overrides ?? {}).filter(([, v]) => typeof v === 'string' && !v.startsWith('$'))
  const resumen = []
  for (const [nombre, rango] of overrides) {
    const copias = rutas.filter((r) => nombreDe(r) === nombre)
    const versiones = []
    for (const r of copias) {
      const v = JSON.parse(readFileSync(join(raiz, r, 'package.json'), 'utf8')).version
      versiones.push(v)
      const ok = cumple(v, rango)
      if (ok === false) errores.push(`${r}@${v}: no cumple el override "${nombre}": "${rango}"`)
      if (ok === null) avisos.push(`override "${nombre}": "${rango}" no se puede verificar con este script (rango complejo)`)
    }
    resumen.push(`${nombre} (${rango}): ${versiones.length ? [...new Set(versiones)].sort().join(', ') : 'no está en la imagen'}`)
  }

  return { revisados: rutas.length, errores, avisos, resumen }
}

const esPrincipal = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())
if (esPrincipal) {
  const [carpetaLock, raiz] = process.argv.slice(2)
  if (!carpetaLock || !raiz) {
    console.error('Uso: node verificar-imagen-lock.mjs <carpeta del lock> <carpeta instalada>')
    process.exit(2)
  }
  const { revisados, errores, avisos, resumen } = verificar(carpetaLock, raiz)
  console.log(`Paquetes instalados revisados contra el lock: ${revisados}`)
  for (const linea of resumen) console.log(`  override ${linea}`)
  for (const a of avisos) console.log(`  aviso: ${a}`)
  if (revisados === 0) {
    console.error(`No hay paquetes en ${raiz}/node_modules: la ruta está mal o la imagen no tiene dependencias`)
    process.exit(1)
  }
  if (errores.length) {
    console.error(`La imagen NO respeta el lockfile (${errores.length}):`)
    for (const e of errores.slice(0, 50)) console.error(`  ${e}`)
    process.exit(1)
  }
  console.log('La imagen respeta el lockfile y los overrides')
}
