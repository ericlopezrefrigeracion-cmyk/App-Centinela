// El lema de la marca (pedido de Eric del 04/12/2026): "La tranquilidad de saber." Lo da el servidor de Centinela
// (GET /api/marca, en este mismo dominio; no es la API de Telemet), que lo lee de su superadmin (Configuración → Marca).
// Se pide una sola vez por carga de la app. Si no hay lema o el pedido falla, null: la pantalla muestra lo de siempre.
import { useEffect, useState } from 'react';

let pedido: Promise<string | null> | null = null;

function pedirLema(): Promise<string | null> {
  pedido ??= fetch('/api/marca')
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { lema?: unknown } | null) => (typeof d?.lema === 'string' && d.lema.trim() ? d.lema.trim() : null))
    .catch(() => null);
  return pedido;
}

/** El lema (null mientras carga, si no hay o si falló). */
export function useLema(): string | null {
  const [lema, setLema] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    void pedirLema().then((l) => { if (vivo) setLema(l); });
    return () => { vivo = false; };
  }, []);
  return lema;
}
