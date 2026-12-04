// Las redes del proyecto en el pie de las landings (pedido de Eric del 04/12/2026, Web-redes/docs/enlaces-redes-landings.md;
// ESTANDARES F16). Lo común está en redesProyecto.ts (copia tal cual de Proyectos/plantillas/redes-proyecto); acá va lo
// propio de Centinela: los íconos, la copia del último dato en la base (la API no tiene volumen con escritura) y cómo
// se aplica a una landing ya armada (el bloque en la marca <!--redes-proyecto--> del pie y el sameAs del JSON-LD).
// Los datos salen solo de Web-redes (REDES_URL): nada de nombres ni direcciones de redes escrito en el código.
import type { Consultor } from './db'
import { una } from './db'
import { crearFuenteRedes, htmlBloqueRedes, insertarBloque, insertarSameAs, sameAsDe, type FuenteRedes, type RedesProyecto } from './redesProyecto'

// Íconos de trazo con el mismo formato que los del sitio y la app (sitio/src/componentes/iconos.tsx, ESTANDARES G2):
// 24 × 24, sin relleno, toman el color del texto (currentColor). Nunca emojis.
const svg = (trazos: string) =>
  `<svg class="redes-proyecto__icono" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${trazos}</svg>`

/** Ícono por código de red de Web-redes. */
export const ICONOS_REDES: Readonly<Record<string, string>> = {
  instagram: svg('<rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01"/>'),
  tiktok: svg('<path d="M13 2v13.5a3.5 3.5 0 1 1-3.5-3.5"/><path d="M13 2a5 5 0 0 0 5 5"/>'),
  youtube: svg('<rect x="2" y="5" width="20" height="14" rx="4"/><path d="M10 9l5 3-5 3z"/>'),
  facebook: svg('<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>'),
}
/** Para una red nueva cargada en Web-redes que todavía no tiene ícono propio: un enlace externo. */
export const ICONO_ENLACE = svg('<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14L21 3"/>')

/** Clave de la tabla parametros donde queda la copia del último dato válido (no se edita desde el panel). */
export const CLAVE_COPIA_REDES = 'redes_copia'

/** La copia del último dato en la base: si la API arranca con Web-redes caído, la landing sale con lo último. */
export function copiaRedesEnBase(db: Consultor) {
  return {
    async leer(): Promise<string | null> {
      const f = await una<{ valor: unknown }>(db, 'SELECT valor FROM parametros WHERE clave = $1', [CLAVE_COPIA_REDES])
      return f ? JSON.stringify(f.valor) : null
    },
    async guardar(texto: string): Promise<void> {
      await db.query(
        'INSERT INTO parametros (clave, valor) VALUES ($1, $2::jsonb) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_en = now()',
        [CLAVE_COPIA_REDES, texto],
      )
    },
  }
}

/** La fuente de las redes de Centinela (memoria con refresco en segundo plano; se inicia al arrancar la API). */
export function crearRedesCentinela(o: { url: string; db: Consultor; fetch: typeof fetch; avisar: (motivo: string) => void }): FuenteRedes {
  return crearFuenteRedes({ url: o.url, copia: copiaRedesEnBase(o.db), fetch: o.fetch, alFallar: o.avisar })
}

/** Una landing ya armada con el bloque de redes en el pie y los perfiles en el sameAs de su JSON-LD. */
export function aplicarRedes(html: string, datos: RedesProyecto | null): string {
  const conBloque = insertarBloque(html, htmlBloqueRedes(datos, { iconos: ICONOS_REDES, iconoGenerico: ICONO_ENLACE }))
  return insertarSameAs(conBloque, sameAsDe(datos))
}
