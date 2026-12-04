-- =============================================================================
-- 0125_mapa_clientes.sql   (requiere 0050 y 0076)
-- MAPA DE CLIENTES POR VENDEDOR (Resumen de ventas)
--  * Cada cliente con facturas guarda su ubicacion (sacada de la direccion de la factura con Google Maps)
--    y su tipo de empresa (giro_tipo), investigado en internet. No toca el giro que escribe el vendedor.
--  * Los clientes nuevos se ubican solos al subir su primera factura; los que falten se completan al
--    abrir el Resumen de ventas.
--  * mapa_clientes(): un renglon por cliente con sus facturas, lo facturado sin IVA y sus vendedores.
--  * Lo ven jefa de ventas, gerente, CEO, comprador y calidad (los mismos del Resumen de ventas).
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.customers
  add column if not exists geo_lat double precision,
  add column if not exists geo_lng double precision,
  add column if not exists geo_ciudad text,
  add column if not exists geo_estado text,
  add column if not exists geo_pais text,
  add column if not exists geo_cp text,
  add column if not exists geo_precision text,
  add column if not exists geo_fuente text,
  add column if not exists geo_error text,
  add column if not exists geo_at timestamptz,
  add column if not exists giro_tipo text,
  add column if not exists giro_detalle text,
  add column if not exists giro_fuente text,
  add column if not exists giro_at timestamptz;

create or replace function public.puede_ver_mapa() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_sales_reader() or public.is_buyer() or public.is_ceo();
$$;
revoke all on function public.puede_ver_mapa() from public, anon;
grant execute on function public.puede_ver_mapa() to authenticated;

-- Un renglon por cliente (o sucursal) con al menos una factura.
create or replace function public.mapa_clientes() returns table (
  id uuid, nombre text, matriz text, direccion text, lat double precision, lng double precision,
  ciudad text, estado text, pais text, cp text, exactitud text, geo_error text, geo_at timestamptz,
  giro_tipo text, giro_detalle text, giro_vendedor text, facturas int, monto_mxn numeric, monto_usd numeric, ultima date, vendedores jsonb
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.puede_ver_mapa() then raise exception 'Sin permiso para ver el mapa' using errcode = '42501'; end if;
  return query
  with v as (
    select x.customer_id, x.vendedor_id, x.moneda, coalesce(x.subtotal, x.monto) as importe, x.fecha
      from public.ventas x
     where x.tipo = 'venta' and x.cancelada_at is null and x.customer_id is not null
  ), porv as (
    select v.customer_id, v.vendedor_id, count(*)::int as n from v group by 1, 2
  )
  select c.id,
         coalesce(case when c.parent_id is not null then p.nombre || ' · ' || coalesce(c.sucursal, c.nombre) end, c.nombre),
         p.nombre,
         coalesce(c.direccion, p.direccion),
         c.geo_lat, c.geo_lng, c.geo_ciudad, c.geo_estado, c.geo_pais, c.geo_cp, c.geo_precision, c.geo_error, c.geo_at,
         coalesce(c.giro_tipo, p.giro_tipo), coalesce(c.giro_detalle, p.giro_detalle), coalesce(c.giro, p.giro),
         count(*)::int,
         coalesce(sum(v.importe) filter (where v.moneda <> 'USD'), 0),
         coalesce(sum(v.importe) filter (where v.moneda = 'USD'), 0),
         max(v.fecha),
         (select jsonb_agg(jsonb_build_object('id', pv.vendedor_id, 'n', pv.n) order by pv.n desc)
            from porv pv where pv.customer_id = c.id and pv.vendedor_id is not null)
    from v
    join public.customers c on c.id = v.customer_id
    left join public.customers p on p.id = c.parent_id
   group by c.id, p.id;
end $$;
revoke all on function public.mapa_clientes() from public, anon;
grant execute on function public.mapa_clientes() to authenticated;

-- Clientes con facturas a los que les falta ubicacion o giro (o solo el que se pide).
create or replace function public.mapa_pendientes(p_limit int default 10, p_id uuid default null) returns table (
  id uuid, nombre text, razon_social text, rfc text, direccion text, estado_geo text, matriz text,
  falta_geo boolean, falta_giro boolean, giro_vendedor text, giro_matriz text, giro_detalle_matriz text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.puede_ver_mapa() or public.is_seller()) then raise exception 'Sin permiso' using errcode = '42501'; end if;
  return query
  select c.id, c.nombre, coalesce(c.razon_social, p.razon_social), coalesce(c.rfc, p.rfc),
         coalesce(c.direccion, p.direccion), coalesce(c.estado_geo, p.estado_geo), p.nombre,
         c.geo_at is null, c.giro_at is null, coalesce(c.giro, p.giro), p.giro_tipo, p.giro_detalle
    from public.customers c
    left join public.customers p on p.id = c.parent_id
   where (p_id is null or c.id = p_id)
     and (c.geo_at is null or c.giro_at is null)
     and exists (select 1 from public.ventas x where x.customer_id = c.id and x.tipo = 'venta' and x.cancelada_at is null)
   order by c.created_at desc
   limit greatest(1, least(coalesce(p_limit, 10), 50));
end $$;
revoke all on function public.mapa_pendientes(int, uuid) from public, anon;
grant execute on function public.mapa_pendientes(int, uuid) to authenticated;

-- Guarda lo que se encontro. p = {geo: {lat, lng, ciudad, estado, pais, cp, precision, fuente, error}, giro: {giro, detalle, fuente}}
-- Solo escribe las partes que vienen. Una ubicacion puesta a mano no la cambia la busqueda automatica.
create or replace function public.mapa_guardar(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare g jsonb := p -> 'geo'; r jsonb := p -> 'giro';
begin
  if not (public.puede_ver_mapa() or public.is_seller()) then raise exception 'Sin permiso' using errcode = '42501'; end if;
  if g is not null and jsonb_typeof(g) = 'object' then
    update public.customers set
      geo_lat = (g ->> 'lat')::double precision, geo_lng = (g ->> 'lng')::double precision,
      geo_ciudad = left(g ->> 'ciudad', 80), geo_estado = left(g ->> 'estado', 80), geo_pais = left(g ->> 'pais', 60),
      geo_cp = left(g ->> 'cp', 10), geo_precision = left(g ->> 'precision', 30), geo_fuente = left(g ->> 'fuente', 30),
      geo_error = left(g ->> 'error', 200), geo_at = now()
     where id = p_id and (coalesce(geo_fuente, '') <> 'manual' or g ->> 'fuente' = 'manual');
  end if;
  if r is not null and jsonb_typeof(r) = 'object' then
    update public.customers set
      giro_tipo = left(r ->> 'giro', 80), giro_detalle = left(r ->> 'detalle', 200), giro_fuente = left(r ->> 'fuente', 30), giro_at = now()
     where id = p_id and (coalesce(giro_fuente, '') <> 'manual' or r ->> 'fuente' = 'manual');
  end if;
end $$;
revoke all on function public.mapa_guardar(uuid, jsonb) from public, anon;
grant execute on function public.mapa_guardar(uuid, jsonb) to authenticated;

commit;
