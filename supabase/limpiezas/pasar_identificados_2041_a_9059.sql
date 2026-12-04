-- =============================================================================
-- LOS 2 PAGOS REPETIDOS QUE YA ESTABAN IDENTIFICADOS EN ···2041: PASAR LA IDENTIFICACION A SU GEMELO EN ···9059
--  * Lo que el vendedor ya hizo (quien lo tomo, sus facturas, si marco pagada) se pasa al pago de ···9059
--    y se borra la copia de ···2041. Las facturas siguen igual de pagadas: no se pierde nada.
--  * Solo pagos subidos HOY a ···2041 que tienen gemelo en ···9059 (misma fecha, monto y descripcion).
--  * Si el gemelo de ···9059 tambien ya estaba identificado, no se toca (sale en la lista para revisarlo).
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
do $$
declare m record; t record; n int := 0;
begin
  perform set_config('esc.previo', 'on', true);
  for m in
    select x.* from public.conciliacion_movimientos x
      join public.conciliaciones c on c.id = x.conciliacion_id
     where x.cuenta like '%2041'
       and (c.created_at at time zone 'America/Chihuahua')::date = (now() at time zone 'America/Chihuahua')::date
       and exists (select 1 from public.conciliacion_movimientos o where o.cuenta like '%9059' and o.fecha = x.fecha and o.monto = x.monto and lower(trim(o.descripcion)) = lower(trim(x.descripcion)))
  loop
    select o.* into t from public.conciliacion_movimientos o
     where o.cuenta like '%9059' and o.fecha = m.fecha and o.monto = m.monto and lower(trim(o.descripcion)) = lower(trim(m.descripcion))
       and o.tomado_por is null and not o.previo
       and not exists (select 1 from public.conciliacion_facturas f where f.movimiento_id = o.id)
     order by o.created_at limit 1;
    if t.id is null then
      raise notice 'No se movio % del %: su gemelo en 9059 ya esta identificado', m.monto, m.fecha;
      continue;
    end if;
    update public.conciliacion_movimientos
       set tomado_por = m.tomado_por, tomado_nombre = m.tomado_nombre, tomado_at = m.tomado_at, tomado_para = m.tomado_para,
           vendedor_id = m.vendedor_id, tardio = m.tardio, previo = m.previo, previo_nota = m.previo_nota, previo_por = m.previo_por,
           previo_at = m.previo_at, asignado_a = m.asignado_a, asignado_por = m.asignado_por, asignado_at = m.asignado_at
     where id = t.id;
    update public.conciliacion_facturas set movimiento_id = t.id where movimiento_id = m.id;
    delete from public.conciliacion_movimientos where id = m.id;
    n := n + 1;
  end loop;
  perform set_config('esc.previo', 'off', true);
  raise notice '% pago(s) pasados a 9059', n;
end $$;

-- Como quedo: los pagos de ···9059 con esos montos y quien los identifico, y lo que queda hoy en ···2041.
select '9059' as cuenta, m.fecha, m.monto, left(m.descripcion, 40) as descripcion,
       coalesce(m.tomado_nombre, 'sin identificar') as identificado_por,
       coalesce((select string_agg(f.folio, ', ') from public.conciliacion_facturas f where f.movimiento_id = m.id), '') as facturas
  from public.conciliacion_movimientos m
 where m.cuenta like '%9059' and m.monto in (5382.40, 6559.80) and m.fecha = date '2026-12-03'
union all
select '2041 (subido hoy)', m.fecha, m.monto, left(m.descripcion, 40), coalesce(m.tomado_nombre, 'sin identificar'), ''
  from public.conciliacion_movimientos m join public.conciliaciones c on c.id = m.conciliacion_id
 where m.cuenta like '%2041' and (c.created_at at time zone 'America/Chihuahua')::date = (now() at time zone 'America/Chihuahua')::date
order by 1, 2, 3;
