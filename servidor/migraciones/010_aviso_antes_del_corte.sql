-- Aclaración de Eric del 08/12/2026: siempre se avisa antes del corte, con fechas. Además del aviso del día del
-- rechazo, un recordatorio unos días antes del corte (Configuración → Precio y cobro, diasRecordatorioCorte).
ALTER TABLE pedidos ADD COLUMN recordatorio_corte_en timestamptz;

-- Decisión de Eric del 08/12/2026: el corte y el estado son por equipo. Una suscripción cubre los equipos de un pedido
-- (Mercado Pago no prorratea las anuales); quitar uno rige desde la renovación: se marca acá, el monto de la
-- suscripción baja desde el próximo cobro y, al cobrarse, la licencia pasa a baja.
ALTER TABLE licencias ADD COLUMN quitar_al_renovar boolean NOT NULL DEFAULT false;
