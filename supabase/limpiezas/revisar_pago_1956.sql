-- =============================================================================
-- QUE SE HIZO CON EL PAGO DE $1,956.27 USD DEL 6 DE NOVIEMBRE (ORDEN DE PAGO EXTRANJERO 2005953)
--  * Solo consulta: no cambia nada. Corre todo junto y mandame el resultado (es una sola tabla).
--  * Dice quien lo identifico y cuando, si fue la limpieza del 26 de noviembre, con que facturas
--    quedo ligado y si hay facturas en dolares de ese monto que pudieran ser las suyas.
-- Como usarlo: en fburgos@elsauz.com's Project, pega este archivo en SQL Editor y Run.
-- =============================================================================
with mov as (
  select m.*
    from public.conciliacion_movimientos m
   where m.monto = 1956.27 and m.fecha between date '2026-11-01' and date '2026-11-15'
)
-- 1) El pago
select '1 PAGO' as que,
       m.fecha::text as fecha, m.monto::text || ' ' || m.moneda as monto, m.banco || ' ' || coalesce(m.cuenta, '') as cuenta,
       left(m.descripcion, 90) as detalle,
       'Identificado por: ' || coalesce(m.tomado_nombre, '-') || ' (' || coalesce(pt.nombre, 'nadie') || ', ' || coalesce(pt.rol::text, '-') || ') el ' || coalesce(to_char(m.tomado_at at time zone 'America/Chihuahua', 'DD/MM HH24:MI'), '-') as info,
       'Antes del portal: ' || case when m.previo then 'SI, marcado por ' || coalesce(pp.nombre, '-') || ' el ' || to_char(m.previo_at at time zone 'America/Chihuahua', 'DD/MM HH24:MI') || ' · nota: ' || coalesce(m.previo_nota, '') else 'NO' end as info2,
       case when m.previo and m.tomado_at < m.previo_at - interval '1 minute' then 'Un vendedor ya lo habia identificado ANTES de la limpieza: se respeto su identificacion.'
            when m.previo then 'Nadie lo habia identificado: la limpieza del 26 de nov lo paso a "antes del portal" porque no venia en la lista de pagos pendientes.'
            else '' end as conclusion
  from mov m
  left join public.profiles pt on pt.id = m.tomado_por
  left join public.profiles pp on pp.id = m.previo_por
union all
-- 2) Facturas ligadas a ese pago
select '2 FACTURA LIGADA',
       to_char(f.created_at at time zone 'America/Chihuahua', 'DD/MM HH24:MI'), coalesce(v.monto::text || ' ' || v.moneda, '-'), coalesce(pv.nombre, '-'),
       'Folio ' || f.folio || coalesce(' · cliente ' || c.nombre, '') ,
       'Marco pagada: ' || case when f.marco_pagada then 'si' else 'no' end || ' · abono parcial: ' || case when f.parcial then 'si' else 'no' end || ' · % cobrado hoy: ' || coalesce(v.porcentaje_cobrado::text, '-'),
       'Recepcion: ' || coalesce((select string_agg(r.estado || coalesce(' (' || r.motivo || ')', ''), ', ') from public.factura_recepcion r where r.venta_id = v.id), 'sin entrega'),
       ''
  from mov m
  join public.conciliacion_facturas f on f.movimiento_id = m.id
  left join public.ventas v on v.id = f.venta_id
  left join public.customers c on c.id = v.customer_id
  left join public.profiles pv on pv.id = f.vendedor_id
union all
-- 3) Facturas en dolares de un total parecido (por si es de alguna y no quedo ligada)
select '3 POSIBLE FACTURA',
       v.fecha::text, v.monto::text || ' ' || v.moneda, coalesce(p.nombre, '-'),
       'Folio ' || coalesce(v.factura, '-') || coalesce(' · cliente ' || c.nombre, ''),
       '% cobrado: ' || v.porcentaje_cobrado || coalesce(' · cobrada el ' || v.fecha_cobro::text, ''),
       'Pagos ligados: ' || coalesce((select string_agg(to_char(mm.fecha, 'DD/MM') || ' $' || mm.monto || ' ' || mm.moneda, ', ') from public.conciliacion_facturas ff join public.conciliacion_movimientos mm on mm.id = ff.movimiento_id where ff.venta_id = v.id), 'ninguno'),
       ''
  from public.ventas v
  left join public.profiles p on p.id = v.vendedor_id
  left join public.customers c on c.id = v.customer_id
 where v.cancelada_at is null and v.moneda::text = 'USD' and v.monto between 1900 and 2020
order by 1, 2;
