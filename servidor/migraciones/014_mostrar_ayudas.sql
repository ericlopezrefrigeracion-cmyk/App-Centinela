-- Ayudas de cada pantalla del superadmin (ESTANDARES.md D8, como ClimaDesk, Al toque y Ticketya, 10/12/2026): la X de
-- cualquier GuiaAyuda las oculta todas; se vuelven a mostrar desde el pie del menú. Se guarda en la cuenta.
ALTER TABLE usuarios ADD COLUMN mostrar_ayudas boolean NOT NULL DEFAULT true;
