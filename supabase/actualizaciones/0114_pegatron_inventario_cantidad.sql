-- =============================================================================
-- 0114_pegatron_inventario_cantidad.sql   (requiere 0113)
-- PEDIDOS PEGATRON: CUANTO HAY EN INVENTARIO
--  * Al marcar "Hay en inventario" el comprador pone cuantos hay. Queda guardado en el renglon.
--  * Si alcanza, el renglon queda surtido del almacen (ya no sale por pedir).
--  * Si no alcanza, se queda por pedir solo lo que falta.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.pegatron_oc_lineas add column if not exists inventario_cantidad numeric(14, 3) check (inventario_cantidad is null or inventario_cantidad >= 0);

drop function if exists public.pegatron_inventario(uuid, boolean);
create or replace function public.pegatron_inventario(p_linea uuid, p_si boolean, p_cantidad numeric default null) returns void
language plpgsql security definer set search_path = public as $$
declare l public.pegatron_oc_lineas; o public.pegatron_oc; v_hay numeric; v_completo boolean;
begin
  if not public.is_buyer() then raise exception 'Solo el comprador marca lo que hay en inventario' using errcode = '42501'; end if;
  select * into l from public.pegatron_oc_lineas where id = p_linea for update;
  if l.id is null then raise exception 'Renglon no encontrado'; end if;
  v_hay := case when p_si then least(coalesce(p_cantidad, l.cantidad), l.cantidad) end;
  if p_si and (v_hay is null or v_hay <= 0) then raise exception 'Pon cuantos hay en inventario'; end if;
  v_completo := p_si and v_hay >= l.cantidad;
  update public.pegatron_oc_lineas
     set inventario_cantidad = v_hay,
         de_inventario = v_completo,
         pedido_at = case when v_completo then now() end,
         pedido_por = case when v_completo then auth.uid() end,
         pedido_nombre = case when v_completo then public.my_name() end
   where id = p_linea
   returning * into l;
  select * into o from public.pegatron_oc where id = l.oc_id;
  if p_si then
    perform public.notify_role('jefe_ventas', 'pegatron_pedido', 'Hay en inventario: ' || l.articulo_esc,
      'OC Pegatron ' || o.po_numero || ' · hay ' || trim(to_char(v_hay, 'FM999,999,990.###')) || ' de ' || trim(to_char(l.cantidad, 'FM999,999,990.###')) || coalesce(' ' || l.unidad, '')
        || case when v_completo then ' (se surte del almacén)' else ' (lo demás se pide)' end,
      '/pedidos-pegatron/' || o.id, o.id);
  end if;
end $$;
revoke all on function public.pegatron_inventario(uuid, boolean, numeric) from public, anon;
grant execute on function public.pegatron_inventario(uuid, boolean, numeric) to authenticated;

-- "Ya lo pedi" quita lo apartado del inventario solo si se quita el pedido completo.
create or replace function public.pegatron_pedido(p_linea uuid, p_pedido boolean) returns void
language plpgsql security definer set search_path = public as $$
declare l public.pegatron_oc_lineas; o public.pegatron_oc;
begin
  if not public.is_buyer() then raise exception 'Solo el comprador marca lo pedido' using errcode = '42501'; end if;
  update public.pegatron_oc_lineas
     set pedido_at = case when p_pedido then now() end,
         pedido_por = case when p_pedido then auth.uid() end,
         pedido_nombre = case when p_pedido then public.my_name() end,
         de_inventario = false,
         inventario_cantidad = case when p_pedido then inventario_cantidad end
   where id = p_linea
   returning * into l;
  if l.id is null then raise exception 'Renglon no encontrado'; end if;
  select * into o from public.pegatron_oc where id = l.oc_id;
  if p_pedido then
    perform public.notify_role('jefe_ventas', 'pegatron_pedido', 'Ya se pidió: ' || l.articulo_esc,
      'OC Pegatron ' || o.po_numero || ' · ' || trim(to_char(l.cantidad - coalesce(l.inventario_cantidad, 0), 'FM999,999,990.###')) || coalesce(' ' || l.unidad, '')
        || case when coalesce(l.inventario_cantidad, 0) > 0 then ' (' || trim(to_char(l.inventario_cantidad, 'FM999,999,990.###')) || ' del almacén)' else '' end,
      '/pedidos-pegatron/' || o.id, o.id);
  end if;
end $$;
revoke all on function public.pegatron_pedido(uuid, boolean) from public, anon;
grant execute on function public.pegatron_pedido(uuid, boolean) to authenticated;

commit;
