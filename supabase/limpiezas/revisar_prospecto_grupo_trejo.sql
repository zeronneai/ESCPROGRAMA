-- =============================================================================
-- PROSPECTO "GRUPO TREJO": EXISTE, QUIEN LO DIO DE ALTA Y SI ESTA EN LA BITACORA DE BERENICE
--  * Solo consulta: no cambia nada. Mandame captura del resultado.
-- Como usarlo: en fburgos@elsauz.com's Project, pega este archivo en SQL Editor y Run.
-- =============================================================================
select 'CLIENTE' as que, c.nombre, c.tipo::text as tipo, case when c.activo then 'activo' else 'INACTIVO (no sale en el buscador)' end as estado,
       coalesce(p.nombre, '-') as dado_de_alta_por, to_char(c.created_at at time zone 'America/Chihuahua', 'DD/MM/YY HH24:MI') as cuando,
       coalesce(c.contacto_nombre, '') || coalesce(' · ' || c.contacto_telefono, '') as contacto,
       (select count(*) from public.bitacora b where b.customer_id = c.id and b.archived_at is null)::text || ' renglon(es) en bitacoras' as bitacora
  from public.customers c
  left join public.profiles p on p.id = c.created_by
 where lower(c.nombre) like '%trejo%' or lower(coalesce(c.razon_social, '')) like '%trejo%'
union all
select 'BITACORA', c.nombre, b.resultado::text, case when b.archived_at is not null then 'ARCHIVADO' else 'visible' end,
       coalesce(pv.nombre, 'sin vendedor'), to_char(b.created_at at time zone 'America/Chihuahua', 'DD/MM/YY HH24:MI'),
       left(coalesce(b.necesidad, b.comentarios, ''), 60), ''
  from public.bitacora b
  join public.customers c on c.id = b.customer_id
  left join public.profiles pv on pv.id = b.vendedor_id
 where lower(c.nombre) like '%trejo%' or lower(coalesce(c.razon_social, '')) like '%trejo%'
order by 1 desc, 6;
