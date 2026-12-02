-- =============================================================================
-- LO QUE LE SALE A ALEJANDRA MERAZ EN "RECEPCION DE FACTURAS" LISTO PARA ENTREGAR
--  * Solo consulta: no cambia nada.
--  * Son sus facturas cobradas al 100% que todavia no tienen entrega en Recepcion (ni de ella ni de otro
--    vendedor con el mismo folio). Es exactamente la lista que ve en su pantalla.
--  * Comparala con su bitacora fisica y dime (o pon en quitar_entregadas_alejandra.sql) los folios que
--    ya entrego.
-- Como usarlo: en fburgos@elsauz.com's Project, pega este archivo en SQL Editor y Run.
-- =============================================================================
select v.factura as folio,
       case when v.anterior then 'antes de nov.' else '' end as tipo,
       v.fecha as fecha_factura,
       v.fecha_cobro as cobrada_el,
       v.monto as total_con_iva,
       v.moneda,
       case when v.anterior then '' else coalesce(c.nombre, '') end as cliente,
       coalesce((select string_agg(distinct to_char(m.fecha, 'DD/MM') || ' $' || m.monto || case when m.previo then ' (antes del portal)' else '' end, ' | ')
                   from public.conciliacion_facturas f join public.conciliacion_movimientos m on m.id = f.movimiento_id
                  where f.venta_id = v.id), 'marcada cobrada a mano en la bitacora') as pago_identificado,
       case when exists (select 1 from public.factura_recepcion r where r.venta_id = v.id and r.estado = 'rechazada') then 'rechazada antes' else '' end as nota
  from public.ventas v
  join public.profiles p on p.id = v.vendedor_id
  left join public.customers c on c.id = v.customer_id
 where upper(p.nombre) like '%ALEJANDRA%MERAZ%'
   and v.tipo = 'venta' and v.cancelada_at is null and v.factura is not null
   and v.porcentaje_cobrado >= 100
   and not exists (select 1 from public.factura_recepcion r join public.ventas x on x.id = r.venta_id
                    where r.estado <> 'rechazada' and public.folio_norm(x.factura) = public.folio_norm(v.factura))
 order by v.fecha, v.factura;
