// JS de la landing /martin (chico y sin dependencias): guarda la atribución de primer contacto en la cookie ak_atrib
// (la lee el servidor de Centinela cuando la persona se registra en /registro, mismo dominio) y carga Google Analytics
// temprano, sin aviso de cookies que frene la primera visita (ESTANDARES.md F1, F3 y F13).
import './landing.css'
import { capturarAtribucion } from '../../../servidor/src/lib/altoqueads/navegador'
import { urlParaAtribucion } from './atribucionLanding'
import { escucharClicsRed } from '../../../servidor/src/lib/redesProyecto'

let almacen: Storage | null = null
try { almacen = window.localStorage } catch { /* bloqueado */ }
capturarAtribucion({
  url: urlParaAtribucion(window.location.href, document.referrer),
  leerCookie: () => document.cookie,
  escribirCookie: v => { document.cookie = v },
  almacen,
  esBot: navigator.webdriver === true,
})

// Google Analytics: el ID está en el HTML (meta ga4). page_location se fija ANTES de 'js' para que la campaña viaje en
// el primer page_view (memoria de medición: si no, toma la ruta sin los utm).
const id = document.querySelector<HTMLMetaElement>('meta[name="ga4"]')?.content ?? ''
if (/^G-[A-Z0-9]+$/.test(id)) {
  const w = window as unknown as { dataLayer: unknown[]; gtag: (...a: unknown[]) => void }
  w.dataLayer = w.dataLayer || []
  // gtag necesita el objeto arguments tal cual (no un array).
  w.gtag = function gtag() { w.dataLayer.push(arguments) } // eslint-disable-line prefer-rest-params
  w.gtag('set', { page_location: window.location.href })
  w.gtag('js', new Date())
  w.gtag('config', id)
  const s = document.createElement('script')
  s.async = true
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`
  document.head.appendChild(s)
}

// Clics a las redes del pie (el bloque lo pone el servidor con los datos de Web-redes, ESTANDARES F16): evento
// 'clic_red' con la red a GA4 (gtag, si está). Desde el 05/12/2026 no va a ningún backend (Centinela no habla con
// AltoqueAds). El CSP solo permite scripts propios: va dentro de este JS.
escucharClicsRed({ endpoint: null })
