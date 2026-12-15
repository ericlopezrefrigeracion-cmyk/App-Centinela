// Número de WhatsApp de las alertas de un equipo (15/12/2026, lo propio de Eric en la app de Telemet: componente aislado,
// montado solo en el detalle del equipo). Lo carga solo el propietario: el servidor de Centinela lo confirma con Telemet
// (GET /api/cliente/whatsapp/:equipo con el token de la sesión) y, si no es el propietario, este bloque no se muestra.
// Al guardarlo sale un WhatsApp de confirmación; si alguien responde BAJA, el número se borra solo.
import { useEffect, useState } from 'react';
import { CLAVES, leer } from '../lib/almacenamiento';
import { ES_DEMO } from '../lib/modo';
import { e, type Estilo } from '../lib/estilo';
import { C, FontSizes, FontWeights, Spacing } from '../lib/tema';
import { Boton, Campo, campoTexto, tarjeta } from './ui';

interface Estado { telefono: string | null; confirmacion: 'pendiente' | 'enviada' | 'error' | null }

const pedir = (ruta: string, init: RequestInit = {}) => {
  const token = leer(CLAVES.token);
  return fetch(`/api/cliente/whatsapp/${encodeURIComponent(ruta)}`, {
    ...init, cache: 'no-store',
    headers: { ...init.headers, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
};

/** Lo que dice la confirmación, en palabras. */
export function textoConfirmacion(c: Estado['confirmacion']): string | null {
  if (c === 'enviada') return 'Te mandamos un WhatsApp de confirmación a ese número.';
  if (c === 'pendiente') return 'La confirmación sale apenas WhatsApp habilite los mensajes de Centinela. Mientras tanto, las alertas llegan por email.';
  if (c === 'error') return 'No pudimos mandar la confirmación a ese número. Revisá que tenga WhatsApp y guardalo de nuevo.';
  return null;
}

export function WhatsAppEquipo({ equipoId }: { equipoId: string }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [valor, setValor] = useState('');
  const [editando, setEditando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (ES_DEMO) return;
    let vivo = true;
    void pedir(equipoId).then((r) => (r.ok ? r.json() : null)).then((d: Estado | null) => { if (vivo) setEstado(d); }).catch(() => {});
    return () => { vivo = false; };
  }, [equipoId]);

  // Sin respuesta, o no es el propietario: no se muestra nada.
  if (!estado) return null;

  async function guardar() {
    setOcupado(true); setError(null);
    try {
      const r = await pedir(equipoId, { method: 'PUT', body: JSON.stringify({ telefono: valor }) });
      const d = await r.json().catch(() => ({})) as { telefono?: string; confirmacion?: Estado['confirmacion']; error?: string };
      if (!r.ok) { setError(d.error ?? 'No se pudo guardar. Probá de nuevo.'); return; }
      setEstado({ telefono: d.telefono ?? null, confirmacion: d.confirmacion ?? estado?.confirmacion ?? null });
      setEditando(false);
    } catch {
      setError('No se pudo guardar. Revisá la conexión y probá de nuevo.');
    } finally {
      setOcupado(false);
    }
  }

  async function quitar() {
    if (!window.confirm('¿Dejar de recibir las alertas de este equipo por WhatsApp? Siguen llegando por email.')) return;
    setOcupado(true); setError(null);
    try {
      const r = await pedir(equipoId, { method: 'DELETE' });
      if (r.ok) setEstado({ telefono: null, confirmacion: null });
      else setError('No se pudo quitar. Probá de nuevo.');
    } catch {
      setError('No se pudo quitar. Revisá la conexión y probá de nuevo.');
    } finally {
      setOcupado(false);
    }
  }

  const aviso = textoConfirmacion(estado.confirmacion);
  return (
    <div style={e(s.caja)}>
      <span style={e(s.titulo)}>Alertas por WhatsApp</span>
      <span style={e(s.sub)}>Las alertas de este equipo también pueden llegar por WhatsApp a un número (además del email).</span>
      {editando || !estado.telefono ? (
        <>
          <Campo tipo="tel" inputMode="tel" autoComplete="tel" valor={valor} onCambio={setValor} placeholder="+54 9 11 5555 6666" etiqueta="Número de WhatsApp" estilo={s.campo} maxLength={30} />
          <span style={e(s.sub)}>Con el código de país: +54 9 y el número sin el 0 ni el 15.</span>
          <Boton onPress={() => void guardar()} cargando={ocupado} disabled={ocupado || valor.trim().length < 8}>Guardar número</Boton>
          {editando && <Boton variante="secundario" onPress={() => { setEditando(false); setError(null); }} disabled={ocupado}>Cancelar</Boton>}
        </>
      ) : (
        <>
          <span style={e(s.numero)}>{estado.telefono}</span>
          {aviso && <span style={e(s.sub, estado.confirmacion === 'error' && { color: C.rojo })}>{aviso}</span>}
          <Boton variante="secundario" onPress={() => { setValor(estado.telefono ?? ''); setEditando(true); }} disabled={ocupado}>Cambiar número</Boton>
          <Boton variante="peligro" onPress={() => void quitar()} cargando={ocupado} disabled={ocupado}>Quitar</Boton>
        </>
      )}
      {error && <span role="alert" style={e(s.sub, { color: C.rojo })}>{error}</span>}
    </div>
  );
}

const s: Record<string, Estilo> = {
  caja: { ...tarjeta, padding: Spacing.md, marginBottom: 12, gap: Spacing.sm },
  titulo: { color: C.text, fontSize: FontSizes.md, fontWeight: FontWeights.semibold },
  sub: { color: C.textSub, fontSize: FontSizes.sm },
  numero: { color: C.text, fontSize: FontSizes.lg, fontWeight: FontWeights.semibold },
  campo: { ...campoTexto },
};
