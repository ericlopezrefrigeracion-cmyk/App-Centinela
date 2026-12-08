-- Pedido del coordinador (08/12/2026): que el fin del año sin cargo de los clientes que Telemet ya tenía no corte a
-- nadie sin aviso. Los equipos que ya tienen se suscriben sin envío (un pedido con sus ids de Telemet: las licencias
-- nacen activas con esa serie y el primer período empieza cuando termina el año sin cargo). Y los avisos previos.
ALTER TABLE pedidos ADD COLUMN sin_envio boolean NOT NULL DEFAULT false;
ALTER TABLE pedidos ADD COLUMN equipos_existentes jsonb;
ALTER TABLE licencias DROP CONSTRAINT IF EXISTS licencias_activada_por_check;
ALTER TABLE licencias ADD CONSTRAINT licencias_activada_por_check CHECK (activada_por IN ('manual', 'telemet', 'existente'));
-- El aviso del fin del año sin cargo más cercano que ya salió (días antes: 30, 7, 1…); NULL: ninguno todavía.
ALTER TABLE clientes ADD COLUMN aviso_fin_gratis_dias integer;
