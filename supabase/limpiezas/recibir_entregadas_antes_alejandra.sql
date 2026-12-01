-- =============================================================================
-- RECIBIR LAS FACTURAS QUE ALEJANDRA MERAZ YA HABIA ENTREGADO (CUADERNO DE FINANZAS, NOV 2026)
--  * Cruza las facturas "en revision" de Alejandra Meraz en Recepcion de facturas con los folios del
--    cuaderno de entregas (las 2 hojas de noviembre). Las que coinciden quedan RECIBIDAS con la nota
--    "Entregada antes del portal (cuaderno de finanzas)".
--  * Solo cambia la Recepcion de facturas: no toca pagos, comisiones, cobranza ni metas.
--  * Las que no estan en el cuaderno se quedan "en revision" para que finanzas las revise normal.
--  * Al final muestra cuales se recibieron y cuales siguen en revision.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create temp table _cuaderno (folio text) on commit drop;
insert into _cuaderno values
  -- Hoja 1
  ('F10993'), ('PMC147'), ('PMC1'), ('PMC34'), ('PMC33'), ('PMC51'), ('PMC29'), ('PMC31'), ('PMC4'), ('5514'), ('FP5514'),
  ('PMC87'), ('PMC84'), ('PMC91'), ('PMC102'), ('PMC99'), ('FP5746'), ('F11466'), ('PMC138'), ('PMC140'), ('PMC133'),
  ('FP5744'), ('PMC75'), ('PMC61'), ('PMC107'), ('FP5705'), ('FP5720'), ('FP5619'), ('FP5646'), ('PMC79'),
  -- Hoja 2
  ('5747'), ('FP5747'), ('PMC135'), ('PMC139'), ('PMC90'), ('PMC113'), ('FP5803'), ('PMC188'), ('PMC88'), ('PMC132');

create temp table _marcadas on commit drop as
select r.id, r.entrega_id
  from public.factura_recepcion r
  join public.ventas v on v.id = r.venta_id
  join public.profiles p on p.id = r.vendedor_id
 where r.estado = 'por_revisar'
   and upper(p.nombre) like '%ALEJANDRA%MERAZ%'
   and public.folio_norm(v.factura) in (select public.folio_norm(folio) from _cuaderno);

update public.factura_recepcion r
   set estado = 'recibida', revisado_at = now(), motivo = 'Entregada antes del portal (cuaderno de finanzas)'
 where r.id in (select id from _marcadas);

-- La entrega queda revisada si ya no le queda nada en revision.
update public.factura_entregas e
   set estado = case when exists (select 1 from public.factura_recepcion x where x.entrega_id = e.id and x.estado = 'por_revisar') then 'por_revisar' else 'revisada' end,
       revisada_at = case when exists (select 1 from public.factura_recepcion x where x.entrega_id = e.id and x.estado = 'por_revisar') then null else now() end
 where e.id in (select entrega_id from _marcadas);

insert into public.factura_entrega_notas (entrega_id, texto, autor_nombre)
select distinct entrega_id, 'Facturas recibidas antes del portal: ya estaban entregadas en el cuaderno de finanzas (noviembre 2026).', 'Sistema'
  from _marcadas;

-- Resultado
select case when r.estado = 'recibida' then 'RECIBIDA (cuaderno)' else 'SIGUE EN REVISION' end as resultado,
       e.folio as entrega, v.factura, v.monto as total_con_iva, v.fecha as fecha_factura
  from public.factura_recepcion r
  join public.factura_entregas e on e.id = r.entrega_id
  join public.ventas v on v.id = r.venta_id
  join public.profiles p on p.id = r.vendedor_id
 where upper(p.nombre) like '%ALEJANDRA%MERAZ%'
   and (r.id in (select id from _marcadas) or r.estado = 'por_revisar')
 order by 1, v.factura;

commit;
