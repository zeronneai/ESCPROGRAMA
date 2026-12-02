-- =============================================================================
-- QUITAR DE "POR ENTREGAR" LAS FACTURAS QUE ALEJANDRA MERAZ YA HABIA ENTREGADO (BITACORA FISICA)
--  * Folios (2 dic 2026): FP5803, PMC1, PMC4, PMC31, PMC33, PMC47, PMC51, PMC61, PMC74, PMC138.
--    Ya vienen puestos: no hay que cambiar nada.
--  * Esas facturas quedan RECIBIDAS en Recepcion con la nota "Entregada antes del portal (bitacora
--    fisica)" y dejan de salirle para entregar. No toca pagos, comisiones, cobranza ni metas.
--  * Solo toma las que hoy le salen por entregar; las demas no las toca. Se puede volver a correr.
--  * Al final muestra cuales quedaron recibidas y cuales le siguen saliendo por entregar.
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
begin;

do $$
declare
  -- Folios que ya entrego (bitacora fisica)
  v_folios text[] := array['FP5803', 'PMC1', 'PMC4', 'PMC31', 'PMC33', 'PMC47', 'PMC51', 'PMC61', 'PMC74', 'PMC138'];
  v_vend uuid; v_ent uuid; v_pago uuid; r record; n int := 0;
begin
  select id into v_vend from public.profiles where upper(nombre) like '%ALEJANDRA%MERAZ%' order by created_at limit 1;
  if v_vend is null then raise exception 'No encontre a Alejandra Meraz'; end if;
  for r in
    select v.id, v.monto, v.moneda, coalesce(v.fecha_cobro, v.fecha)::date as fecha
      from public.ventas v
     where v.vendedor_id = v_vend and v.tipo = 'venta' and v.cancelada_at is null and v.factura is not null
       and v.porcentaje_cobrado >= 100 and coalesce(v.monto, 0) > 0
       and public.folio_norm(v.factura) in (select public.folio_norm(x) from unnest(v_folios) x)
       and not exists (select 1 from public.factura_recepcion fr join public.ventas x on x.id = fr.venta_id
                        where fr.estado <> 'rechazada' and public.folio_norm(x.factura) = public.folio_norm(v.factura))
  loop
    if v_ent is null then
      insert into public.factura_entregas (folio, vendedor_id, notas, estado, revisada_at)
      values ('ENT-PREVIO-' || upper(substr(md5(random()::text), 1, 6)), v_vend, 'Facturas entregadas antes del portal (bitacora fisica).', 'revisada', now())
      returning id into v_ent;
      insert into public.factura_entrega_notas (entrega_id, texto, autor_nombre)
      values (v_ent, 'Facturas recibidas antes del portal: ya estaban entregadas en la bitacora fisica.', 'Sistema');
    end if;
    insert into public.cobro_pagos (entrega_id, vendedor_id, fecha, monto, moneda, forma, referencia)
    values (v_ent, v_vend, r.fecha, r.monto, r.moneda, 'otro', 'Entregada antes del portal') returning id into v_pago;
    insert into public.factura_recepcion (entrega_id, pago_id, venta_id, vendedor_id, estado, motivo, revisado_at)
    values (v_ent, v_pago, r.id, v_vend, 'recibida', 'Entregada antes del portal (bitacora fisica)', now());
    n := n + 1;
  end loop;
  raise notice '% factura(s) quedaron recibidas', n;
end $$;

commit;

-- Resultado
select case when r.id is not null then 'RECIBIDA (bitacora fisica)' else 'LE SIGUE SALIENDO POR ENTREGAR' end as resultado,
       v.factura, v.fecha as fecha_factura, v.monto as total_con_iva
  from public.ventas v
  join public.profiles p on p.id = v.vendedor_id
  left join public.factura_recepcion r on r.venta_id = v.id and r.motivo = 'Entregada antes del portal (bitacora fisica)'
 where upper(p.nombre) like '%ALEJANDRA%MERAZ%' and v.tipo = 'venta' and v.cancelada_at is null and v.factura is not null
   and v.porcentaje_cobrado >= 100
   and (r.id is not null or not exists (select 1 from public.factura_recepcion fr join public.ventas x on x.id = fr.venta_id
                                         where fr.estado <> 'rechazada' and public.folio_norm(x.factura) = public.folio_norm(v.factura)))
 order by 1, v.factura;
