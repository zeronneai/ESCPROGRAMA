-- =============================================================================
-- 0124_portal_sencillo.sql   (requiere 0105 y 0112)
-- PORTAL SENCILLO (JOSE ORTIZ)
--  * Un vendedor puede tener el portal "sencillo": solo ve los pagos que la jefa de ventas le avisa que son
--    suyos, pone el folio de la factura (o sube su PDF) y guarda.
--  * Lo prende o apaga el comprador en Usuarios. Jose Ortiz queda con el portal sencillo.
--  * Al identificar, si a la factura le falta la comision no se detiene: queda ligada al pago y la jefa de
--    ventas pone la comision (como cuando ella identifica a nombre de otro).
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.profiles add column if not exists portal_sencillo boolean not null default false;

create or replace function public.perfil_portal_sencillo(p_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_buyer() then raise exception 'Solo el comprador cambia esto' using errcode = '42501'; end if;
  update public.profiles set portal_sencillo = coalesce(p_on, false) where id = p_id;
  if not found then raise exception 'Usuario no encontrado'; end if;
end $$;
revoke all on function public.perfil_portal_sencillo(uuid, boolean) from public, anon;
grant execute on function public.perfil_portal_sencillo(uuid, boolean) to authenticated;

update public.profiles set portal_sencillo = true
 where rol = 'vendedor' and translate(lower(nombre), 'áéíóú', 'aeiou') like '%jose%ortiz%';

create or replace function public.conciliacion_tomar(p_mov uuid, p_folios text[], p_vendedor uuid default null, p_para text default null, p_parciales text[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m public.conciliacion_movimientos; v_folio text; v_venta uuid; v_fila uuid; v_res text; v_out jsonb := '[]'::jsonb; v_n integer := 0;
  v_vend uuid; v_para text := nullif(left(trim(coalesce(p_para, '')), 80), ''); v_ajeno boolean; v_nombre text;
  v_sencillo boolean := coalesce((select portal_sencillo from public.profiles where id = auth.uid()), false);
begin
  v_ajeno := p_vendedor is not null or v_para is not null;
  if v_ajeno then
    if not (public.is_sales_manager() or public.is_gerente()) then
      raise exception 'Solo la jefa de ventas, la gerente o el CEO identifican pagos a nombre de otro' using errcode = '42501';
    end if;
    if p_vendedor is not null then
      if not exists (select 1 from public.profiles where id = p_vendedor and rol in ('vendedor', 'jefe_ventas')) then raise exception 'Vendedor no valido'; end if;
      v_vend := p_vendedor;
      v_para := null;
    end if;
  else
    if not public.is_seller() then raise exception 'Solo los vendedores toman pagos' using errcode = '42501'; end if;
    v_vend := auth.uid();
  end if;

  select * into m from public.conciliacion_movimientos where id = p_mov for update;
  if m.id is null then raise exception 'Pago no encontrado'; end if;
  if m.tomado_por is not null then raise exception 'Este pago ya lo tomo %', coalesce(m.tomado_para, m.tomado_nombre, 'otro vendedor'); end if;

  select nombre into v_nombre from public.profiles where id = v_vend;
  update public.conciliacion_movimientos
     set tomado_por = auth.uid(), tomado_at = now(), vendedor_id = v_vend,
         tomado_nombre = coalesce(v_nombre, v_para), tomado_para = case when v_ajeno then coalesce(v_nombre, v_para) end,
         tardio = public.conciliacion_vencido(created_at)
   where id = m.id
   returning * into m;

  for v_folio in select distinct upper(trim(x)) from unnest(p_folios) x where trim(coalesce(x, '')) <> '' loop
    if length(v_folio) > 40 then raise exception 'Folio invalido'; end if;
    v_n := v_n + 1;
    if v_n > 30 then raise exception 'Demasiadas facturas'; end if;
    v_venta := null;
    if v_vend is not null then
      -- El folio se compara sin espacios ni guiones (FP 5736 = FP-5736 = FP5736).
      select id into v_venta from public.ventas
       where vendedor_id = v_vend and public.folio_norm(factura) = public.folio_norm(v_folio) and tipo = 'venta' and cancelada_at is null
       order by created_at desc limit 1;
    end if;
    insert into public.conciliacion_facturas (movimiento_id, folio, vendedor_id) values (m.id, v_folio, v_vend) returning id into v_fila;
    if v_venta is null then
      v_res := 'pendiente';
    elsif exists (select 1 from unnest(coalesce(p_parciales, '{}')) x where public.folio_norm(x) = public.folio_norm(v_folio)) then
      -- Abono parcial: solo se liga; la factura no queda pagada y no se pide la comision todavia.
      update public.conciliacion_facturas set venta_id = v_venta, parcial = true where id = v_fila;
      v_res := 'parcial';
    elsif v_ajeno or v_sencillo then
      -- A nombre de otro (o portal sencillo): si le falta la comision, queda ligada y se completa despues.
      begin
        v_res := public.conciliacion_aplicar(v_fila, v_venta);
      exception when others then
        update public.conciliacion_facturas set venta_id = v_venta where id = v_fila;
        v_res := 'falta_comision';
      end;
    else
      v_res := public.conciliacion_aplicar(v_fila, v_venta);
    end if;
    v_out := v_out || jsonb_build_object('folio', v_folio, 'estado', v_res, 'tardio', m.tardio);
  end loop;
  if v_n = 0 then raise exception 'Escribe la factura que paga este abono'; end if;
  if v_ajeno and v_vend is not null and v_vend <> auth.uid() then
    perform public.notify_user(v_vend, 'conciliacion', 'Identificaron un pago a tu nombre',
      'Abono de ' || m.monto || ' del ' || to_char(m.fecha, 'DD/MM') || ': ' || array_to_string(p_folios, ', '), '/vendedor/conciliaciones', m.id);
  end if;
  return v_out;
end $$;
revoke all on function public.conciliacion_tomar(uuid, text[], uuid, text, text[]) from public, anon;
grant execute on function public.conciliacion_tomar(uuid, text[], uuid, text, text[]) to authenticated;

commit;
