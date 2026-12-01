-- =============================================================================
-- IDENTIFICAR 3 PAGOS DE ALEJANDRA MERAZ QUE YA ESTABAN ENTREGADOS (COMO ANTES DEL PORTAL)
--  * $10,300.80 del 27 nov -> PMC98   * $18,444.00 del 27 nov -> PMC113   * $870.00 del 23 nov -> F11466
--  * Cada pago queda "Identificado antes del portal" a nombre de Alejandra Meraz con su factura:
--      - la factura queda pagada con la fecha del abono (si ya tiene su comision);
--      - en Recepcion de facturas queda entregada y RECIBIDA;
--      - se quita el aviso al vendedor y de la pantalla de metas.
--  * Si alguna ya estaba identificada, no se toca. Al final muestra como quedo cada una.
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
begin;

do $$
declare x record; m public.conciliacion_movimientos; v_alej text; v_por uuid;
begin
  select nombre into v_alej from public.profiles where upper(nombre) like '%ALEJANDRA%MERAZ%' and activo limit 1;
  for x in select * from (values (10300.80, 'PMC98'), (18444.00, 'PMC113'), (870.00, 'F11466')) as t(monto, folio) loop
    select * into m from public.conciliacion_movimientos c
     where c.monto = x.monto and upper(c.descripcion) like '%' || x.folio
       and c.tomado_por is null and not coalesce(c.previo, false)
     order by c.fecha desc limit 1;
    if m.id is null then raise notice '% de %: no esta pendiente (ya identificado o no encontrado)', x.folio, x.monto; continue; end if;
    perform public.conciliacion_previo_aplicar(m.id, array[x.folio], 'Pago y factura ya entregados (identificado a mano)', v_alej, null);
    select previo_por into v_por from public.conciliacion_movimientos where id = m.id;
    perform public.conciliacion_previo_recepcion(m.id, v_por);
  end loop;
end $$;

commit;

-- Resultado
select to_char(m.fecha, 'DD/MM') as fecha_pago, m.monto, m.tomado_nombre, m.tomado_para, f.folio,
       v.porcentaje_cobrado as cobrado,
       case when v.id is null then 'FACTURA NO ENCONTRADA EN EL PORTAL'
            when v.porcentaje_cobrado < 100 then 'LIGADA, pero no pagada: le falta la comision a algun articulo'
            else 'PAGADA' end as factura,
       (select r.estado from public.factura_recepcion r where r.venta_id = v.id and r.estado <> 'rechazada' limit 1) as recepcion
  from public.conciliacion_movimientos m
  join public.conciliacion_facturas f on f.movimiento_id = m.id
  left join public.ventas v on v.id = f.venta_id
 where (m.monto, f.folio) in ((10300.80, 'PMC98'), (18444.00, 'PMC113'), (870.00, 'F11466'));
