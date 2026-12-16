-- =============================================================================
-- 0144_bitacora_de_apoyo.sql   (requiere 0124 y 0143)
-- BITACORA DE APOYO (ej. Berenice lleva la bitacora de Jose Ortiz)
--  * Un vendedor puede "apoyar" a otro vendedor: sube sus facturas, identifica sus pagos y entrega sus
--    facturas a finanzas, todo a nombre de ese vendedor. No ve nada mas de el (ni sus comisiones ni metas).
--  * Lo asigna el comprador o la jefa de ventas en Usuarios. Ya queda Berenice apoyando a Jose Ortiz.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create table if not exists public.vendedor_apoyos (
  ayudante_id uuid not null references public.profiles(id) on delete cascade,
  vendedor_id uuid not null references public.profiles(id) on delete cascade,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key (ayudante_id, vendedor_id),
  check (ayudante_id <> vendedor_id)
);
alter table public.vendedor_apoyos enable row level security;
drop policy if exists vendedor_apoyos_select on public.vendedor_apoyos;
create policy vendedor_apoyos_select on public.vendedor_apoyos for select to authenticated
  using (ayudante_id = auth.uid() or vendedor_id = auth.uid() or public.is_buyer() or public.is_sales_manager());
grant select on public.vendedor_apoyos to authenticated;

-- ¿El usuario actual lleva la bitacora de p_vendedor?
create or replace function public.apoya_a(p_vendedor uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_vendedor is not null and exists (
    select 1 from public.vendedor_apoyos a join public.profiles p on p.id = a.ayudante_id
     where a.ayudante_id = auth.uid() and a.vendedor_id = p_vendedor and p.activo and p.rol in ('vendedor', 'jefe_ventas'));
$$;
-- El propio vendedor, la jefa de ventas o quien lo apoya.
create or replace function public.puede_por(p_vendedor uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_vendedor = auth.uid() or public.is_sales_manager() or public.apoya_a(p_vendedor);
$$;
revoke all on function public.apoya_a(uuid), public.puede_por(uuid) from public, anon;
grant execute on function public.apoya_a(uuid), public.puede_por(uuid) to authenticated;

-- A quienes apoyo (para el menu).
create or replace function public.mis_apoyos() returns table (id uuid, nombre text)
language sql stable security definer set search_path = public as $$
  select p.id, p.nombre from public.vendedor_apoyos a join public.profiles p on p.id = a.vendedor_id
   where a.ayudante_id = auth.uid() and p.activo order by p.nombre;
$$;
revoke all on function public.mis_apoyos() from public, anon;
grant execute on function public.mis_apoyos() to authenticated;

-- Poner o quitar quien apoya a un vendedor (comprador o jefa de ventas).
create or replace function public.apoyo_poner(p_vendedor uuid, p_ayudante uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_buyer() or public.is_sales_manager()) then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = p_vendedor and rol in ('vendedor', 'jefe_ventas')) then raise exception 'Vendedor no valido'; end if;
  delete from public.vendedor_apoyos where vendedor_id = p_vendedor;
  if p_ayudante is not null then
    if p_ayudante = p_vendedor then raise exception 'Elige a otra persona'; end if;
    if not exists (select 1 from public.profiles where id = p_ayudante and rol in ('vendedor', 'jefe_ventas') and activo) then raise exception 'Esa persona no es vendedor'; end if;
    insert into public.vendedor_apoyos (ayudante_id, vendedor_id, created_by) values (p_ayudante, p_vendedor, auth.uid());
  end if;
end $$;
revoke all on function public.apoyo_poner(uuid, uuid) from public, anon;
grant execute on function public.apoyo_poner(uuid, uuid) to authenticated;

-- conciliacion_ligar_venta (igual que en 0076_conciliaciones.sql, con el permiso nuevo)
create or replace function public.conciliacion_ligar_venta(p_venta uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.ventas; f record; v_out jsonb := '[]'::jsonb; v_res text;
begin
  select * into v from public.ventas where id = p_venta;
  if v.id is null or v.factura is null or v.tipo <> 'venta' or v.cancelada_at is not null then return v_out; end if;
  if not (public.puede_por(v.vendedor_id)) then raise exception 'No autorizado' using errcode = '42501'; end if;
  for f in
    select cf.id, m.fecha from public.conciliacion_facturas cf join public.conciliacion_movimientos m on m.id = cf.movimiento_id
     where cf.venta_id is null and cf.vendedor_id = v.vendedor_id and upper(cf.folio) = upper(trim(v.factura))
  loop
    begin
      v_res := public.conciliacion_aplicar(f.id, v.id);
    exception when others then
      -- Por ejemplo, le falta la comision: queda ligada y se marca pagada desde Conciliaciones.
      update public.conciliacion_facturas set venta_id = v.id where id = f.id;
      v_res := 'falta_comision';
    end;
    v_out := v_out || jsonb_build_object('fecha', f.fecha, 'estado', v_res);
  end loop;
  return v_out;
end $$;

-- venta_tipo_cambio_factura (igual que en 0071_tipo_cambio_ventas.sql, con el permiso nuevo)
create or replace function public.venta_tipo_cambio_factura(p_venta uuid, p_tc numeric) returns void
language plpgsql security definer set search_path = public as $$
declare v public.ventas;
begin
  select * into v from public.ventas where id = p_venta;
  if v.id is null then raise exception 'Venta no encontrada'; end if;
  if not (public.puede_por(v.vendedor_id)) then raise exception 'No autorizado' using errcode = '42501'; end if;
  if v.moneda <> 'USD' then return; end if;
  if p_tc is null or p_tc < 5 or p_tc > 60 then raise exception 'Tipo de cambio invalido'; end if;
  update public.ventas set tipo_cambio = round(p_tc, 4), tipo_cambio_fuente = 'factura' where id = p_venta;
end $$;

-- venta_subtotal_factura (igual que en 0086_metas_vendedor_factura.sql, con el permiso nuevo)
create or replace function public.venta_subtotal_factura(p_venta uuid, p_subtotal numeric) returns void
language plpgsql security definer set search_path = public as $$
declare v public.ventas;
begin
  select * into v from public.ventas where id = p_venta;
  if v.id is null then raise exception 'Venta no encontrada'; end if;
  if not (public.puede_por(v.vendedor_id) or public.is_buyer()) then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_subtotal is null or p_subtotal <= 0 then raise exception 'Subtotal invalido'; end if;
  update public.ventas set subtotal = round(p_subtotal, 2), subtotal_estimado = false where id = p_venta;
end;
$$;

-- venta_vendedor_factura (igual que en 0086_metas_vendedor_factura.sql, con el permiso nuevo)
create or replace function public.venta_vendedor_factura(p_venta uuid, p_nombre text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.ventas;
begin
  select * into v from public.ventas where id = p_venta;
  if v.id is null then raise exception 'Venta no encontrada'; end if;
  if not (public.puede_por(v.vendedor_id) or public.is_buyer()) then raise exception 'No autorizado' using errcode = '42501'; end if;
  update public.ventas set vendedor_factura = nullif(left(trim(coalesce(p_nombre, '')), 150), '') where id = p_venta;
end;
$$;

-- venta_orden_compra (igual que en 0091_orden_compra_factura.sql, con el permiso nuevo)
create or replace function public.venta_orden_compra(p_venta uuid, p_oc text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.ventas;
begin
  select * into v from public.ventas where id = p_venta;
  if v.id is null then raise exception 'Venta no encontrada'; end if;
  if not (public.puede_por(v.vendedor_id) or public.is_buyer()) then raise exception 'No autorizado' using errcode = '42501'; end if;
  update public.ventas set orden_compra = nullif(left(trim(coalesce(p_oc, '')), 40), '') where id = p_venta;
end;
$$;

-- venta_desde_factura_por (igual que en 0065_prospeccion_pausa_jefa_factura.sql, con el permiso nuevo)
create or replace function public.venta_desde_factura_por(p jsonb, p_vendedor uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not (exists (select 1 from public.profiles where id = auth.uid() and rol = 'jefe_ventas') or public.apoya_a(p_vendedor)) then
    raise exception 'Solo la jefa de ventas sube facturas por otro vendedor' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_vendedor and rol in ('vendedor', 'jefe_ventas') and activo) then
    raise exception 'Vendedor no encontrado';
  end if;
  perform set_config('esc.venta_por', p_vendedor::text, true);
  v := public.venta_desde_factura(p);
  perform set_config('esc.venta_por', '', true);
  if p_vendedor <> auth.uid() then
    perform public.notify_user(p_vendedor, 'venta_por_jefa', 'Se registró una venta a tu nombre',
      'Factura ' || upper(trim(p ->> 'folio')) || ' · la subió ' || public.my_name(),
      '/vendedor/bitacora/venta/' || (v ->> 'venta_id'), (v ->> 'venta_id')::uuid);
  end if;
  return v;
end $$;

-- venta_anterior_buscar (igual que en 0132_ligar_facturas_anteriores.sql, con el permiso nuevo)
create or replace function public.venta_anterior_buscar(p_folio text, p_por uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid; v public.ventas;
begin
  if not public.is_seller() then return null; end if;
  v_id := public.venta_anterior_de(case when p_por is not null and (public.has_role('jefe_ventas') or public.apoya_a(p_por)) then p_por else auth.uid() end, p_folio);
  if v_id is null then return null; end if;
  select * into v from public.ventas where id = v_id;
  return jsonb_build_object('id', v.id, 'folio', v.factura, 'monto', v.monto, 'moneda', v.moneda,
    'pagada', v.porcentaje_cobrado >= 100, 'fecha_cobro', v.fecha_cobro);
end $$;

-- venta_anterior_crear (igual que en 0143_identificar_anteriores_a_nombre.sql, con el permiso nuevo)
create or replace function public.venta_anterior_crear(p_folio text, p_total numeric, p_moneda public.currency default 'MXN', p_fecha date default null, p_vendedor uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_cli uuid; v_folio text := upper(trim(coalesce(p_folio, ''))); v_otro text; v_vend uuid := coalesce(p_vendedor, auth.uid());
begin
  if v_vend = auth.uid() then
    if not public.is_seller() then raise exception 'Solo los vendedores' using errcode = '42501'; end if;
  else
    if not (public.is_sales_manager() or public.is_gerente() or public.apoya_a(v_vend)) then raise exception 'No autorizado' using errcode = '42501'; end if;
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

-- conciliacion_completar_anterior (igual que en 0143_identificar_anteriores_a_nombre.sql, con el permiso nuevo)
create or replace function public.conciliacion_completar_anterior(p_fila uuid, p_total numeric, p_fecha date, p_abono boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare cf public.conciliacion_facturas; mv public.conciliacion_movimientos; v_venta uuid; v_res text;
begin
  select * into cf from public.conciliacion_facturas where id = p_fila for update;
  if cf.id is null then raise exception 'Factura no encontrada'; end if;
  if not (public.puede_por(cf.vendedor_id) or public.is_gerente()) then raise exception 'No autorizado' using errcode = '42501'; end if;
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

-- conciliacion_tomar (igual que en 0124_portal_sencillo.sql, con el permiso nuevo)
create or replace function public.conciliacion_tomar(p_mov uuid, p_folios text[], p_vendedor uuid default null, p_para text default null, p_parciales text[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m public.conciliacion_movimientos; v_folio text; v_venta uuid; v_fila uuid; v_res text; v_out jsonb := '[]'::jsonb; v_n integer := 0;
  v_vend uuid; v_para text := nullif(left(trim(coalesce(p_para, '')), 80), ''); v_ajeno boolean; v_nombre text;
  v_sencillo boolean := coalesce((select portal_sencillo from public.profiles where id = auth.uid()), false);
begin
  v_ajeno := p_vendedor is not null or v_para is not null;
  if v_ajeno then
    if not (public.is_sales_manager() or public.is_gerente() or (p_vendedor is not null and public.apoya_a(p_vendedor))) then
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

-- facturas_entregar (igual que en 0070_recepcion_facturas.sql, con el permiso nuevo)
create or replace function public.facturas_entregar(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_ent uuid; v_pago uuid; pg jsonb; vid text; v_n integer := 0; v_folio text; v_vend text;
  v_todas uuid[] := '{}'; v record;
  v_quien uuid := coalesce(nullif(p ->> 'vendedor', '')::uuid, auth.uid());
begin
  if not public.is_seller() then raise exception 'Solo los vendedores entregan facturas' using errcode = '42501'; end if;
  -- Quien apoya a un vendedor (ej. Berenice por Jose Ortiz) entrega sus facturas a su nombre.
  if v_quien <> auth.uid() and not public.apoya_a(v_quien) then raise exception 'No autorizado' using errcode = '42501'; end if;
  if jsonb_typeof(p -> 'pagos') <> 'array' or jsonb_array_length(p -> 'pagos') = 0 then raise exception 'Agrega al menos un pago'; end if;
  for pg in select * from jsonb_array_elements(p -> 'pagos') loop
    if jsonb_typeof(pg -> 'ventas') <> 'array' or jsonb_array_length(pg -> 'ventas') = 0 then
      raise exception 'Cada pago debe cubrir al menos una factura';
    end if;
    if nullif(pg ->> 'fecha', '') is null then raise exception 'Falta la fecha de un pago'; end if;
    if (pg ->> 'fecha')::date > public.local_today() then raise exception 'La fecha de pago no puede ser futura'; end if;
    if coalesce(nullif(pg ->> 'monto', '')::numeric, 0) <= 0 then raise exception 'Falta el monto de un pago'; end if;
    for vid in select jsonb_array_elements_text(pg -> 'ventas') loop
      if vid::uuid = any (v_todas) then raise exception 'Una factura esta en dos pagos'; end if;
      v_todas := v_todas || vid::uuid;
    end loop;
  end loop;

  for v in select s.id, s.factura, s.vendedor_id, s.tipo, s.cancelada_at, s.porcentaje_cobrado
             from public.ventas s where s.id = any (v_todas) loop
    if v.vendedor_id <> v_quien then raise exception 'La factura % no es tuya', coalesce(v.factura, '?'); end if;
    if v.tipo <> 'venta' or v.cancelada_at is not null then raise exception 'La venta % esta cancelada', coalesce(v.factura, '?'); end if;
    if v.porcentaje_cobrado < 100 then raise exception 'La factura % todavia no esta cobrada al 100%%', coalesce(v.factura, '?'); end if;
    if exists (select 1 from public.factura_recepcion r where r.venta_id = v.id and r.estado <> 'rechazada') then
      raise exception 'La factura % ya se entrego', coalesce(v.factura, '?');
    end if;
    v_n := v_n + 1;
  end loop;
  if v_n <> cardinality(v_todas) then raise exception 'Alguna factura no existe'; end if;

  v_folio := 'ENT-' || to_char(public.local_today(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
  insert into public.factura_entregas (folio, vendedor_id, notas)
  values (v_folio, v_quien, nullif(left(trim(coalesce(p ->> 'notas', '')), 1000), ''))
  returning id into v_ent;

  for pg in select * from jsonb_array_elements(p -> 'pagos') loop
    insert into public.cobro_pagos (entrega_id, vendedor_id, fecha, monto, moneda, forma, referencia)
    values (v_ent, v_quien, (pg ->> 'fecha')::date, (pg ->> 'monto')::numeric,
            case when pg ->> 'moneda' = 'USD' then 'USD' else 'MXN' end::public.currency,
            case when pg ->> 'forma' in ('transferencia', 'deposito', 'cheque', 'efectivo', 'otro') then pg ->> 'forma' else 'transferencia' end,
            nullif(left(trim(coalesce(pg ->> 'referencia', '')), 120), ''))
    returning id into v_pago;
    insert into public.factura_recepcion (entrega_id, pago_id, venta_id, vendedor_id)
    select v_ent, v_pago, x::uuid, v_quien from jsonb_array_elements_text(pg -> 'ventas') x;
  end loop;

  select nombre into v_vend from public.profiles where id = v_quien;
  perform public.notify_finanzas('Facturas para recibir: ' || coalesce(v_vend, 'vendedor'),
    v_n || ' factura(s) pagada(s) en la entrega ' || v_folio, '/finanzas/recepcion/' || v_quien, v_ent);
  return v_ent;
end $$;

-- Berenice lleva la bitacora de Jose Ortiz.
insert into public.vendedor_apoyos (ayudante_id, vendedor_id)
select b.id, j.id from public.profiles b, public.profiles j
 where b.rol = 'vendedor' and b.activo and translate(lower(b.nombre), 'áéíóú', 'aeiou') like '%berenice%'
   and j.rol = 'vendedor' and translate(lower(j.nombre), 'áéíóú', 'aeiou') like '%jose%ortiz%'
on conflict do nothing;

commit;

select b.nombre as apoya, j.nombre as bitacora_de
  from public.vendedor_apoyos a join public.profiles b on b.id = a.ayudante_id join public.profiles j on j.id = a.vendedor_id;
