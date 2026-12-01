-- Revisa los ultimos pagos identificados y por que una factura no sale en Recepcion de facturas.
-- Como usarlo: pega este archivo COMPLETO en SQL Editor y presiona Run. No cambia nada.
select
  to_char(m.tomado_at at time zone 'America/Chihuahua', 'DD/MM HH24:MI') as identificado,
  m.monto as abono,
  coalesce(m.tomado_para, m.tomado_nombre) as vendedor,
  f.folio,
  case
    when f.venta_id is null then 'NO ESTA EN LA BITACORA: quedo apartado (no se registro como factura de antes de noviembre ni se subio el PDF)'
    when f.parcial then 'ABONO PARCIAL: lleva ' || v.porcentaje_cobrado || '% cobrado; sale en Recepcion cuando se pague completa'
    when v.porcentaje_cobrado < 100 then 'LIGADA PERO NO PAGADA (' || v.porcentaje_cobrado || '%): falta la comision o marcarla pagada'
    when exists (select 1 from public.factura_recepcion r where r.venta_id = v.id and r.estado <> 'rechazada') then 'YA SE ENTREGO EN RECEPCION'
    else 'PAGADA: debe salir en Recepcion para entregar'
  end as estado,
  v.fecha as fecha_factura,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'ventas' and column_name = 'anterior') > 0 as corrio_0108,
  (select count(*) from pg_proc where proname = 'venta_anterior_crear' and pronargs = 4) > 0 as corrio_0108_con_fecha,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'conciliacion_facturas' and column_name = 'abono_pct') > 0 as corrio_0109
from public.conciliacion_movimientos m
join public.conciliacion_facturas f on f.movimiento_id = m.id
left join public.ventas v on v.id = f.venta_id
where m.tomado_at is not null
order by m.tomado_at desc
limit 15;
