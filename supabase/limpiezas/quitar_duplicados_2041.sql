-- =============================================================================
-- QUITAR DE LA CUENTA ···2041 LOS PAGOS SUBIDOS HOY QUE ESTAN REPETIDOS EN LA ···9059
--  * El anterior solo quitaba la ULTIMA subida de hoy; si subiste varias veces, el error quedo en otra.
--  * Este quita de ···2041 todo pago subido HOY que tiene su gemelo en ···9059 (misma fecha, monto y descripcion),
--    de cualquier subida de hoy. No toca nada de ···9059 ni pagos de ···2041 de otros dias.
--  * Si alguno ya lo identificaron, NO se borra (sale como "SE QUEDO").
--  * Las subidas de hoy en ···2041 que se queden sin pagos se borran: la cuenta vuelve a salir como "Falta".
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
with hoy as (
  select c.id from public.conciliaciones c
   where c.cuenta like '%2041'
     and (c.created_at at time zone 'America/Chihuahua')::date = (now() at time zone 'America/Chihuahua')::date
), res as (
  select m.id, m.conciliacion_id, m.fecha, m.monto, m.descripcion,
         case when m.tomado_por is not null or m.previo or exists (select 1 from public.conciliacion_facturas f where f.movimiento_id = m.id)
              then 'SE QUEDO (ya lo identificaron: dime y lo revisamos)' else 'QUITADO' end as resultado
    from public.conciliacion_movimientos m
   where m.conciliacion_id in (select id from hoy)
     and exists (select 1 from public.conciliacion_movimientos o
                  where o.cuenta like '%9059' and o.fecha = m.fecha and o.monto = m.monto
                    and lower(trim(o.descripcion)) = lower(trim(m.descripcion)))
), borrados as (
  delete from public.conciliacion_movimientos m
   where m.id in (select id from res where resultado = 'QUITADO')
  returning m.conciliacion_id
), subidas as (
  -- Subidas de hoy en 2041 que se quedan sin pagos.
  delete from public.conciliaciones c
   where c.id in (select id from hoy)
     and not exists (select 1 from public.conciliacion_movimientos m
                      where m.conciliacion_id = c.id and m.id not in (select id from res where resultado = 'QUITADO'))
  returning c.id
)
select r.resultado, r.fecha, r.monto, left(r.descripcion, 50) as descripcion,
       (select count(*) from borrados) as total_quitados,
       (select count(*) from subidas) as subidas_borradas,
       (select count(*) from public.conciliacion_movimientos m where m.conciliacion_id in (select id from hoy)) - (select count(*) from borrados) as quedan_hoy_en_2041
  from res r
 order by r.resultado desc, r.fecha, r.monto;
