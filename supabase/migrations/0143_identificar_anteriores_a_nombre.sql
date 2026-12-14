-- 0143_identificar_anteriores_a_nombre.sql   (requiere 0108 y 0124)
-- Facturas de antes de noviembre al identificar un pago a nombre de un vendedor (jefa de ventas, gerente, CEO).
--  * venta_anterior_crear acepta p_vendedor: la jefa o la gerente registran la factura anterior en la bitacora
--    de ese vendedor (antes solo el propio vendedor podia).
--  * conciliacion_completar_anterior: una factura que quedo "no esta en la bitacora" en un pago ya identificado
--    se completa con su fecha y total neto. Queda pagada (o como abono) y se puede entregar en Recepcion.
begin;

drop function if exists public.venta_anterior_crear(text, numeric, public.currency, date);
create or replace function public.venta_anterior_crear(p_folio text, p_total numeric, p_moneda public.currency default 'MXN', p_fecha date default null, p_vendedor uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_cli uuid; v_folio text := upper(trim(coalesce(p_folio, ''))); v_otro text; v_vend uuid := coalesce(p_vendedor, auth.uid());
begin
  if v_vend = auth.uid() then
    if not public.is_seller() then raise exception 'Solo los vendedores' using errcode = '42501'; end if;
  else
    if not (public.is_sales_manager() or public.is_gerente()) then raise exception 'No autorizado' using errcode = '42501'; end if;
    if not exists (select 1 from public.profiles where id = v_vend and rol in ('vendedor', 'jefe_ventas')) then raise exception 'Vendedor no valido'; end if;
  end if;
  if length(v_folio) < 2 or length(v_folio) > 40 then raise exception 'Folio invalido'; end if;
  if p_fecha is not null and (p_fecha >= date '2026-11-01' or p_fecha < date '2015-01-01') then raise exception 'La fecha de la factura % debe ser de antes de noviembre 2026', v_folio; end if;
  if coalesce(p_total, 0) <= 0 or p_total > 999999999 then raise exception 'Pon el total neto de la factura %', v_folio; end if;
  select id into v_id from public.ventas
   where vendedor_id = v_vend and tipo = 'venta' and cancelada_at is null and public.folio_norm(factura) = public.folio_norm(v_folio)
   order by created_at desc limit 1;
  if v_id is not null then return v_id; end if;
  select p.nombre into v_otro from public.ventas v join public.profiles p on p.id = v.vendedor_id
   where v.tipo = 'venta' and v.cancelada_at is null and public.folio_norm(v.factura) = public.folio_norm(v_folio) limit 1;
  if v_otro is not null then raise exception 'La factura % ya esta en el portal a nombre de %', v_folio, v_otro; end if;
  select id into v_cli from public.customers where lower(nombre) = lower('FACTURA ANTERIOR A NOVIEMBRE (SIN CLIENTE)');
  -- El trigger de ventas pone al vendedor que hace la captura; asi queda a nombre del vendedor elegido.
  perform set_config('esc.venta_por', v_vend::text, true);
  insert into public.ventas (vendedor_id, customer_id, fecha, factura, monto, subtotal, moneda, origen, anterior, comentarios)
  values (v_vend, v_cli, coalesce(p_fecha, date '2026-10-31'), v_folio, p_total, round(p_total / 1.16, 2), p_moneda, 'vendedor', true,
          'Factura anterior a noviembre: se capturo solo con folio y total neto (' || p_total || ' con IVA) al identificar un pago.')
  returning id into v_id;
  perform set_config('esc.venta_por', '', true);
  return v_id;
end $$;
revoke all on function public.venta_anterior_crear(text, numeric, public.currency, date, uuid) from public, anon;
grant execute on function public.venta_anterior_crear(text, numeric, public.currency, date, uuid) to authenticated;

create or replace function public.conciliacion_completar_anterior(p_fila uuid, p_total numeric, p_fecha date, p_abono boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare cf public.conciliacion_facturas; mv public.conciliacion_movimientos; v_venta uuid; v_res text;
begin
  select * into cf from public.conciliacion_facturas where id = p_fila for update;
  if cf.id is null then raise exception 'Factura no encontrada'; end if;
  if not (cf.vendedor_id = auth.uid() or public.is_sales_manager() or public.is_gerente()) then raise exception 'No autorizado' using errcode = '42501'; end if;
  if cf.venta_id is not null then raise exception 'Esa factura ya esta ligada'; end if;
  if cf.vendedor_id is null then raise exception 'Este pago es de alguien sin usuario en el portal: no lleva bitacora'; end if;
  if p_fecha is null then raise exception 'Pon la fecha de la factura %', cf.folio; end if;
  select * into mv from public.conciliacion_movimientos where id = cf.movimiento_id;
  v_venta := public.venta_anterior_crear(cf.folio, p_total, mv.moneda, p_fecha, cf.vendedor_id);
  if coalesce(p_abono, false) then
    update public.conciliacion_facturas set venta_id = v_venta, parcial = true where id = cf.id;
    return 'parcial';
  end if;
  begin
    v_res := public.conciliacion_aplicar(cf.id, v_venta);
  exception when others then
    update public.conciliacion_facturas set venta_id = v_venta where id = cf.id;
    v_res := 'falta_comision';
  end;
  return v_res;
end $$;
revoke all on function public.conciliacion_completar_anterior(uuid, numeric, date, boolean) from public, anon;
grant execute on function public.conciliacion_completar_anterior(uuid, numeric, date, boolean) to authenticated;

commit;

-- Facturas de pagos ya identificados que se quedaron sin ligar (para completarlas desde Conciliaciones).
select cf.folio, coalesce(p.nombre, m.tomado_para) as vendedor, m.fecha as fecha_pago, m.monto, m.tomado_nombre
  from public.conciliacion_facturas cf
  join public.conciliacion_movimientos m on m.id = cf.movimiento_id
  left join public.profiles p on p.id = cf.vendedor_id
 where cf.venta_id is null and not coalesce(m.previo, false)
 order by m.fecha desc;
