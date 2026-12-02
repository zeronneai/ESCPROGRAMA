-- =============================================================================
-- 0121_recepcion_abonos.sql   (requiere 0111)
-- RECEPCION DE ABONOS
--  * Cuando un pago se identifica como ABONO (no cubre toda la factura), finanzas lo ve en Recepcion,
--    en un apartado propio: total de la factura, menos lo abonado, y cuanto resta. Lo marca recibido
--    (o lo rechaza con motivo). La factura fisica se entrega hasta que queda pagada completa.
--  * Tambien sirve para las facturas de antes de noviembre (folio + total): el vendedor palomea
--    "es un abono" y el siguiente pago de la misma factura se va descontando solo.
--  * Si un pago se identifico como pago total pero en realidad era un abono, finanzas, el comprador,
--    la jefa de ventas o el mismo vendedor lo convierten con un click ("Es solo un abono"): la factura
--    vuelve a por cobrar con lo que resta y la entrega de la factura se cancela.
-- Se puede volver a correr.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create table if not exists public.abono_recepcion (
  conc_factura_id uuid primary key references public.conciliacion_facturas (id) on delete cascade,
  estado text not null check (estado in ('recibida', 'rechazada')),
  motivo text check (motivo is null or length(motivo) <= 500),
  revisado_por uuid references public.profiles (id),
  revisado_at timestamptz not null default now(),
  check (estado <> 'rechazada' or motivo is not null)
);
alter table public.abono_recepcion enable row level security;
revoke all on public.abono_recepcion from anon, authenticated;
-- Solo se lee y se cambia con las funciones de abajo.

-- Abonos identificados (parciales) con lo que llevaba y lo que resta la factura en cada uno.
drop function if exists public.abonos_ver(uuid);
create or replace function public.abonos_ver(p_vendedor uuid default null)
returns table (id uuid, venta_id uuid, vendedor_id uuid, vendedor text, folio text, cliente text, anterior boolean,
               total numeric, moneda text, abono numeric, fecha date, referencia text, abonado numeric, resta numeric,
               pagada boolean, estado text, motivo text, revisado_at timestamptz)
language sql stable security definer set search_path = public as $$
  with base as (
    select f.id, f.venta_id, v.vendedor_id, v.factura, v.monto as total, v.moneda::text as moneda, v.anterior,
           v.porcentaje_cobrado >= 100 as pagada, c.nombre as cliente, m.fecha, m.descripcion, f.created_at,
           round(case when m.moneda::text = v.moneda::text and f.abono_monto is not null then f.abono_monto
                      else v.monto * f.abono_pct / 100 end, 2) as abono
      from public.conciliacion_facturas f
      join public.ventas v on v.id = f.venta_id
      join public.conciliacion_movimientos m on m.id = f.movimiento_id
      left join public.customers c on c.id = v.customer_id
     where f.parcial and f.abono_pct > 0 and v.cancelada_at is null
       and (p_vendedor is null or v.vendedor_id = p_vendedor)
       and (v.vendedor_id = auth.uid() or public.is_finanzas() or public.is_buyer() or public.is_sales_manager() or public.is_gerente())
  ), suma as (
    select b.*, sum(b.abono) over (partition by b.venta_id order by b.fecha, b.created_at, b.id) as abonado from base b
  )
  select s.id, s.venta_id, s.vendedor_id, p.nombre, s.factura, case when s.anterior then null else s.cliente end, s.anterior,
         s.total, s.moneda, s.abono, s.fecha, left(s.descripcion, 120), s.abonado, greatest(0, round(s.total - s.abonado, 2)),
         s.pagada, coalesce(r.estado, 'por_recibir'), r.motivo, r.revisado_at
    from suma s
    left join public.profiles p on p.id = s.vendedor_id
    left join public.abono_recepcion r on r.conc_factura_id = s.id
   order by s.fecha desc, s.created_at desc
   limit 500;
$$;
revoke all on function public.abonos_ver(uuid) from public, anon;
grant execute on function public.abonos_ver(uuid) to authenticated;

-- Finanzas (o el comprador) recibe o rechaza un abono. 'por_recibir' lo deshace.
create or replace function public.abono_revisar(p_id uuid, p_estado text, p_motivo text default null) returns void
language plpgsql security definer set search_path = public as $$
declare f public.conciliacion_facturas; v public.ventas; v_motivo text := nullif(left(trim(coalesce(p_motivo, '')), 500), '');
begin
  if not (public.is_finanzas() or public.is_buyer()) then raise exception 'Solo finanzas recibe los abonos' using errcode = '42501'; end if;
  if p_estado not in ('por_recibir', 'recibida', 'rechazada') then raise exception 'Estado invalido'; end if;
  select * into f from public.conciliacion_facturas where id = p_id and parcial and venta_id is not null;
  if f.id is null then raise exception 'Abono no encontrado'; end if;
  if p_estado = 'rechazada' and v_motivo is null then raise exception 'Escribe por que se rechaza'; end if;
  if p_estado = 'por_recibir' then
    delete from public.abono_recepcion where conc_factura_id = f.id;
    return;
  end if;
  insert into public.abono_recepcion (conc_factura_id, estado, motivo, revisado_por, revisado_at)
  values (f.id, p_estado, case when p_estado = 'rechazada' then v_motivo end, auth.uid(), now())
  on conflict (conc_factura_id) do update set estado = excluded.estado, motivo = excluded.motivo, revisado_por = excluded.revisado_por, revisado_at = excluded.revisado_at;
  if p_estado = 'rechazada' then
    select * into v from public.ventas where id = f.venta_id;
    perform public.notify_user(v.vendedor_id, 'recepcion_facturas', 'Finanzas rechazo el abono de la factura ' || coalesce(v.factura, ''),
      v_motivo, '/vendedor/recepcion-facturas', f.id);
  end if;
end $$;
revoke all on function public.abono_revisar(uuid, text, text) from public, anon;
grant execute on function public.abono_revisar(uuid, text, text) to authenticated;

-- Un pago que se identifico como pago total en realidad era un abono: la factura vuelve a por cobrar
-- con lo que resta. p_total corrige el total (con IVA) de una factura de antes de noviembre.
create or replace function public.venta_es_abono(p_venta uuid, p_total numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.ventas; r record; v_pct numeric; v_jefes boolean := public.is_finanzas() or public.is_buyer() or public.is_sales_manager() or public.is_gerente();
begin
  select * into v from public.ventas where id = p_venta for update;
  if v.id is null or v.cancelada_at is not null then raise exception 'Factura no encontrada'; end if;
  if not (v_jefes or v.vendedor_id = auth.uid()) then raise exception 'No autorizado' using errcode = '42501'; end if;
  if exists (select 1 from public.factura_recepcion x where x.venta_id = v.id and x.estado = 'recibida') then
    raise exception 'Finanzas ya recibio esta factura como pagada. Primero hay que deshacer la recepcion.';
  end if;
  if not exists (select 1 from public.conciliacion_facturas f where f.venta_id = v.id) then
    raise exception 'Esta factura no tiene un pago identificado en Conciliaciones';
  end if;
  if p_total is not null and round(p_total, 2) <> v.monto then
    if not coalesce(v.anterior, false) then raise exception 'Solo se corrige el total de las facturas de antes de noviembre'; end if;
    if p_total <= 0 or p_total > 999999999 then raise exception 'Total invalido'; end if;
  end if;

  perform set_config('esc.sistema', 'on', true);
  update public.ventas
     set porcentaje_cobrado = 0, fecha_cobro = null,
         monto = case when p_total is not null and anterior then round(p_total, 2) else monto end,
         subtotal = case when p_total is not null and anterior then round(p_total / 1.16, 2) else subtotal end
   where id = v.id;
  -- Todos sus pagos pasan a ser abonos y se vuelven a descontar (en orden de fecha).
  for r in select f.id from public.conciliacion_facturas f join public.conciliacion_movimientos m on m.id = f.movimiento_id
            where f.venta_id = v.id order by m.fecha, f.created_at loop
    update public.conciliacion_facturas set parcial = true, marco_pagada = false, abono_pct = null, abono_monto = null where id = r.id;
  end loop;
  perform set_config('esc.sistema', 'off', true);

  select porcentaje_cobrado into v_pct from public.ventas where id = v.id;
  select * into v from public.ventas where id = v.id;
  if v_pct >= 99.99 then
    raise exception 'Los pagos identificados cubren toda la factura (%): no es un abono. Si el total de la factura esta mal, corrigelo.', v.monto;
  end if;

  -- Si ya la habian entregado a finanzas como pagada, esa entrega se cancela.
  for r in select x.id, x.entrega_id from public.factura_recepcion x where x.venta_id = v.id and x.estado = 'por_revisar' loop
    update public.factura_recepcion
       set estado = 'rechazada', motivo = 'Era un abono, no el pago total de la factura. Se pasa a Recepcion de abonos.',
           revisado_por = auth.uid(), revisado_at = now()
     where id = r.id;
    update public.factura_entregas e
       set estado = case when exists (select 1 from public.factura_recepcion x where x.entrega_id = e.id and x.estado = 'por_revisar') then 'por_revisar' else 'revisada' end,
           revisada_at = case when exists (select 1 from public.factura_recepcion x where x.entrega_id = e.id and x.estado = 'por_revisar') then null else now() end
     where e.id = r.entrega_id;
  end loop;

  if v.vendedor_id <> auth.uid() then
    perform public.notify_user(v.vendedor_id, 'recepcion_facturas', 'La factura ' || coalesce(v.factura, '') || ' quedo como abono',
      'Lleva ' || v_pct || '% cobrado y restan ' || round(v.monto * (1 - v_pct / 100), 2) || ' ' || v.moneda || ' con IVA. Cuando llegue el resto, identifica ese pago con el mismo folio.',
      '/vendedor/recepcion-facturas', v.id);
  end if;
  return jsonb_build_object('pct', v_pct, 'total', v.monto, 'resta', round(v.monto * (1 - v_pct / 100), 2));
end $$;
revoke all on function public.venta_es_abono(uuid, numeric) from public, anon;
grant execute on function public.venta_es_abono(uuid, numeric) to authenticated;

commit;
