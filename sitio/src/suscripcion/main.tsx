// Página de la suscripción del cliente (/suscripcion): pedir equipos, pagar, datos de envío, facturas y bajas. Y el
// botón de arrepentimiento público (/suscripcion/arrepentimiento), que no pide iniciar sesión.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../estilos.css'
import { Suscripcion } from './Suscripcion'
import { Arrepentimiento } from './Arrepentimiento'

const publico = window.location.pathname.startsWith('/suscripcion/arrepentimiento')
createRoot(document.getElementById('raiz')!).render(<StrictMode>{publico ? <Arrepentimiento /> : <Suscripcion />}</StrictMode>)
