-- =============================================================================
-- 0113_pegatron_hay_inventario.sql   (requiere 0053)
-- PEDIDOS PEGATRON: "HAY EN INVENTARIO"
--  * Ademas de "Ya lo pedi", el comprador puede marcar un articulo como "Hay en inventario": se surte con
--    lo que hay en el almacen y ya no sale por pedir (ni se suma en la planeacion de compras).
--  * A la jefa de ventas le llega el aviso igual que con lo pedido.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.pegatron_oc_lineas add column if not exists de_inventario boolean not null default false;

-- Ya lo pedi (o quitarlo): deja de ser "de inventario".
create or replace function public.pegatron_pedido(p_linea uuid, p_pedido boolean) returns void
language plpgsql security definer set search_path = public as $$
declare l public.pegatron_oc_lineas; o public.pegatron_oc;
begin
  if not public.is_buyer() then raise exception 'Solo el comprador marca lo pedido' using errcode = '42501'; end if;
  update public.pegatron_oc_lineas
     set pedido_at = case when p_pedido then now() end,
         pedido_por = case when p_pedido then auth.uid() end,
         pedido_nombre = case when p_pedido then public.my_name() end,
         de_inventario = false
   where id = p_linea
   returning * into l;
  if l.id is null then raise exception 'Renglon no encontrado'; end if;
  select * into o from public.pegatron_oc where id = l.oc_id;
  if p_pedido then
    perform public.notify_role('jefe_ventas', 'pegatron_pedido', 'Ya se pidió: ' || l.articulo_esc,
      'OC Pegatron ' || o.po_numero || ' · ' || trim(to_char(l.cantidad, 'FM999,999,990.###')) || coalesce(' ' || l.unidad, ''),
      '/pedidos-pegatron/' || o.id, o.id);
  end if;
end $$;
revoke all on function public.pegatron_pedido(uuid, boolean) from public, anon;
grant execute on function public.pegatron_pedido(uuid, boolean) to authenticated;

-- Hay en inventario (o quitarlo).
create or replace function public.pegatron_inventario(p_linea uuid, p_si boolean) returns void
language plpgsql security definer set search_path = public as $$
declare l public.pegatron_oc_lineas; o public.pegatron_oc;
begin
  if not public.is_buyer() then raise exception 'Solo el comprador marca lo que hay en inventario' using errcode = '42501'; end if;
  update public.pegatron_oc_lineas
     set pedido_at = case when p_si then now() end,
         pedido_por = case when p_si then auth.uid() end,
         pedido_nombre = case when p_si then public.my_name() end,
         de_inventario = p_si
   where id = p_linea
   returning * into l;
  if l.id is null then raise exception 'Renglon no encontrado'; end if;
  select * into o from public.pegatron_oc where id = l.oc_id;
  if p_si then
    perform public.notify_role('jefe_ventas', 'pegatron_pedido', 'Hay en inventario: ' || l.articulo_esc,
      'OC Pegatron ' || o.po_numero || ' · ' || trim(to_char(l.cantidad, 'FM999,999,990.###')) || coalesce(' ' || l.unidad, '') || ' (se surte del almacén)',
      '/pedidos-pegatron/' || o.id, o.id);
  end if;
end $$;
revoke all on function public.pegatron_inventario(uuid, boolean) from public, anon;
grant execute on function public.pegatron_inventario(uuid, boolean) to authenticated;

commit;
