-- =============================================================================
-- 0107_planeacion_local.sql   (requiere 0059)
-- PLANEACION DE COMPRAS: TERCERA CLASIFICACION "RECURRENTE LOCAL"
--  * Ahora hay 3 grupos de proveedores: socios estrategicos asiaticos, americanos y recurrentes locales.
--  * MSC y AMBIDERM pasan a recurrentes locales. Se planean igual que los americanos (entrega corta,
--    pueden llegar por partes, tope por OC).
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.plan_proveedores drop constraint if exists plan_proveedores_origen_check;
alter table public.plan_proveedores add constraint plan_proveedores_origen_check check (origen in ('china', 'usa', 'local'));
update public.plan_proveedores set origen = 'local' where upper(trim(nombre)) in ('MSC', 'AMBIDERM');

commit;
