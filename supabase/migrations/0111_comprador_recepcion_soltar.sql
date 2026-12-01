-- =============================================================================
-- 0111_comprador_recepcion_soltar.sql   (requiere 0070, 0077 y 0085)
-- EL COMPRADOR TAMBIEN REVISA RECEPCION DE FACTURAS Y SUELTA PAGOS
--  * Recepcion de facturas: el comprador la ve como la auxiliar de finanzas (por vendedor) y puede
--    palomear Recibida, rechazar o dejar anotaciones (para limpiar las que ya se habian entregado).
--  * Conciliaciones: el comprador puede soltar un pago mal identificado (igual que finanzas, la jefa o la gerente).
--  * Al soltar un pago, la factura que ESE pago habia marcado pagada vuelve a quedar por cobrar
--    (si todavia no se entrega en Recepcion). Antes se quedaba pagada aunque se soltara el pago.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

drop policy if exists factura_entregas_select on public.factura_entregas;
create policy factura_entregas_select on public.factura_entregas for select to authenticated
  using (vendedor_id = auth.uid() or public.is_finanzas() or public.is_sales_manager() or public.is_gerente() or public.is_buyer());
drop policy if exists cobro_pagos_select on public.cobro_pagos;
create policy cobro_pagos_select on public.cobro_pagos for select to authenticated
  using (vendedor_id = auth.uid() or public.is_finanzas() or public.is_sales_manager() or public.is_gerente() or public.is_buyer());
drop policy if exists factura_recepcion_select on public.factura_recepcion;
create policy factura_recepcion_select on public.factura_recepcion for select to authenticated
  using (vendedor_id = auth.uid() or public.is_finanzas() or public.is_sales_manager() or public.is_gerente() or public.is_buyer());
drop policy if exists factura_entrega_notas_select on public.factura_entrega_notas;
create policy factura_entrega_notas_select on public.factura_entrega_notas for select to authenticated
  using (exists (select 1 from public.factura_entregas e where e.id = entrega_id
                  and (e.vendedor_id = auth.uid() or public.is_finanzas() or public.is_sales_manager() or public.is_gerente() or public.is_buyer())));

-- Lo que finanzas necesita leer de la venta y el cliente al revisar.
create or replace function public.finanzas_puede_ver_venta(p_venta uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (public.is_finanzas() or public.is_buyer()) and exists (select 1 from public.factura_recepcion r where r.venta_id = p_venta);
$$;
create or replace function public.finanzas_puede_ver_cliente(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (public.is_finanzas() or public.is_buyer()) and exists (select 1 from public.ventas v join public.factura_recepcion r on r.venta_id = v.id
                                          where v.customer_id = p_id);
$$;

create or replace function public.finanzas_vendedores() returns table (id uuid, nombre text, por_revisar integer, recibidas integer, rechazadas integer, ultima timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.nombre,
         count(*) filter (where r.estado = 'por_revisar')::int,
         count(*) filter (where r.estado = 'recibida')::int,
         count(*) filter (where r.estado = 'rechazada')::int,
         max(r.created_at)
    from public.profiles p join public.factura_recepcion r on r.vendedor_id = p.id
   where public.is_finanzas() or public.is_sales_manager() or public.is_gerente() or public.is_buyer()
   group by p.id, p.nombre
   order by count(*) filter (where r.estado = 'por_revisar') desc, p.nombre;
$$;
grant execute on function public.finanzas_vendedores() to authenticated;

create or replace function public.factura_revisar(p_id uuid, p_estado text, p_motivo text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r public.factura_recepcion; v_fact text; v_motivo text := nullif(left(trim(coalesce(p_motivo, '')), 500), '');
begin
  if not (public.is_finanzas() or public.is_buyer()) then raise exception 'Solo finanzas revisa las facturas' using errcode = '42501'; end if;
  if p_estado not in ('por_revisar', 'recibida', 'rechazada') then raise exception 'Estado invalido'; end if;
  select * into r from public.factura_recepcion where id = p_id for update;
  if r.id is null then raise exception 'Factura no encontrada'; end if;
  if p_estado = 'rechazada' and v_motivo is null then raise exception 'Escribe por que se rechaza'; end if;
  if r.estado = 'rechazada' and p_estado <> 'rechazada'
     and exists (select 1 from public.factura_recepcion x where x.venta_id = r.venta_id and x.id <> r.id and x.estado <> 'rechazada') then
    raise exception 'Esa factura ya se volvio a entregar en otra entrega';
  end if;
  update public.factura_recepcion
     set estado = p_estado,
         motivo = case when p_estado = 'rechazada' then v_motivo end,
         revisado_por = case when p_estado = 'por_revisar' then null else auth.uid() end,
         revisado_at = case when p_estado = 'por_revisar' then null else now() end
   where id = p_id;
  update public.factura_entregas e
     set estado = case when exists (select 1 from public.factura_recepcion x where x.entrega_id = e.id and x.estado = 'por_revisar') then 'por_revisar' else 'revisada' end,
         revisada_at = case when exists (select 1 from public.factura_recepcion x where x.entrega_id = e.id and x.estado = 'por_revisar') then null else now() end
   where e.id = r.entrega_id;
  if p_estado = 'rechazada' then
    select factura into v_fact from public.ventas where id = r.venta_id;
    perform public.notify_user(r.vendedor_id, 'recepcion_facturas', 'Finanzas rechazo la factura ' || coalesce(v_fact, ''),
      v_motivo, '/vendedor/recepcion-facturas', r.entrega_id);
  end if;
end $$;
revoke all on function public.factura_revisar(uuid, text, text) from public, anon;
grant execute on function public.factura_revisar(uuid, text, text) to authenticated;


create or replace function public.factura_entrega_nota(p_entrega uuid, p_texto text) returns void
language plpgsql security definer set search_path = public as $$
declare e public.factura_entregas; v_txt text := left(trim(coalesce(p_texto, '')), 1000);
begin
  select * into e from public.factura_entregas where id = p_entrega;
  if e.id is null then raise exception 'Entrega no encontrada'; end if;
  if not (public.is_finanzas() or public.is_buyer() or e.vendedor_id = auth.uid()) then raise exception 'No autorizado' using errcode = '42501'; end if;
  if v_txt = '' then raise exception 'Escribe la anotacion'; end if;
  insert into public.factura_entrega_notas (entrega_id, texto, created_by, autor_nombre)
  values (e.id, v_txt, auth.uid(), (select nombre from public.profiles where id = auth.uid()));
  if public.is_finanzas() or public.is_buyer() then
    perform public.notify_user(e.vendedor_id, 'recepcion_facturas', 'Finanzas dejo una nota en la entrega ' || e.folio, v_txt, '/vendedor/recepcion-facturas', e.id);
  else
    perform public.notify_finanzas('Nota del vendedor en la entrega ' || e.folio, v_txt, '/finanzas/recepcion/' || e.vendedor_id, e.id);
  end if;
end $$;
revoke all on function public.factura_entrega_nota(uuid, text) from public, anon;
grant execute on function public.factura_entrega_nota(uuid, text) to authenticated;


-- Soltar un pago: finanzas, la jefa, la gerente, el CEO o el comprador; el vendedor solo si no marco pagada.
create or replace function public.conciliacion_soltar(p_mov uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m public.conciliacion_movimientos; jefes boolean := public.is_finanzas() or public.is_sales_manager() or public.is_gerente() or public.is_buyer();
begin
  select * into m from public.conciliacion_movimientos where id = p_mov for update;
  if m.id is null then raise exception 'Pago no encontrado'; end if;
  if not (jefes or m.tomado_por = auth.uid()) then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not jefes and exists (select 1 from public.conciliacion_facturas where movimiento_id = m.id and marco_pagada) then
    raise exception 'Ya marco una factura como pagada: para soltarlo, pidele a la jefa de ventas, a finanzas o al comprador';
  end if;
  -- La factura que este pago habia marcado pagada vuelve a por cobrar (si no se ha entregado en Recepcion).
  perform set_config('esc.sistema', 'on', true);
  update public.ventas v
     set porcentaje_cobrado = 0, fecha_cobro = null,
         comision_descuento_pct = case when m.tardio then 0 else v.comision_descuento_pct end,
         comision_quincena = case when m.tardio then null else v.comision_quincena end
    from public.conciliacion_facturas f
   where f.movimiento_id = m.id and f.marco_pagada and f.venta_id = v.id and v.fecha_cobro = m.fecha
     and not exists (select 1 from public.factura_recepcion r where r.venta_id = v.id and r.estado <> 'rechazada');
  perform set_config('esc.sistema', 'off', true);
  delete from public.conciliacion_facturas where movimiento_id = m.id;
  update public.conciliacion_movimientos
     set tomado_por = null, tomado_at = null, tomado_nombre = null, tomado_para = null, vendedor_id = null, tardio = false
   where id = m.id;
end $$;

commit;
