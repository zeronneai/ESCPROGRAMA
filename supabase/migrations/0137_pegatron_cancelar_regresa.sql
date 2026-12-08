-- =============================================================================
-- 0137_pegatron_cancelar_regresa.sql   (requiere 0119)
-- PEDIDOS PEGATRON: CANCELAR UNA COMPRA LA REGRESA A "POR PEDIR"
--  * Antes, al cancelar una compra de "Por recibir", sus renglones se quedaban marcados como pedidos
--    y el articulo ya no salia en ningun lado.
--  * Ahora, si no queda otra compra viva de esos renglones, vuelven a "Por pedir".
--  * Arregla las que ya se cancelaron asi: vuelven a salir por pedir.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create or replace function public.pegatron_lineas_sin_compra(p_lineas uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.pegatron_oc_lineas l
     set pedido_at = null, pedido_por = null, pedido_nombre = null
   where l.id = any (coalesce(p_lineas, '{}')) and l.pedido_at is not null and not l.de_inventario
     and not exists (select 1 from public.pegatron_compras c where c.cancelado_at is null and l.id = any (c.lineas));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.pegatron_lineas_sin_compra(uuid[]) from public, anon, authenticated;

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
    -- Si ya no queda otra compra viva de esos renglones, vuelven a "Por pedir".
    perform public.pegatron_lineas_sin_compra(x.lineas);
  else
    raise exception 'Accion invalida';
  end if;
end $$;
revoke all on function public.pegatron_compra_recibir(uuid, numeric, text) from public, anon;
grant execute on function public.pegatron_compra_recibir(uuid, numeric, text) to authenticated;

commit;

-- Las que ya se cancelaron y dejaron renglones marcados como pedidos.
select public.pegatron_lineas_sin_compra(array_agg(distinct x)) as renglones_que_regresan_a_por_pedir
  from public.pegatron_compras c, unnest(c.lineas) x where c.cancelado_at is not null;
