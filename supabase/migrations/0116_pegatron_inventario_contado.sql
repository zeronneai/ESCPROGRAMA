-- =============================================================================
-- 0116_pegatron_inventario_contado.sql   (requiere 0114)
-- PEDIDOS PEGATRON: GUARDAR CUANTOS HAY DE VERDAD EN EL ALMACEN
--  * Antes se guardaba solo lo que se surte (maximo lo que pide la orden). Ahora tambien se guarda
--    cuantos hay contados en el almacen (ej. hay 10, la orden pide 2: se surten 2 y queda que hay 10).
--  * La jefa de ventas lo ve en la orden y en la lista.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.pegatron_oc_lineas add column if not exists inventario_contado numeric(14, 3) check (inventario_contado is null or inventario_contado >= 0);
update public.pegatron_oc_lineas set inventario_contado = inventario_cantidad where inventario_contado is null and inventario_cantidad is not null;

drop function if exists public.pegatron_inventario(uuid, boolean, numeric);
create or replace function public.pegatron_inventario(p_linea uuid, p_si boolean, p_cantidad numeric default null, p_contado numeric default null) returns void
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
         inventario_contado = case when p_si then greatest(coalesce(p_contado, v_hay), v_hay) end,
         de_inventario = v_completo,
         pedido_at = case when v_completo then now() end,
         pedido_por = case when v_completo then auth.uid() end,
         pedido_nombre = case when v_completo then public.my_name() end
   where id = p_linea
   returning * into l;
  select * into o from public.pegatron_oc where id = l.oc_id;
  if p_si then
    perform public.notify_role('jefe_ventas', 'pegatron_pedido', 'Hay en inventario: ' || l.articulo_esc,
      'OC Pegatron ' || o.po_numero || ' · hay ' || trim(to_char(greatest(coalesce(p_contado, v_hay), v_hay), 'FM999,999,990.###')) || ' en inventario; se surten ' || trim(to_char(v_hay, 'FM999,999,990.###')) || ' de ' || trim(to_char(l.cantidad, 'FM999,999,990.###')) || coalesce(' ' || l.unidad, '')
        || case when v_completo then ' (se surte del almacén)' else ' (lo demás se pide)' end,
      '/pedidos-pegatron/' || o.id, o.id);
  end if;
end $$;
revoke all on function public.pegatron_inventario(uuid, boolean, numeric, numeric) from public, anon;
grant execute on function public.pegatron_inventario(uuid, boolean, numeric, numeric) to authenticated;


commit;
