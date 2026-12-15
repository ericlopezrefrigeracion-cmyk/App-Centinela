// Número de WhatsApp del equipo (15/12/2026): solo se muestra si el servidor de Centinela lo permite (propietario), y
// cargarlo manda el número tal cual lo escribió la persona (el servidor lo pasa a E.164).
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { textoConfirmacion, WhatsAppEquipo } from './WhatsAppEquipo';

const respuesta = (cuerpo: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json' } }));

describe('<WhatsAppEquipo>', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('si no es el propietario (403), no se muestra nada', async () => {
    const f = vi.fn(() => respuesta({ error: 'Solo el propietario' }, 403));
    vi.stubGlobal('fetch', f);
    const { container } = render(<WhatsAppEquipo equipoId="EQ1" />);
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    expect(container.innerHTML).toBe('');
  });

  it('el propietario sin número lo carga y ve la confirmación', async () => {
    const f = vi.fn((_url: string, init?: RequestInit) => init?.method === 'PUT'
      ? respuesta({ ok: true, telefono: '+5491155556666', confirmacion: 'enviada' })
      : respuesta({ telefono: null, confirmacion: null }));
    vi.stubGlobal('fetch', f);
    render(<WhatsAppEquipo equipoId="EQ1" />);
    const campo = await screen.findByLabelText('Número de WhatsApp');
    fireEvent.change(campo, { target: { value: '+54 9 11 5555 6666' } });
    fireEvent.click(screen.getByText('Guardar número'));
    expect(await screen.findByText('+5491155556666')).toBeTruthy();
    expect(screen.getByText(textoConfirmacion('enviada')!)).toBeTruthy();
    const put = f.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(put[0]).toBe('/api/cliente/whatsapp/EQ1');
    expect(JSON.parse(String(put[1]!.body))).toEqual({ telefono: '+54 9 11 5555 6666' });
  });

  it('un error del servidor se muestra con su texto', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => init?.method === 'PUT'
      ? respuesta({ error: 'Escribí el número con el código de país' }, 400)
      : respuesta({ telefono: null, confirmacion: null })));
    render(<WhatsAppEquipo equipoId="EQ1" />);
    fireEvent.change(await screen.findByLabelText('Número de WhatsApp'), { target: { value: '11 5555 6666' } });
    fireEvent.click(screen.getByText('Guardar número'));
    expect((await screen.findByRole('alert')).textContent).toBe('Escribí el número con el código de país');
  });

  it('textos de la confirmación', () => {
    expect(textoConfirmacion(null)).toBeNull();
    expect(textoConfirmacion('pendiente')).toMatch(/email/);
    expect(textoConfirmacion('error')).toMatch(/guardalo de nuevo/);
  });
});
