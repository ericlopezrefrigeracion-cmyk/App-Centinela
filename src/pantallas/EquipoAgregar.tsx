import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { showAlert } from '../componentes/AlertProvider';
import { volver } from '../componentes/navegacion';
import { Ayuda } from '../componentes/Ayuda';
import { Boton, Campo, campoTexto, Desplazable, tarjeta } from '../componentes/ui';
import { olvidarAltaPendiente } from '../lib/altaPendiente';
import { esCodigoAlta, formatearCodigoAlta } from '../lib/codigoAlta';
import { avisarCambioEquipos } from '../lib/equipos';
import { e, type Estilo } from '../lib/estilo';
import { equipoService } from '../lib/servicios';
import { C, FontSizes, FontWeights, Spacing } from '../lib/tema';
import { mensajeDeError, validarAgregar, type Errores } from '../lib/validaciones';

type Clave = 'id' | 'nombre' | 'descripcion' | 'ubicacion';

export default function EquipoAgregar() {
  const navigate = useNavigate();
  // ?c= viene del QR de la tarjeta de alta (/setup?c=…)
  const [params] = useSearchParams();
  const desdeQr = params.get('c') ?? '';
  const [form, setForm] = useState<Record<Clave, string>>({
    id: esCodigoAlta(desdeQr) ? formatearCodigoAlta(desdeQr) : '', nombre: '', descripcion: '', ubicacion: '',
  });
  const conCodigoAlta = esCodigoAlta(form.id);
  // El código que había quedado guardado del QR ya está en el campo: no se vuelve a ofrecer
  useEffect(() => olvidarAltaPendiente(), []);
  const [errores, setErrores] = useState<Errores>({});
  const [cargando, setCargando] = useState(false);

  function setField(campo: Clave, valor: string) {
    setForm((f) => ({ ...f, [campo]: valor }));
    setErrores((er) => ({ ...er, [campo]: '' }));
  }

  async function handleAgregar() {
    const nuevos = validarAgregar(form);
    setErrores(nuevos);
    if (Object.keys(nuevos).length > 0) return;
    try {
      setCargando(true);
      if (conCodigoAlta) {
        // Equipo con firmware 2: se da de alta con el código de la tarjeta de la caja
        const { equipo } = await equipoService.altaPorCodigo(form.id.trim(), form.nombre.trim());
        let aviso = '';
        if (form.descripcion.trim() || form.ubicacion.trim()) {
          try {
            await equipoService.editarInfo(equipo.id, {
              nombre: form.nombre.trim(), descripcion: form.descripcion.trim(), ubicacion: form.ubicacion.trim(),
            });
          } catch {
            // El alta ya se hizo: la descripción y la ubicación se pueden cargar después
            aviso = ' La descripción y la ubicación no se guardaron: cargalas desde la configuración del equipo.';
          }
        }
        avisarCambioEquipos();
        showAlert('Equipo agregado', `El equipo "${form.nombre.trim()}" quedó en tu cuenta.${aviso}`, [
          { text: 'OK', onPress: () => navigate(`/equipo/${equipo.id}`, { replace: true }) },
        ]);
        return;
      }
      await equipoService.registrarEquipo({
        codigo: form.id.trim(),
        nombre: form.nombre.trim(),
        descripcion: form.descripcion.trim() || undefined,
        ubicacion: form.ubicacion.trim() || undefined,
      });
      avisarCambioEquipos();
      showAlert('Equipo registrado', `El equipo "${form.nombre}" fue registrado y vinculado correctamente.`, [
        { text: 'OK', onPress: () => volver(navigate) },
      ]);
    } catch (err) {
      showAlert('Error', mensajeDeError(err, 'No se pudo registrar el equipo. Verificá el código.'));
    } finally {
      setCargando(false);
    }
  }

  return (
    <Desplazable estilo={s.container} estiloContenido={s.scroll}>
      <span style={e(s.descripcion)}>Ingresá los datos del nuevo equipo Centinela para vincularlo a tu cuenta.</span>

      <div style={e(s.formulario)}>
        <div style={e(s.campo)}>
          <span style={e(s.label)}>Código de alta o del equipo <span style={e(s.requerido)}>*</span></span>
          <span style={e(s.labelSub)}>
            El código de alta de la tarjeta que viene en la caja (por ejemplo 9C8B-K7XQ-M2PD). En equipos
            anteriores, el código impreso en el dispositivo.
          </span>
          <Campo estilo={[s.input, !!errores.id && s.inputError]} placeholder="Ej: 9C8B-K7XQ-M2PD" valor={form.id} onCambio={(t) => setField('id', t)} autoCapitalize="characters" />
          {errores.id ? <span style={e(s.errorText)}>{errores.id}</span> : null}
          {!errores.id && conCodigoAlta ? <span style={e(s.ok)}>Código de alta de la tarjeta</span> : null}
        </div>

        <div style={e(s.campo)}>
          <span style={e(s.label)}>Nombre <span style={e(s.requerido)}>*</span></span>
          <span style={e(s.labelSub)}>Nombre descriptivo para identificar el equipo</span>
          <Campo estilo={[s.input, !!errores.nombre && s.inputError]} placeholder="Ej: Cámara frigorífica principal" valor={form.nombre} onCambio={(t) => setField('nombre', t)} />
          {errores.nombre ? <span style={e(s.errorText)}>{errores.nombre}</span> : null}
        </div>

        <div style={e(s.campo)}>
          <span style={e(s.label)}>Descripción</span>
          <Campo estilo={[s.input, s.inputMultiline]} placeholder="Descripción opcional del equipo..." valor={form.descripcion} onCambio={(t) => setField('descripcion', t)} multilinea lineas={3} />
        </div>

        <div style={e(s.campo)}>
          <span style={e(s.label)}>Ubicación</span>
          <span style={e(s.labelSub)}>Dirección o descripción del lugar donde está instalado</span>
          <Campo estilo={s.input} placeholder="Ej: Depósito planta baja, sector B" valor={form.ubicacion} onCambio={(t) => setField('ubicacion', t)} />
        </div>
      </div>

      <Ayuda>
        Una vez agregado el equipo, podrás configurar los rangos de temperatura,
        alertas y otros parámetros desde la pantalla de configuración.
      </Ayuda>

      <div style={e(s.botones)}>
        <Boton icono="mas" onPress={handleAgregar} cargando={cargando}>Agregar equipo</Boton>
        <Boton variante="secundario" onPress={() => volver(navigate)}>Cancelar</Boton>
      </div>

      <div style={{ height: Spacing.xxl }} />
    </Desplazable>
  );
}

const s: Record<string, Estilo> = {
  container: { flex: 1, backgroundColor: C.background },
  scroll: { padding: Spacing.md, paddingTop: 0, maxWidth: 600, width: '100%', alignSelf: 'center' },
  descripcion: { color: C.textSub, fontSize: FontSizes.sm, lineHeight: 20, marginBottom: Spacing.md, paddingHorizontal: 4 },
  formulario: { ...tarjeta, padding: Spacing.md, marginBottom: Spacing.md },
  campo: { marginBottom: Spacing.md },
  label: { color: C.text, fontSize: FontSizes.sm, fontWeight: FontWeights.medium, marginBottom: 4 },
  labelSub: { color: C.textSub, fontSize: FontSizes.xs, marginBottom: 8, lineHeight: 17 },
  requerido: { color: C.rojo },
  input: { ...campoTexto },
  inputError: { borderColor: C.rojo },
  inputMultiline: { height: 88, verticalAlign: 'top' },
  errorText: { color: C.rojo, fontSize: FontSizes.xs, marginTop: Spacing.xs },
  ok: { color: C.textSub, fontSize: FontSizes.xs, marginTop: Spacing.xs },
  botones: { gap: Spacing.sm },
};
