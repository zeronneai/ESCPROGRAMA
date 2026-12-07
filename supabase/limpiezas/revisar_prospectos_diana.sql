-- Revisa por que no le salen sus prospectos a Diana Perez en Prospeccion.
-- Pega y presiona Run. Manda el resultado (JSON) a Claude.
with yo as (
  select id, nombre, rol from public.profiles
   where translate(lower(nombre), 'áéíóú', 'aeiou') like '%diana%' and translate(lower(nombre), 'áéíóú', 'aeiou') like '%perez%'
), clientes as (
  -- Clientes y prospectos que dio de alta en los ultimos 45 dias.
  select c.id, c.nombre, c.tipo, c.activo, c.created_at::date as alta
    from public.customers c join yo on c.created_by = yo.id
   where c.created_at > now() - interval '45 days'
)
select jsonb_pretty(jsonb_build_object(
  'vendedora', (select jsonb_agg(yo) from yo),
  'altas_45_dias', (select count(*) from clientes),
  'altas_sin_renglon_suyo', (
    select coalesce(jsonb_agg(jsonb_build_object('cliente', cl.nombre, 'tipo', cl.tipo, 'alta', cl.alta,
      'renglones_de_otros', (select jsonb_agg(jsonb_build_object('vendedor', coalesce(p.nombre, 'SIN ASIGNAR'), 'resultado', b.resultado, 'archivado', b.archived_at is not null))
                              from public.bitacora b left join public.profiles p on p.id = b.vendedor_id where b.customer_id = cl.id))), '[]'::jsonb)
      from clientes cl
     where not exists (select 1 from public.bitacora b, yo where b.customer_id = cl.id and b.vendedor_id = yo.id and b.resultado = 'abierta' and b.archived_at is null)
  ),
  'renglones_suyos_que_no_se_ven', (
    select coalesce(jsonb_agg(jsonb_build_object('cliente', c.nombre, 'resultado', b.resultado, 'archivado', b.archived_at is not null, 'creado', b.created_at::date)), '[]'::jsonb)
      from public.bitacora b join yo on b.vendedor_id = yo.id join public.customers c on c.id = b.customer_id
     where b.created_at > now() - interval '45 days' and (b.resultado <> 'abierta' or b.archived_at is not null)
  ),
  'renglones_suyos_abiertos_45_dias', (
    select count(*) from public.bitacora b join yo on b.vendedor_id = yo.id
     where b.created_at > now() - interval '45 days' and b.resultado = 'abierta' and b.archived_at is null)
)) as resultado;
