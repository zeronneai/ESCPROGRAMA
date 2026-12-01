-- =============================================================================
-- 0118_inventario_conteo_manual.sql   (requiere 0117)
-- INVENTARIO AL MOMENTO: CORREGIRLO A MANO
--  * El comprador o la jefa de ventas pueden poner cuanto hay de verdad de un codigo (ej. llego material
--    ayer y todavia no esta en el kardex). A partir de ahi se descuenta solo con lo que se facture en el
--    portal y se suma lo que llegue.
--  * Marcar "Hay en inventario" o "Ya lo pedi" no descuenta nada: solo la factura.
--  * Para volver al kardex, se borra el conteo.
--  * Articulos con dos claves (la nuestra ESC- y la de Pegatron): sale una sola vez con nuestra clave,
--    con la de Pegatron relacionada y la existencia de las dos sumada.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create table if not exists public.inv_conteos (
  clave text primary key,
  existencia numeric(14, 3) not null check (existencia >= 0),
  contado_at timestamptz not null default now(),
  contado_por uuid references public.profiles (id) default auth.uid(),
  nota text check (nota is null or length(nota) <= 300)
);
alter table public.inv_conteos enable row level security;
revoke all on public.inv_conteos from anon, authenticated;
grant select on public.inv_conteos to authenticated;
drop policy if exists inv_conteos_select on public.inv_conteos;
create policy inv_conteos_select on public.inv_conteos for select to authenticated
  using (public.is_buyer() or public.is_sales_manager() or public.is_gerente());

create or replace function public.inventario_conteo_guardar(p_clave text, p_existencia numeric) returns void
language plpgsql security definer set search_path = public as $$
declare v_clave text := upper(trim(coalesce(p_clave, '')));
begin
  if not (public.is_buyer() or public.is_sales_manager()) then raise exception 'Solo el comprador o la jefa de ventas corrigen el inventario' using errcode = '42501'; end if;
  if v_clave = '' then raise exception 'Falta el codigo'; end if;
  if p_existencia is null then
    delete from public.inv_conteos where clave = v_clave;
    return;
  end if;
  if p_existencia < 0 then raise exception 'El inventario no puede ser negativo'; end if;
  insert into public.inv_conteos (clave, existencia) values (v_clave, p_existencia)
  on conflict (clave) do update set existencia = excluded.existencia, contado_at = now(), contado_por = auth.uid();
end $$;
revoke all on function public.inventario_conteo_guardar(text, numeric) from public, anon;
grant execute on function public.inventario_conteo_guardar(text, numeric) to authenticated;

-- Un mismo articulo con dos claves en Microsip (la nuestra ESC- y la que usa Pegatron): la nuestra manda
-- y la otra queda relacionada; su existencia y sus ventas se suman a la nuestra.
create table if not exists public.inv_alias (
  alias text primary key,
  clave text not null
);
alter table public.inv_alias enable row level security;
revoke all on public.inv_alias from anon, authenticated;
grant select on public.inv_alias to authenticated;
drop policy if exists inv_alias_select on public.inv_alias;
create policy inv_alias_select on public.inv_alias for select to authenticated
  using (public.is_buyer() or public.is_sales_manager() or public.is_gerente());
insert into public.inv_alias (alias, clave) values
  ('48E1 - 009B000', 'ESC-TMA-4040'), ('48E1- 009B000', 'ESC-TMAZ-4040'), ('48E1-009B000', 'ESC-TMV-4040')
on conflict (alias) do update set clave = excluded.clave;
-- El numero de parte de las microfibras queda ligado solo a nuestros 3 codigos.
update public.pegatron_partes set claves = array['ESC-TMA-4040', 'ESC-TMAZ-4040', 'ESC-TMV-4040'] where parte = public.pegatron_parte_norm('48E1-009B000');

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
                            and case when b.contado is not null then ol.recibido_fecha > (b.contado_at at time zone 'America/Chihuahua')::date else ol.recibido_fecha > c.fecha end), 0),
           b.en_kardex or b.contado is not null, b.contado_at, b.contado_por, b.alias
      from b;
end $$;
revoke all on function public.inventario_actual(text[]) from public, anon;
grant execute on function public.inventario_actual(text[]) to authenticated;

commit;
