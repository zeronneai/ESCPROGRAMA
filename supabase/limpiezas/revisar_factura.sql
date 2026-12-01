-- Revisa los montos de una factura (con y sin IVA) y como se capturo. No cambia nada.
-- Como usarlo: cambia el folio de abajo (FP5736) por el de la factura, pega COMPLETO en SQL Editor y Run.
select v.factura, v.fecha, v.monto as monto_guardado, v.subtotal as sin_iva, v.subtotal_estimado,
       round(v.monto / nullif(v.subtotal, 0), 4) as monto_entre_subtotal,
       v.porcentaje_cobrado, v.origen, v.anterior, v.factura_path is not null as tiene_pdf, v.xml_path is not null as tiene_xml,
       p.nombre as vendedor,
       (select prosrc like '%v_total := v.monto;%' from pg_proc where proname = 'conciliacion_parcial_trg') as corrio_0110
  from public.ventas v join public.profiles p on p.id = v.vendedor_id
 where public.folio_norm(v.factura) = public.folio_norm('FP5736') and v.cancelada_at is null;
