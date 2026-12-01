-- =============================================================================
-- 0118_inventario_conteo_manual.sql   (requiere 0117)
-- INVENTARIO AL MOMENTO: CORREGIRLO A MANO
--  * El comprador o la jefa de ventas pueden poner cuanto hay de verdad de un codigo (ej. llego material
--    ayer y todavia no esta en el kardex). A partir de ahi se descuenta solo con lo que se facture en el
--    portal y se suma lo que llegue.
--  * Marcar "Hay en inventario" o "Ya lo pedi" no descuenta nada: solo la factura.
--  * Para volver al kardex, se borra el conteo.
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

drop function if exists public.inventario_actual(text[]);
create or replace function public.inventario_actual(p_claves text[])
returns table (clave text, nombre text, um text, existencia numeric, en_kardex boolean, contado_at timestamptz, contado_por text)
language plpgsql stable security definer set search_path = public as $$
declare c public.plan_cortes;
begin
  if not (public.is_buyer() or public.is_sales_manager() or public.is_gerente()) then raise exception 'Sin permiso' using errcode = '42501'; end if;
  select * into c from public.plan_cortes order by fecha desc limit 1;
  return query
    with k as (select distinct upper(trim(x)) as clave from unnest(coalesce(p_claves, '{}')) x where trim(coalesce(x, '')) <> ''),
    b as (
      -- Base: lo contado a mano (si hay) o el corte de Microsip.
      select k.clave, ic.existencia as contado, ic.contado_at, pr.nombre as contado_por,
             coalesce(ie.existencia, pe.existencia, 0) as corte, (ie.clave is not null or pe.clave is not null) as en_kardex,
             coalesce(ie.nombre, pa.nombre, ar.nombre) as nombre, coalesce(ie.um, pa.um) as um
        from k
        left join public.inv_conteos ic on ic.clave = k.clave
        left join public.profiles pr on pr.id = ic.contado_por
        left join public.inv_existencias ie on ie.corte_id = c.id and upper(trim(ie.clave)) = k.clave
        left join public.plan_existencias pe on pe.corte_id = c.id and upper(trim(pe.clave)) = k.clave
        left join public.plan_articulos pa on upper(trim(pa.clave)) = k.clave
        left join lateral (select a3.nombre from public.articulos a3 where upper(trim(a3.clave)) = k.clave limit 1) ar on true
    )
    select b.clave, b.nombre, b.um,
           case when b.contado is not null then b.contado else b.corte end
             -- Lo facturado en el portal despues del conteo (o del corte). Marcar "hay en inventario" no descuenta: solo la factura.
             - coalesce((select sum(vl.cantidad) from public.venta_lineas vl
                           join public.ventas v on v.id = vl.venta_id
                           join public.articulos a2 on a2.id = vl.articulo_id
                          where upper(trim(a2.clave)) = b.clave and v.tipo = 'venta' and v.cancelada_at is null
                            and case when b.contado is not null then v.created_at > b.contado_at else v.fecha > c.fecha end), 0)
             + coalesce((select sum(ol.recibido) from public.plan_oc_lineas ol
                          where upper(trim(ol.clave)) = b.clave
                            and case when b.contado is not null then ol.recibido_fecha > (b.contado_at at time zone 'America/Chihuahua')::date else ol.recibido_fecha > c.fecha end), 0),
           b.en_kardex or b.contado is not null, b.contado_at, b.contado_por
      from b;
end $$;
revoke all on function public.inventario_actual(text[]) from public, anon;
grant execute on function public.inventario_actual(text[]) to authenticated;

commit;
