-- =============================================================================
-- QUITAR LOS PAGOS DEL ULTIMO ESTADO DE CUENTA SUBIDO HOY A LA CUENTA QUE TERMINA EN 2041 (se subio en la cuenta equivocada)
--  * Solo toca la ULTIMA subida de hoy en esa cuenta. Las subidas anteriores no se tocan.
--  * Si algun vendedor ya identifico uno de esos pagos, ese NO se borra (sale en la lista como "SE QUEDO").
--  * Si se quitan todos, la subida tambien se borra y la cuenta vuelve a salir como "Falta" para subir el bueno.
--  * Al final muestra que se quito y que se quedo. Es una sola instruccion: pegala completa y Run.
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
with ult as (
  select c.id, c.cuenta, c.created_at
    from public.conciliaciones c
   where c.cuenta like '%2041'
     and (c.created_at at time zone 'America/Chihuahua')::date = (now() at time zone 'America/Chihuahua')::date
   order by c.created_at desc
   limit 1
), res as (
  select m.id, m.fecha, m.monto, m.descripcion,
         case when m.tomado_por is not null or m.previo or exists (select 1 from public.conciliacion_facturas f where f.movimiento_id = m.id)
              then 'SE QUEDO (ya lo identificaron: dime y lo revisamos)' else 'QUITADO' end as resultado
    from public.conciliacion_movimientos m
   where m.conciliacion_id in (select id from ult)
), borrados as (
  delete from public.conciliacion_movimientos m
   where m.id in (select id from res where resultado = 'QUITADO')
  returning m.id
), subida as (
  -- La subida se borra si no le queda ningun pago.
  delete from public.conciliaciones c
   where c.id in (select id from ult)
     and not exists (select 1 from res where resultado <> 'QUITADO')
  returning c.id
)
select (select cuenta from ult) as cuenta,
       (select to_char(created_at at time zone 'America/Chihuahua', 'DD/MM HH24:MI') from ult) as subido,
       r.resultado, r.fecha, r.monto, left(r.descripcion, 60) as descripcion,
       (select count(*) from borrados) as total_quitados, (select count(*) from subida) as subida_borrada
  from res r
 order by r.resultado desc, r.fecha, r.monto;
