-- =============================================================================
-- 0112_conciliacion_avisar_vendedor.sql   (requiere 0077, 0087 y 0104)
-- LA JEFA DE VENTAS AVISA A QUE VENDEDOR ES CADA PAGO
--  * En Conciliaciones, la jefa de ventas (o la gerente) elige de la lista de vendedores a quien le
--    corresponde un pago que nadie ha identificado. Es solo un aviso: el vendedor lo identifica con sus facturas.
--  * Al vendedor le sale una ventana (pop-up) con sus pagos por identificar y le llega una notificacion.
--  * La pantalla de metas muestra en vivo que vendedores tienen pagos por identificar (solo nombre y
--    cuantos, sin montos). En cuanto lo identifican se quita.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.conciliacion_movimientos add column if not exists asignado_a uuid references public.profiles (id);
alter table public.conciliacion_movimientos add column if not exists asignado_por uuid references public.profiles (id);
alter table public.conciliacion_movimientos add column if not exists asignado_at timestamptz;
create index if not exists conciliacion_mov_asignado_idx on public.conciliacion_movimientos (asignado_a) where tomado_por is null;

-- Avisar (o quitar el aviso con p_vendedor = null).
create or replace function public.conciliacion_asignar(p_mov uuid, p_vendedor uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m public.conciliacion_movimientos;
begin
  if not (public.is_sales_manager() or public.is_gerente()) then raise exception 'Solo la jefa de ventas o la gerente avisan a los vendedores' using errcode = '42501'; end if;
  select * into m from public.conciliacion_movimientos where id = p_mov for update;
  if m.id is null then raise exception 'Pago no encontrado'; end if;
  if m.tomado_por is not null or coalesce(m.previo, false) then raise exception 'Este pago ya esta identificado'; end if;
  if p_vendedor is not null and not exists (select 1 from public.profiles where id = p_vendedor and activo and rol in ('vendedor', 'jefe_ventas')) then
    raise exception 'Vendedor no valido';
  end if;
  update public.conciliacion_movimientos
     set asignado_a = p_vendedor, asignado_por = case when p_vendedor is null then null else auth.uid() end,
         asignado_at = case when p_vendedor is null then null else now() end
   where id = m.id;
  if p_vendedor is not null and p_vendedor is distinct from m.asignado_a then
    perform public.notify_user(p_vendedor, 'conciliacion', 'Tienes un pago por identificar',
      'Abono de $' || to_char(m.monto, 'FM999,999,990.00') || ' del ' || to_char(m.fecha, 'DD/MM') || ' (' || m.banco || '). Identificalo con tus facturas.',
      '/vendedor/conciliaciones', m.id);
  end if;
end $$;
revoke all on function public.conciliacion_asignar(uuid, uuid) from public, anon;
grant execute on function public.conciliacion_asignar(uuid, uuid) to authenticated;

-- La pantalla de metas se actualiza sola cuando se avisa o se identifica un pago.
drop trigger if exists conciliacion_mov_pulso on public.conciliacion_movimientos;
create trigger conciliacion_mov_pulso after update of asignado_a, tomado_por on public.conciliacion_movimientos
  for each statement execute function public.ventas_pulso_trg();

create or replace function public.metas_pantalla_extra() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  p record;
  v_tc numeric;
  v_factor numeric;
  v_solo text[];
  v_meta numeric;
  v_tz text := coalesce((select timezone from public.app_settings limit 1), 'America/Chihuahua');
  v_ventas jsonb;
  v_cierres jsonb;
  v_diario jsonb;
  v_hoy jsonb;
  v_pagos jsonb;
begin
  select * into p from public.metas_periodo();
  v_tc := (select usd_mxn from public.tipo_cambio_para(p.hoy) limit 1);
  v_factor := (p.fin - p.ini + 1)::numeric / p.dias_mes;
  select coalesce(array_agg(public.nombre_norm(n)), '{}') into v_solo from public.metas_config c, unnest(c.solo_equipo) n where c.id = 1;
  select coalesce(sum(round(m.meta * v_factor, 2)), 0) into v_meta from public.metas_venta m where m.estado = 'activa';

  -- A quien le cuenta cada venta (como en la grafica).
  with va as (
    select x.id, x.created_at, x.fecha, x.moneda, x.subtotal, x.tipo_cambio,
      case when exists (select 1 from unnest(v_solo) n where public.nombre_norm(x.vendedor_factura) like n || '%') then 'Equipo'
        else coalesce(
          (select m2.nombre from public.metas_venta m2
            where x.vendedor_factura is not null and m2.estado = 'activa'
              and public.nombre_norm(x.vendedor_factura) in (public.nombre_norm(m2.nombre), public.nombre_norm(m2.alias_factura)) limit 1),
          (select m3.nombre from public.metas_venta m3 where m3.vendedor_id = x.vendedor_id and m3.estado = 'activa')) end as quien
    from public.ventas x
    where x.cancelada_at is null and x.fecha between p.ini and p.fin and x.subtotal is not null
  )
  select
    coalesce((select jsonb_agg(jsonb_build_object('quien', q.quien, 'at', q.created_at) order by q.created_at desc)
                from (select * from va where va.quien is not null order by va.created_at desc limit 8) q), '[]'),
    coalesce((select jsonb_agg(jsonb_build_object('fecha', d::date,
                'pct', case when v_meta > 0 then round(coalesce((select sum(case when va.moneda = 'USD' then va.subtotal * coalesce(va.tipo_cambio, v_tc, 0) else va.subtotal end)
                  from va where va.quien is not null and va.fecha <= d::date), 0) / v_meta * 100, 1) else 0 end) order by d)
                from generate_series(p.ini, least(p.hoy, p.fin), interval '1 day') d), '[]'),
    jsonb_build_object('ventas', (select count(*) from va where va.quien is not null and (va.created_at at time zone v_tz)::date = p.hoy))
    into v_ventas, v_diario, v_hoy;

  select coalesce(jsonb_agg(jsonb_build_object('quien', c.nombre, 'at', c.created_at) order by c.created_at desc), '[]') into v_cierres
    from (
      select pr.nombre, e.created_at
        from public.bitacora_eventos e
        join public.bitacora b on b.id = e.bitacora_id
        join public.profiles pr on pr.id = b.vendedor_id
       where e.tipo = 'resultado' and e.nota like 'ganada%' and e.created_at >= p.ini - 30
       order by e.created_at desc limit 8
    ) c;

  v_hoy := v_hoy || jsonb_build_object(
    'prospectos', (select count(*) from public.bitacora b where b.origen = 'vendedor' and (b.created_at at time zone v_tz)::date = p.hoy),
    'cierres', (select count(*) from public.bitacora_eventos e where e.tipo = 'resultado' and e.nota like 'ganada%' and (e.created_at at time zone v_tz)::date = p.hoy));

  -- Pagos que la jefa de ventas ya avisó a cada vendedor y todavía no identifican (solo nombre y cuántos).
  select coalesce(jsonb_agg(jsonb_build_object('quien', x.nombre, 'n', x.n) order by x.n desc, x.nombre), '[]') into v_pagos
    from (select pr.nombre, count(*)::int as n
            from public.conciliacion_movimientos cm join public.profiles pr on pr.id = cm.asignado_a
           where cm.tomado_por is null and not coalesce(cm.previo, false)
           group by pr.nombre) x;

  return jsonb_build_object('ventas', v_ventas, 'cierres', v_cierres, 'diario', v_diario, 'hoy', v_hoy, 'pagos', v_pagos, 'ahora', now());
end;
$$;
revoke all on function public.metas_pantalla_extra() from public;
grant execute on function public.metas_pantalla_extra() to anon, authenticated;

commit;
