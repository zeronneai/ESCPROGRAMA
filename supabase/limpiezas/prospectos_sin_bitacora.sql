-- =============================================================================
-- PROSPECTOS QUE UN VENDEDOR DIO DE ALTA PERO NO LE SALEN EN SU PROSPECCION (SIN RENGLON EN LA BITACORA)
--  * Le crea a cada vendedor su renglon (En proceso) para los prospectos que el mismo dio de alta y que no
--    estan en NINGUNA bitacora (si ya los tiene otro vendedor, no se tocan).
--  * Solo prospectos activos dados de alta por un vendedor o la jefa de ventas que siguen activos.
--  * No duplica: se puede volver a correr. Al final muestra la lista de los que se agregaron.
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
with faltan as (
  select c.id as customer_id, c.created_by as vendedor_id, c.created_at
    from public.customers c
    join public.profiles p on p.id = c.created_by
   where c.tipo = 'prospecto' and c.activo and c.parent_id is null
     and p.rol in ('vendedor', 'jefe_ventas') and p.activo
     and not exists (select 1 from public.bitacora b where b.customer_id = c.id)
), nuevos as (
  insert into public.bitacora (customer_id, vendedor_id, created_by, origen, comentarios)
  select f.customer_id, f.vendedor_id, f.vendedor_id, 'vendedor',
         'Prospecto dado de alta el ' || to_char(f.created_at at time zone 'America/Chihuahua', 'DD/MM/YY') || '; su renglón de prospección se creó después.'
    from faltan f
  returning customer_id, vendedor_id
)
select p.nombre as vendedor, c.nombre as prospecto, to_char(c.created_at at time zone 'America/Chihuahua', 'DD/MM/YY') as dado_de_alta
  from nuevos n
  join public.customers c on c.id = n.customer_id
  join public.profiles p on p.id = n.vendedor_id
 order by 1, 3, 2;
