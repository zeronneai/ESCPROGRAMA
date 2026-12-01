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

-- 1) Las facturas en revision de Alejandra que estan en el cuaderno quedan recibidas.
with cuaderno(folio) as (values
  -- Hoja 1
  ('F10993'), ('PMC147'), ('PMC1'), ('PMC34'), ('PMC33'), ('PMC51'), ('PMC29'), ('PMC31'), ('PMC4'), ('5514'), ('FP5514'),
  ('PMC87'), ('PMC84'), ('PMC91'), ('PMC102'), ('PMC99'), ('FP5746'), ('F11466'), ('PMC138'), ('PMC140'), ('PMC133'),
  ('FP5744'), ('PMC75'), ('PMC61'), ('PMC107'), ('FP5705'), ('FP5720'), ('FP5619'), ('FP5646'), ('PMC79'),
  -- Hoja 2
  ('5747'), ('FP5747'), ('PMC135'), ('PMC139'), ('PMC90'), ('PMC113'), ('FP5803'), ('PMC188'), ('PMC88'), ('PMC132')
)
update public.factura_recepcion r
   set estado = 'recibida', revisado_at = now(), motivo = 'Entregada antes del portal (cuaderno de finanzas)'
  from public.ventas v, public.profiles p
 where v.id = r.venta_id and p.id = r.vendedor_id
   and r.estado = 'por_revisar'
   and upper(p.nombre) like '%ALEJANDRA%MERAZ%'
   and public.folio_norm(v.factura) in (select public.folio_norm(folio) from cuaderno);

-- 2) Sus entregas quedan revisadas si ya no les queda nada en revision.
update public.factura_entregas e
   set estado = 'revisada', revisada_at = coalesce(e.revisada_at, now())
 where e.estado = 'por_revisar'
   and exists (select 1 from public.factura_recepcion x where x.entrega_id = e.id and x.motivo = 'Entregada antes del portal (cuaderno de finanzas)')
   and not exists (select 1 from public.factura_recepcion x where x.entrega_id = e.id and x.estado = 'por_revisar');

-- 3) Anotacion en cada entrega (una sola vez).
insert into public.factura_entrega_notas (entrega_id, texto, autor_nombre)
select distinct x.entrega_id, 'Facturas recibidas antes del portal: ya estaban entregadas en el cuaderno de finanzas (noviembre 2026).', 'Sistema'
  from public.factura_recepcion x
 where x.motivo = 'Entregada antes del portal (cuaderno de finanzas)'
   and not exists (select 1 from public.factura_entrega_notas n where n.entrega_id = x.entrega_id and n.autor_nombre = 'Sistema' and n.texto like 'Facturas recibidas antes del portal%');

commit;

-- Resultado: lo que se recibio y lo que sigue en revision de Alejandra.
select case when r.estado = 'recibida' then 'RECIBIDA (cuaderno)' else 'SIGUE EN REVISION' end as resultado,
       e.folio as entrega, v.factura, v.monto as total_con_iva, v.fecha as fecha_factura
  from public.factura_recepcion r
  join public.factura_entregas e on e.id = r.entrega_id
  join public.ventas v on v.id = r.venta_id
  join public.profiles p on p.id = r.vendedor_id
 where upper(p.nombre) like '%ALEJANDRA%MERAZ%'
   and (r.motivo = 'Entregada antes del portal (cuaderno de finanzas)' or r.estado = 'por_revisar')
 order by 1, v.factura;
