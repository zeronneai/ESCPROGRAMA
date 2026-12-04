-- =============================================================================
-- QUITAR DE ···2041 EL RESTO DE PAGOS SUBIDOS HOY QUE YA ESTAN EN ···9059 (MISMA FECHA Y MONTO)
--  * Son pagos del PDF de BBVA de hoy que en ···9059 ya estaban de antes con la descripcion larga del formato
--    viejo (por eso el SQL anterior, que tambien comparaba la descripcion, no los reconocio).
--  * Compara solo fecha y monto. Si la copia de ···2041 ya estaba identificada, pasa la identificacion al de ···9059
--    (si ese esta libre) y borra la copia; si no, solo borra la copia.
--  * Las subidas de hoy en ···2041 que se queden sin pagos se borran (la cuenta vuelve a salir como "Falta").
--  * Al final muestra lo que quedo de hoy en ···2041 (deberia quedar vacio).
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
do $$
declare m record; t record; quitados int := 0; movidos int := 0;
begin
  perform set_config('esc.previo', 'on', true);
  for m in
    select x.* from public.conciliacion_movimientos x
      join public.conciliaciones c on c.id = x.conciliacion_id
     where x.cuenta like '%2041'
       and (c.created_at at time zone 'America/Chihuahua')::date = (now() at time zone 'America/Chihuahua')::date
       and exists (select 1 from public.conciliacion_movimientos o where o.cuenta like '%9059' and o.fecha = x.fecha and o.monto = x.monto)
  loop
    if m.tomado_por is not null or m.previo or exists (select 1 from public.conciliacion_facturas f where f.movimiento_id = m.id) then
      select o.* into t from public.conciliacion_movimientos o
       where o.cuenta like '%9059' and o.fecha = m.fecha and o.monto = m.monto
         and o.tomado_por is null and not o.previo
         and not exists (select 1 from public.conciliacion_facturas f where f.movimiento_id = o.id)
       order by o.created_at limit 1;
      if t.id is null then
        raise notice 'Se quedo % del %: ya identificado y su gemelo en 9059 tambien', m.monto, m.fecha;
        continue;
      end if;
      update public.conciliacion_movimientos
         set tomado_por = m.tomado_por, tomado_nombre = m.tomado_nombre, tomado_at = m.tomado_at, tomado_para = m.tomado_para,
             vendedor_id = m.vendedor_id, tardio = m.tardio, previo = m.previo, previo_nota = m.previo_nota, previo_por = m.previo_por,
             previo_at = m.previo_at, asignado_a = m.asignado_a, asignado_por = m.asignado_por, asignado_at = m.asignado_at
       where id = t.id;
      update public.conciliacion_facturas set movimiento_id = t.id where movimiento_id = m.id;
      movidos := movidos + 1;
    end if;
    delete from public.conciliacion_movimientos where id = m.id;
    quitados := quitados + 1;
  end loop;
  -- Subidas de hoy en 2041 sin pagos.
  delete from public.conciliaciones c
   where c.cuenta like '%2041'
     and (c.created_at at time zone 'America/Chihuahua')::date = (now() at time zone 'America/Chihuahua')::date
     and not exists (select 1 from public.conciliacion_movimientos mm where mm.conciliacion_id = c.id);
  perform set_config('esc.previo', 'off', true);
  raise notice '% quitados de 2041 (% con identificacion pasada a 9059)', quitados, movidos;
end $$;

-- Lo que queda de hoy en ···2041 (si sale vacio, ya quedo limpio).
select m.fecha, m.monto, m.descripcion, coalesce(m.tomado_nombre, 'sin identificar') as identificado,
       case when exists (select 1 from public.conciliacion_movimientos o where o.cuenta like '%9059' and o.fecha = m.fecha and o.monto = m.monto) then 'esta en 9059' else 'NO esta en 9059' end as en_9059
  from public.conciliacion_movimientos m join public.conciliaciones c on c.id = m.conciliacion_id
 where m.cuenta like '%2041' and (c.created_at at time zone 'America/Chihuahua')::date = (now() at time zone 'America/Chihuahua')::date
 order by m.fecha, m.monto;
