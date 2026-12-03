-- =============================================================================
-- GRUPO TREJO: QUE LE SALGA A BERENICE EN PROSPECCION (EN PROCESO)
--  * Lo dio de alta el 03/12 pero no quedo su renglon en la bitacora. Esto se lo crea, a su nombre.
--  * No lo duplica si ya tiene uno. Al final muestra como quedo.
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
insert into public.bitacora (customer_id, vendedor_id, created_by, origen, comentarios)
select c.id, p.id, p.id, 'vendedor', 'Prospecto dado de alta el 03/12; su renglón de prospección se creó después.'
  from public.customers c
  join public.profiles p on upper(p.nombre) like '%BERENICE%'
 where upper(trim(c.nombre)) = 'GRUPO TREJO'
   and not exists (select 1 from public.bitacora b where b.customer_id = c.id and b.vendedor_id = p.id and b.archived_at is null);

select c.nombre, p.nombre as vendedora, b.resultado, to_char(b.created_at at time zone 'America/Chihuahua', 'DD/MM HH24:MI') as creado
  from public.bitacora b join public.customers c on c.id = b.customer_id join public.profiles p on p.id = b.vendedor_id
 where upper(trim(c.nombre)) = 'GRUPO TREJO';
