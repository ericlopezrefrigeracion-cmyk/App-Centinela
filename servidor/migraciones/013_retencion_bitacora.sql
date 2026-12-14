-- Retención de la bitácora configurable (ESTANDARES D2, 08/12/2026): por defecto 2 años (730 días), editable en
-- Configuración → Actividad, con un piso de 365 días que pone la base misma (un superadmin no puede borrar su propio
-- rastro bajando la retención a un día). La bitácora sigue inmutable: solo la limpieza diaria borra lo más viejo.
CREATE FUNCTION bitacora_retencion_dias() RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT GREATEST(365, LEAST(3650, COALESCE((SELECT (valor->>'retencionDias')::integer FROM parametros WHERE clave = 'bitacora'), 730)))
$$;

CREATE OR REPLACE FUNCTION bitacora_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'La bitácora no se puede modificar';
  END IF;
  IF current_setting('centinela.limpiando_bitacora', true) IS DISTINCT FROM 'si' OR OLD.en > now() - make_interval(days => bitacora_retencion_dias()) THEN
    RAISE EXCEPTION 'La bitácora no se puede borrar (solo lo más viejo que la retención)';
  END IF;
  RETURN OLD;
END $$;
