-- =============================================================================
-- F10907: YA SE ENTREGO A MANO (ANTES DEL PORTAL). QUE YA NO LE SALGA PARA ENTREGAR.
--  * Queda RECIBIDA en Recepcion con la nota "Entregada antes del portal (bitacora fisica)", a nombre del
--    vendedor que la tiene en su bitacora (Ale Rangel). La auxiliar no tiene que marcar nada.
--  * No toca pagos, comisiones, cobranza ni metas. Se puede volver a correr (no la duplica).
--  * Para otra factura: cambia el folio en la linea marcada y vuelve a correrlo.
--  * Al final muestra como quedo.
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
begin;

do $$
declare
  -- Folio(s) que ya se entregaron a mano
  v_folios text[] := array['F10907'];
  v_ent uuid; v_pago uuid; r record; n int := 0; v_vend uuid := null;
begin
  for r in
    select v.id, v.vendedor_id, v.factura, v.monto, v.moneda, coalesce(v.fecha_cobro, v.fecha)::date as fecha
      from public.ventas v
     where v.tipo = 'venta' and v.cancelada_at is null and v.factura is not null
       and v.porcentaje_cobrado >= 100 and coalesce(v.monto, 0) > 0
       and public.folio_norm(v.factura) in (select public.folio_norm(x) from unnest(v_folios) x)
       and not exists (select 1 from public.factura_recepcion fr join public.ventas x on x.id = fr.venta_id
                        where fr.estado <> 'rechazada' and public.folio_norm(x.factura) = public.folio_norm(v.factura))
     order by v.vendedor_id
  loop
    -- Una entrega por vendedor.
    if v_vend is distinct from r.vendedor_id then
      v_vend := r.vendedor_id;
      insert into public.factura_entregas (folio, vendedor_id, notas, estado, revisada_at)
      values ('ENT-PREVIO-' || upper(substr(md5(random()::text), 1, 6)), r.vendedor_id, 'Facturas entregadas antes del portal (bitacora fisica).', 'revisada', now())
      returning id into v_ent;
      insert into public.factura_entrega_notas (entrega_id, texto, autor_nombre)
      values (v_ent, 'Facturas recibidas antes del portal: ya estaban entregadas a mano.', 'Sistema');
    end if;
    insert into public.cobro_pagos (entrega_id, vendedor_id, fecha, monto, moneda, forma, referencia)
    values (v_ent, r.vendedor_id, r.fecha, r.monto, r.moneda, 'otro', 'Entregada antes del portal') returning id into v_pago;
    insert into public.factura_recepcion (entrega_id, pago_id, venta_id, vendedor_id, estado, motivo, revisado_at)
    values (v_ent, v_pago, r.id, r.vendedor_id, 'recibida', 'Entregada antes del portal (bitacora fisica)', now());
    n := n + 1;
  end loop;
  raise notice '% factura(s) quedaron recibidas', n;
end $$;

commit;

-- Como quedo
select v.factura, p.nombre as vendedor, v.monto as total_con_iva, v.moneda, v.porcentaje_cobrado as cobrado_pct,
       coalesce((select string_agg(fr.estado || coalesce(' · ' || fr.motivo, ''), ' | ') from public.factura_recepcion fr where fr.venta_id = v.id), 'SIN RECEPCION') as recepcion,
       case when v.porcentaje_cobrado < 100 then 'OJO: no esta cobrada al 100%, por eso no se marco (dime y la reviso)'
            when exists (select 1 from public.factura_recepcion fr where fr.venta_id = v.id and fr.estado <> 'rechazada') then 'Ya no le sale para entregar'
            else 'Le sigue saliendo' end as resultado
  from public.ventas v
  left join public.profiles p on p.id = v.vendedor_id
 where public.folio_norm(v.factura) in (select public.folio_norm(x) from unnest(array['F10907']) x)
   and v.cancelada_at is null;
