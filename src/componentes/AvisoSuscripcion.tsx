// Aviso de la suscripción arriba de las pantallas (decisiones de Eric del 08/12/2026). Todo lo decide el servidor de
// Centinela (GET /api/cliente/acceso con el token de la sesión); la app solo lo muestra:
//   - cuenta suspendida, equipos vencidos (con el botón para pagar), equipos suspendidos aparte por el superadmin o
//     cobros por cortar (con la fecha). Cada equipo tiene su propia suscripción (desde el 15/12/2026);
//   - la ventana de los términos nuevos (D9): hay que aceptarlos para seguir.
// El corte de los datos lo aplica el proxy del servidor (/api/telemet): acá no se filtra nada. Si el servidor de
// Centinela no responde, no se muestra el aviso (los datos igual pasan por el proxy, que corta si corresponde).
import { useEffect, useState } from 'react';
import { CLAVES, leer } from '../lib/almacenamiento';
import { formatFecha } from '../lib/formato';
import { ES_DEMO } from '../lib/modo';
import { C, FontSizes, FontWeights, Radius, Spacing } from '../lib/tema';
import { Boton } from './ui';

interface Resumen {
  suspendida: boolean;
  vencidos: { id: string; nombre: string | null; motivo: string }[];
  porCortar: { corteEl: string; equipos: string[] }[];
  finSinCargo: { fecha: string; equipos: string[] } | null;
  terminos: string | null;
}

export const URL_SUSCRIPCION = '/suscripcion';

const pedir = (ruta: string, init: RequestInit = {}) => {
  const token = leer(CLAVES.token);
  return fetch(`/api/cliente${ruta}`, { ...init, cache: 'no-store', headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
};

export function AvisoSuscripcion() {
  const [r, setR] = useState<Resumen | null>(null);
  const [aceptando, setAceptando] = useState(false);

  useEffect(() => {
    if (ES_DEMO) return;
    const cargar = () => { void pedir('/acceso').then((x) => (x.ok ? x.json() : null)).then((d: Resumen | null) => setR(d)).catch(() => {}); };
    cargar();
    // Con la pestaña oculta no se pide nada; al volver, enseguida (ESTANDARES D12).
    const t = setInterval(() => { if (document.visibilityState !== 'hidden') cargar(); }, 5 * 60_000);
    const alVolver = () => { if (document.visibilityState === 'visible') cargar(); };
    document.addEventListener('visibilitychange', alVolver);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', alVolver); };
  }, []);

  if (!r) return null;
  const nombres = (l: string[]) => l.join(', ');
  const suspendidos = r.vencidos.filter((v) => v.motivo === 'equipo_suspendido');
  const vencidos = r.vencidos.filter((v) => v.motivo !== 'equipo_suspendido');
  const texto = r.suspendida ? 'Tu cuenta está suspendida: escribinos para resolverlo.'
    : vencidos.length ? `La suscripción de ${nombres(vencidos.map((v) => v.nombre ?? v.id))} está vencida: no se ven sus datos ni llegan sus avisos.`
    : suspendidos.length ? `Suspendimos la suscripción de ${nombres(suspendidos.map((v) => v.nombre ?? v.id))}: no se ven sus datos ni llegan sus avisos. Escribinos para resolverlo.`
      : r.porCortar.length ? `No pudimos cobrar la suscripción de ${nombres(r.porCortar.flatMap((p) => p.equipos)) || 'tus equipos'}: el ${formatFecha(r.porCortar[0]!.corteEl)} se cortan sus avisos y sus datos.`
        : r.finSinCargo ? `El ${formatFecha(`${r.finSinCargo.fecha}T12:00:00-03:00`)} termina el año sin cargo de ${nombres(r.finSinCargo.equipos)}: suscribilos para que sigan avisando (sin envío).`
          : null;

  async function aceptar() {
    if (!r?.terminos) return;
    setAceptando(true);
    try {
      const x = await pedir('/terminos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: r.terminos }) });
      if (x.ok) setR({ ...r, terminos: null });
    } finally {
      setAceptando(false);
    }
  }

  return (
    <>
      {texto && (
        <div role="status" style={{ backgroundColor: r.suspendida || r.vencidos.length ? C.rojoFondo : C.ambarFondo, color: C.text, padding: Spacing.md, display: 'flex', flexWrap: 'wrap', gap: Spacing.sm, alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: FontSizes.md, flex: '1 1 240px' }}>{texto}</span>
          <Boton variante="primario" onPress={() => window.location.assign(URL_SUSCRIPCION)}>{r.suspendida || (!vencidos.length && suspendidos.length) ? 'Ver mi suscripción' : vencidos.length || r.porCortar.length ? 'Pagar' : 'Suscribir'}</Boton>
        </div>
      )}
      {r.terminos && (
        <div role="dialog" aria-modal="true" aria-labelledby="t-terminos" style={{ position: 'fixed', inset: 0, backgroundColor: C.velo, zIndex: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: Spacing.md }}>
          <div style={{ backgroundColor: C.card, color: C.text, borderRadius: Radius.lg, padding: Spacing.lg, maxWidth: 480, width: '100%', display: 'flex', flexDirection: 'column', gap: Spacing.md }}>
            <span id="t-terminos" style={{ fontSize: FontSizes.lg, fontWeight: FontWeights.bold }}>Actualizamos los términos</span>
            <span style={{ fontSize: FontSizes.md, color: C.textSub }}>
              Ahora cada equipo tiene su propia suscripción anual: se paga, se renueva y se da de baja por separado, sin tocar los demás. Siguen la renovación automática con aviso, el equipo en comodato, el aviso antes del corte, el arrepentimiento y el envío.
              Leé los <a href="/legales/terminos" target="_blank" rel="noopener" style={{ color: C.primary }}>términos</a> y la <a href="/legales/privacidad" target="_blank" rel="noopener" style={{ color: C.primary }}>privacidad</a>.
            </span>
            <Boton variante="primario" cargando={aceptando} onPress={() => void aceptar()}>Acepto</Boton>
          </div>
        </div>
      )}
    </>
  );
}
