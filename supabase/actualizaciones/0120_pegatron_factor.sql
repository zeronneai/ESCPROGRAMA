-- =============================================================================
-- 0120_pegatron_factor.sql   (requiere 0117)
-- PEDIDOS PEGATRON: CONVERSION DE UNIDADES (ej. Pegatron pide paquetes de 36 y nosotros contamos piezas)
--  * Cada numero de parte guarda cuantas piezas nuestras trae una unidad de Pegatron (factor).
--  * El inventario se muestra en nuestras piezas y tambien en la unidad de Pegatron (ej. 72 pz = 2 PK).
--  * Las microfibras (48E1-009B000) quedan con 36 piezas por paquete.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.pegatron_partes add column if not exists factor numeric(12, 4) not null default 1 check (factor > 0);
update public.pegatron_partes set factor = 36 where parte = public.pegatron_parte_norm('48E1-009B000');

drop function if exists public.pegatron_parte_guardar(text, text[]);
create or replace function public.pegatron_parte_guardar(p_parte text, p_claves text[], p_factor numeric default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_parte text := public.pegatron_parte_norm(p_parte); v_claves text[];
begin
  if not (public.is_buyer() or public.is_sales_manager()) then raise exception 'Solo la jefa de ventas o el comprador ligan los codigos' using errcode = '42501'; end if;
  if length(v_parte) < 2 then raise exception 'Falta el numero de parte (o el articulo) de Pegatron'; end if;
  if p_factor is not null and p_factor <= 0 then raise exception 'Las piezas por unidad deben ser mayores a 0'; end if;
  select array_agg(distinct upper(trim(c))) into v_claves from unnest(coalesce(p_claves, '{}')) c where trim(coalesce(c, '')) <> '';
  if v_claves is null then
    delete from public.pegatron_partes where parte = v_parte;
    return;
  end if;
  insert into public.pegatron_partes (parte, claves, factor) values (v_parte, v_claves, coalesce(p_factor, 1))
  on conflict (parte) do update set claves = excluded.claves, factor = coalesce(p_factor, public.pegatron_partes.factor), actualizado_por = auth.uid(), actualizado_at = now();
end $$;
revoke all on function public.pegatron_parte_guardar(text, text[], numeric) from public, anon;
grant execute on function public.pegatron_parte_guardar(text, text[], numeric) to authenticated;

commit;
