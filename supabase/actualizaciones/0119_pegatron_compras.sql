-- =============================================================================
-- 0119_pegatron_compras.sql   (requiere 0118)
-- PEDIDOS PEGATRON: "YA LO PEDI" CON CANTIDAD Y PENDIENTE DE RECIBIR
--  * Al marcar "Ya lo pedi" el comprador pone cuantos pidio (por cada codigo nuestro si son varios).
--    Queda como una compra pendiente de recibir.
--  * Cuando llega, la marca "Ya llego" (puede corregir la cantidad) y hasta entonces se suma al inventario.
--  * Si se cancela la compra, no suma nada.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create table if not exists public.pegatron_compras (
  id uuid primary key default gen_random_uuid(),
  clave text check (clave is null or length(clave) <= 60),
  articulo text not null check (length(trim(articulo)) between 1 and 200),
  parte text,
  cantidad numeric(14, 3) not null check (cantidad > 0),
  unidad text check (unidad is null or length(unidad) <= 20),
  lineas uuid[] not null default '{}',
  pedido_at timestamptz not null default now(),
  pedido_por uuid references public.profiles (id) default auth.uid(),
  pedido_nombre text,
  recibido_at timestamptz,
  recibido_cantidad numeric(14, 3) check (recibido_cantidad is null or recibido_cantidad >= 0),
  recibido_por uuid references public.profiles (id),
  cancelado_at timestamptz
);
create index if not exists pegatron_compras_pend_idx on public.pegatron_compras (pedido_at) where recibido_at is null and cancelado_at is null;
alter table public.pegatron_compras enable row level security;
revoke all on public.pegatron_compras from anon, authenticated;
grant select on public.pegatron_compras to authenticated;
drop policy if exists pegatron_compras_select on public.pegatron_compras;
create policy pegatron_compras_select on public.pegatron_compras for select to authenticated using (public.pegatron_puede_ver());

-- Ya lo pedi: marca los renglones y guarda cuanto se pidio de cada codigo. p_items = [{clave, cantidad}]
create or replace function public.pegatron_compra_crear(p_lineas uuid[], p_items jsonb, p_articulo text, p_parte text default null, p_unidad text default null) returns int
language plpgsql security definer set search_path = public as $$
declare l uuid; it jsonb; n int := 0; v_cant numeric;
begin
  if not public.is_buyer() then raise exception 'Solo el comprador marca lo pedido' using errcode = '42501'; end if;
  if coalesce(cardinality(p_lineas), 0) = 0 then raise exception 'Faltan los renglones'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Pon cuantos pediste'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_cant := nullif(it ->> 'cantidad', '')::numeric;
    if coalesce(v_cant, 0) <= 0 then continue; end if;
    insert into public.pegatron_compras (clave, articulo, parte, cantidad, unidad, lineas, pedido_nombre)
    values (nullif(upper(trim(coalesce(it ->> 'clave', ''))), ''), left(trim(p_articulo), 200), nullif(trim(coalesce(p_parte, '')), ''), v_cant,
            nullif(left(trim(coalesce(p_unidad, '')), 20), ''), p_lineas, public.my_name());
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Pon cuantos pediste'; end if;
  foreach l in array p_lineas loop
    perform public.pegatron_pedido(l, true);
  end loop;
  return n;
end $$;
revoke all on function public.pegatron_compra_crear(uuid[], jsonb, text, text, text) from public, anon;
grant execute on function public.pegatron_compra_crear(uuid[], jsonb, text, text, text) to authenticated;

-- Ya llego (suma al inventario), deshacer, o cancelar la compra.
create or replace function public.pegatron_compra_recibir(p_id uuid, p_cantidad numeric default null, p_accion text default 'recibir') returns void
language plpgsql security definer set search_path = public as $$
declare x public.pegatron_compras;
begin
  if not public.is_buyer() then raise exception 'Solo el comprador marca lo recibido' using errcode = '42501'; end if;
  select * into x from public.pegatron_compras where id = p_id for update;
  if x.id is null then raise exception 'Compra no encontrada'; end if;
  if p_accion = 'recibir' then
    if x.cancelado_at is not null then raise exception 'Esta compra esta cancelada'; end if;
    if coalesce(p_cantidad, x.cantidad) < 0 then raise exception 'Cantidad invalida'; end if;
    update public.pegatron_compras set recibido_at = now(), recibido_cantidad = coalesce(p_cantidad, x.cantidad), recibido_por = auth.uid() where id = p_id;
  elsif p_accion = 'deshacer' then
    update public.pegatron_compras set recibido_at = null, recibido_cantidad = null, recibido_por = null, cancelado_at = null where id = p_id;
  elsif p_accion = 'cancelar' then
    if x.recibido_at is not null then raise exception 'Ya se recibio: primero deshaz la recepcion'; end if;
    update public.pegatron_compras set cancelado_at = now() where id = p_id;
  else
    raise exception 'Accion invalida';
  end if;
end $$;
revoke all on function public.pegatron_compra_recibir(uuid, numeric, text) from public, anon;
grant execute on function public.pegatron_compra_recibir(uuid, numeric, text) to authenticated;

drop function if exists public.inventario_actual(text[]);
create or replace function public.inventario_actual(p_claves text[])
returns table (clave text, nombre text, um text, existencia numeric, en_kardex boolean, contado_at timestamptz, contado_por text, alias text[])
language plpgsql stable security definer set search_path = public as $$
declare c public.plan_cortes;
begin
  if not (public.is_buyer() or public.is_sales_manager() or public.is_gerente()) then raise exception 'Sin permiso' using errcode = '42501'; end if;
  select * into c from public.plan_cortes order by fecha desc limit 1;
  return query
    with k as (select distinct upper(trim(x)) as clave from unnest(coalesce(p_claves, '{}')) x where trim(coalesce(x, '')) <> ''),
    -- Todas las claves que cuentan para cada codigo nuestro: la propia, las relacionadas a mano y las del
    -- kardex que tienen exactamente el mismo nombre (mismo articulo con la clave de Pegatron).
    fam as (
      select k.clave, k.clave as miembro from k
      union
      select k.clave, upper(trim(al.alias)) from k join public.inv_alias al on upper(trim(al.clave)) = k.clave
      union
      select k.clave, upper(trim(ie2.clave))
        from k
        join lateral (select coalesce((select a.nombre from public.articulos a where upper(trim(a.clave)) = k.clave limit 1),
                                      (select ie.nombre from public.inv_existencias ie where ie.corte_id = c.id and upper(trim(ie.clave)) = k.clave limit 1)) as nombre) n on n.nombre is not null
        join public.inv_existencias ie2 on ie2.corte_id = c.id and lower(trim(ie2.nombre)) = lower(trim(n.nombre))
       where k.clave like 'ESC-%' and upper(trim(ie2.clave)) not like 'ESC-%'
    ),
    b as (
      select k.clave, ic.existencia as contado, ic.contado_at, pr.nombre as contado_por,
             (select coalesce(sum(coalesce(ie.existencia, pe.existencia, 0)), 0)
                from fam f
                left join public.inv_existencias ie on ie.corte_id = c.id and upper(trim(ie.clave)) = f.miembro
                left join public.plan_existencias pe on pe.corte_id = c.id and upper(trim(pe.clave)) = f.miembro and ie.clave is null
               where f.clave = k.clave) as corte,
             exists (select 1 from fam f where f.clave = k.clave and (exists (select 1 from public.inv_existencias ie where ie.corte_id = c.id and upper(trim(ie.clave)) = f.miembro)
                                                                    or exists (select 1 from public.plan_existencias pe where pe.corte_id = c.id and upper(trim(pe.clave)) = f.miembro))) as en_kardex,
             coalesce((select a.nombre from public.articulos a where upper(trim(a.clave)) = k.clave limit 1),
                      (select ie.nombre from public.inv_existencias ie join fam f on f.miembro = upper(trim(ie.clave)) where ie.corte_id = c.id and f.clave = k.clave limit 1),
                      (select pa.nombre from public.plan_articulos pa where upper(trim(pa.clave)) = k.clave limit 1)) as nombre,
             coalesce((select ie.um from public.inv_existencias ie join fam f on f.miembro = upper(trim(ie.clave)) where ie.corte_id = c.id and f.clave = k.clave limit 1),
                      (select pa.um from public.plan_articulos pa where upper(trim(pa.clave)) = k.clave limit 1)) as um,
             (select array_agg(f.miembro order by f.miembro) from fam f where f.clave = k.clave and f.miembro <> k.clave) as alias
        from k
        left join public.inv_conteos ic on ic.clave = k.clave
        left join public.profiles pr on pr.id = ic.contado_por
    )
    select b.clave, b.nombre, b.um,
           case when b.contado is not null then b.contado else b.corte end
             -- Lo facturado en el portal despues del conteo (o del corte), con nuestra clave o la relacionada.
             -- Marcar "hay en inventario" o "ya lo pedi" no descuenta: solo la factura.
             - coalesce((select sum(vl.cantidad) from public.venta_lineas vl
                           join public.ventas v on v.id = vl.venta_id
                           join public.articulos a2 on a2.id = vl.articulo_id
                          where upper(trim(a2.clave)) in (select f.miembro from fam f where f.clave = b.clave)
                            and v.tipo = 'venta' and v.cancelada_at is null
                            and case when b.contado is not null then v.created_at > b.contado_at else v.fecha > c.fecha end), 0)
             + coalesce((select sum(ol.recibido) from public.plan_oc_lineas ol
                          where upper(trim(ol.clave)) in (select f.miembro from fam f where f.clave = b.clave)
                            and case when b.contado is not null then ol.recibido_fecha > (b.contado_at at time zone 'America/Chihuahua')::date else ol.recibido_fecha > c.fecha end), 0)
             -- Lo que se pidio desde Pedidos Pegatron y ya se marco recibido.
             + coalesce((select sum(pc.recibido_cantidad) from public.pegatron_compras pc
                          where upper(trim(pc.clave)) in (select f.miembro from fam f where f.clave = b.clave)
                            and pc.recibido_at is not null
                            and pc.recibido_at > case when b.contado is not null then b.contado_at else (c.fecha + 1)::timestamptz end), 0),
           b.en_kardex or b.contado is not null, b.contado_at, b.contado_por, b.alias
      from b;
end $$;
revoke all on function public.inventario_actual(text[]) from public, anon;
grant execute on function public.inventario_actual(text[]) to authenticated;

commit;
