-- =============================================================================
-- REGRESAR LA(S) CUENTA(S) QUE SE QUITARON DE "ESTADOS DE CUENTA DEL DIA"
--  * "Quitar" solo saca la cuenta de esa lista: NO borra estados de cuenta, pagos ni identificaciones.
--  * Esto vuelve a activar las cuentas quitadas y al final las muestra.
--  * Si alguna se quito a proposito, dime cual y la vuelvo a quitar.
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
update public.conciliacion_cuentas set activo = true where not activo
returning banco, cuenta, coalesce(nombre, '') as nombre, moneda, 'Regresó a la lista' as resultado;
