-- =============================================================================
-- QUITAR F11062 Y F11292 DE "POR ENTREGAR" DE LA JEFA DE VENTAS
--  * F11062: ya la entrego Diana Perez. La copia que quedo en la bitacora de la jefa de ventas se cancela
--    (era la misma factura repetida); si esa copia estaba ligada a un pago, el pago pasa a la de Diana.
--  * F11292: se entrego antes del portal. Se liga al pago "Cotizacion 3616" de $40,368.00 (3 nov, ya
--    identificado antes del portal) y queda pagada y RECIBIDA en Recepcion de facturas.
--  * Al final muestra como quedo. Corre antes 0115_factura_entregada_una_vez.sql.
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
begin;

do $$
declare v_buena uuid; v_mov uuid; v_por uuid; n int;
begin
  -- F11062: la que ya se entrego (Diana) se queda; las copias de otros vendedores se cancelan.
  select r.venta_id into v_buena
    from public.factura_recepcion r join public.ventas v on v.id = r.venta_id
   where r.estado <> 'rechazada' and public.folio_norm(v.factura) = 'F11062'
   order by r.created_at limit 1;
  if v_buena is null then
    raise notice 'F11062: no encontre una entrega en Recepcion; no se cambio nada';
  else
    perform set_config('esc.previo', 'on', true);
    update public.conciliacion_facturas f set venta_id = v_buena
      from public.ventas v
     where f.venta_id = v.id and v.id <> v_buena and public.folio_norm(v.factura) = 'F11062';
    perform set_config('esc.previo', 'off', true);
    update public.ventas v
       set cancelada_at = now(),
           comentarios = left(coalesce(v.comentarios || ' | ', '') || 'Cancelada: factura repetida, ya la entrego otro vendedor en Recepcion.', 2000)
     where public.folio_norm(v.factura) = 'F11062' and v.id <> v_buena and v.cancelada_at is null
       and not exists (select 1 from public.factura_recepcion r where r.venta_id = v.id and r.estado <> 'rechazada');
    get diagnostics n = row_count;
    raise notice 'F11062: % copia(s) repetida(s) cancelada(s)', n;
  end if;

  -- F11292: ligar al pago identificado antes del portal y recibirla.
  select id, previo_por into v_mov, v_por from public.conciliacion_movimientos
   where previo and monto = 40368.00 and upper(descripcion) like '%COTIZACION 3616%'
   order by fecha limit 1;
  if v_mov is null then
    raise notice 'F11292: no encontre el pago de $40,368.00 (Cotizacion 3616); no se cambio nada';
  else
    perform set_config('esc.previo', 'on', true);
    insert into public.conciliacion_facturas (movimiento_id, folio, venta_id, vendedor_id, marco_pagada)
    values (v_mov, 'F11292', null, null, false) on conflict (movimiento_id, folio) do nothing;
    perform set_config('esc.previo', 'off', true);
    perform public.conciliacion_previo_recepcion(v_mov, v_por);
  end if;
end $$;

commit;

-- Resultado
select v.factura, p.nombre as vendedor, case when v.cancelada_at is not null then 'CANCELADA (repetida)' else 'activa' end as venta,
       v.porcentaje_cobrado as cobrado,
       coalesce((select r.estado from public.factura_recepcion r where r.venta_id = v.id and r.estado <> 'rechazada' limit 1), 'sin entregar') as recepcion
  from public.ventas v join public.profiles p on p.id = v.vendedor_id
 where public.folio_norm(v.factura) in ('F11062', 'F11292')
 order by v.factura, v.cancelada_at nulls first;
