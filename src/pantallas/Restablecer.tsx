import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { showAlert } from '../componentes/AlertProvider';
import { Boton, Campo, campoTexto, Desplazable, Tocable } from '../componentes/ui';
import { e, type Estilo } from '../lib/estilo';
import { authService } from '../lib/servicios';
import { C, FontSizes, FontWeights, Spacing, TOQUE } from '../lib/tema';
import { mensajeDeError, validarRestablecer } from '../lib/validaciones';

/** Cambio de contraseña con el código que manda "¿Olvidaste tu contraseña?". */
export default function Restablecer() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const mail = params.get('mail') ?? '';
  const [codigo, setCodigo] = useState('');
  const [password, setPassword] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [cargando, setCargando] = useState(false);
  const [reenviando, setReenviando] = useState(false);

  async function handleCambiar() {
    const aviso = validarRestablecer({ codigo, password, confirmar });
    if (aviso) {
      showAlert('Revisá los datos', aviso);
      return;
    }
    setCargando(true);
    try {
      await authService.restablecerPassword(mail, codigo.trim(), password);
      showAlert('Contraseña cambiada', 'Ya podés iniciar sesión con la contraseña nueva.');
      navigate('/login', { replace: true });
    } catch (err) {
      showAlert('No se pudo cambiar', mensajeDeError(err, 'Revisá el código o pedí uno nuevo.'));
    } finally {
      setCargando(false);
    }
  }

  async function handleReenviar() {
    setReenviando(true);
    try {
      await authService.recuperarPassword(mail);
      showAlert('Código pedido', 'Si no te llega en unos minutos, revisá la carpeta de spam.');
    } catch (err) {
      showAlert('Error', mensajeDeError(err, 'No se pudo pedir otro código.'));
    } finally {
      setReenviando(false);
    }
  }

  return (
    <Desplazable estilo={s.scroll} estiloContenido={s.container}>
      <span style={e(s.logo)}>tele<span style={{ color: C.logoMet }}>met</span></span>
      <span style={e(s.title)}>Nueva contraseña</span>
      <span style={e(s.sub)}>
        Si <span style={{ color: C.text, fontWeight: FontWeights.semibold }}>{mail}</span> tiene una cuenta, te enviamos
        un código. Vale por una hora.
      </span>

      <div style={e(s.field)}>
        <span style={e(s.label)}>Código</span>
        <Campo
          estilo={[s.input, s.inputCodigo]}
          valor={codigo}
          onCambio={setCodigo}
          placeholder="Ej: 123456"
          inputMode="numeric"
          maxLength={6}
          autoFocus
        />
      </div>

      <div style={e(s.field)}>
        <span style={e(s.label)}>Contraseña nueva</span>
        <Campo estilo={s.input} valor={password} onCambio={setPassword} placeholder="Mínimo 8, con letras y números" tipo="password" autoComplete="new-password" />
      </div>

      <div style={e(s.field)}>
        <span style={e(s.label)}>Confirmar contraseña</span>
        <Campo estilo={s.input} valor={confirmar} onCambio={setConfirmar} placeholder="Repetí la contraseña" tipo="password" autoComplete="new-password" />
      </div>

      <Boton onPress={handleCambiar} cargando={cargando}>Cambiar contraseña</Boton>

      <Tocable estilo={s.link} onPress={handleReenviar} disabled={reenviando}>
        <span style={e(s.linkText)}>{reenviando ? 'Pidiendo...' : '¿No te llegó? Pedir otro código'}</span>
      </Tocable>

      <Tocable estilo={s.link} onPress={() => navigate('/login', { replace: true })}>
        <span style={e(s.linkText)}>Volver al inicio de sesión</span>
      </Tocable>
    </Desplazable>
  );
}

const s: Record<string, Estilo> = {
  scroll: { flex: 1 },
  container: { padding: Spacing.md, paddingTop: Spacing.sm, paddingBottom: 40, maxWidth: 440, width: '100%', alignSelf: 'center' },
  logo: { fontSize: 28, fontWeight: FontWeights.bold, color: C.text, letterSpacing: -0.5, marginBottom: 24 },
  title: { fontSize: 24, fontWeight: FontWeights.bold, color: C.text, marginBottom: 10 },
  sub: { fontSize: 15, color: C.textSub, marginBottom: 28, lineHeight: 22 },
  field: { marginBottom: 20 },
  label: { fontSize: FontSizes.sm, color: C.text, marginBottom: 8, fontWeight: FontWeights.medium },
  input: { ...campoTexto },
  inputCodigo: { fontSize: 28, fontWeight: FontWeights.bold, textAlign: 'center', letterSpacing: 8, minHeight: 64 },
  link: { marginTop: 8, minHeight: TOQUE, alignItems: 'center', justifyContent: 'center' },
  linkText: { color: C.verde, fontSize: 14, fontWeight: FontWeights.medium },
};
