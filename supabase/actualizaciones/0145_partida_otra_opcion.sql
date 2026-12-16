-- =============================================================================
-- 0145_partida_otra_opcion.sql   (requiere 0007)
-- OTRA OPCION DE UNA PARTIDA (comprador)
--  * Si el comprador encuentra dos o tres precios para lo mismo, agrega "otra opcion" de la partida:
--    se crea una partida nueva con los mismos datos (producto, cantidad, talla, notas y referencias),
--    con el siguiente folio (ej. COT-2026-0016-02), y se cotiza como cualquier otra.
--  * La puede quitar mientras siga sin cotizar.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.quote_items add column if not exists opcion_de uuid references public.quote_items(id) on delete set null;

-- quote_items_guard (igual que en 0007_vigencia_revisiones.sql, salvo las opciones del comprador)
create or replace function public.quote_items_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_req public.request_status; v_max smallint; v_req_at timestamptz;
begin
  select estado into v_req from public.quote_requests
   where id = case when TG_OP = 'INSERT' then new.request_id else old.request_id end;

  if TG_OP = 'INSERT' then
    if v_req <> 'borrador' and coalesce(current_setting('esc.partida_opcion', true), '') <> 'on' then
      raise exception 'No se pueden agregar partidas a una solicitud enviada';
    end if;
    if new.estado <> 'pendiente' then raise exception 'Estado inicial invalido'; end if;
    return new;
  end if;

  if new.request_id <> old.request_id then raise exception 'No se puede cambiar la solicitud'; end if;

  if v_req = 'borrador' then
    if new.estado <> 'pendiente' or new.not_found_note is not null
       or new.first_response_at is not null or new.response_business_hours is not null then
      raise exception 'Una partida en borrador no puede tener respuesta';
    end if;
    return new;
  end if;

  -- Solicitud enviada: el contenido capturado por el vendedor es fijo.
  if new.producto is distinct from old.producto or new.descripcion is distinct from old.descripcion
     or new.cantidad is distinct from old.cantidad or new.unidad is distinct from old.unidad
     or new.talla is distinct from old.talla or new.notas is distinct from old.notas
     or new.posicion <> old.posicion or new.folio is distinct from old.folio then
    raise exception 'El contenido de una partida enviada no se puede modificar';
  end if;

  if new.estado <> old.estado then
    if not (
      (old.estado = 'pendiente' and new.estado in ('cotizada', 'no_encontrada', 'esperando_aclaracion')) or
      (old.estado = 'no_encontrada' and new.estado in ('cotizada', 'esperando_aclaracion')) or
      (old.estado = 'cotizada' and new.estado in ('enviada_cliente', 'actualizacion_solicitada')) or
      (old.estado = 'enviada_cliente' and new.estado = 'actualizacion_solicitada') or
      (old.estado = 'actualizacion_solicitada' and new.estado in ('cotizada', 'esperando_aclaracion')) or
      (old.estado = 'esperando_aclaracion' and new.estado in ('pendiente', 'no_encontrada', 'actualizacion_solicitada'))
    ) then
      raise exception 'Transicion de estado invalida: % -> %', old.estado, new.estado;
    end if;

    select coalesce(max(version), 0) into v_max from public.item_quotes where item_id = new.id;
    if new.estado = 'cotizada' then
      if v_max = 0 then raise exception 'No hay cotizacion registrada para la partida'; end if;
      if old.estado = 'actualizacion_solicitada' then
        select requested_at into v_req_at from public.item_update_requests where item_id = new.id order by requested_at desc limit 1;
        if not exists (select 1 from public.item_quotes where item_id = new.id and quoted_at >= v_req_at and version > 1) then
          raise exception 'No hay una version nueva de la cotizacion';
        end if;
      end if;
    end if;
    if new.estado = 'enviada_cliente' and not exists (
         select 1 from public.item_dispatch where item_id = new.id and quote_version = v_max) then
      raise exception 'No hay registro de envio al cliente para la version vigente';
    end if;
    if new.estado = 'actualizacion_solicitada' and not exists (
         select 1 from public.item_update_requests where item_id = new.id and resolved_at is null) then
      raise exception 'No hay una solicitud de actualizacion abierta';
    end if;
  elsif old.estado in ('cotizada', 'enviada_cliente')
        and (new.not_found_note is distinct from old.not_found_note) then
    raise exception 'Una partida cotizada no se puede editar';
  end if;

  if new.first_response_at is distinct from old.first_response_at and old.first_response_at is not null then
    raise exception 'first_response_at no se puede cambiar';
  end if;
  return new;
end $$;

-- quote_items_delete_guard (igual que en 0002_guards.sql, salvo las opciones del comprador)
create or replace function public.quote_items_delete_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.quote_requests where id = old.request_id and estado <> 'borrador')
     and coalesce(current_setting('esc.partida_opcion', true), '') <> 'on' then
    raise exception 'No se pueden borrar partidas de una solicitud enviada';
  end if;
  return old;
end $$;

-- item_references_guard (igual que en 0002_guards.sql, salvo las opciones del comprador)
create or replace function public.item_references_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_item uuid := case when TG_OP = 'DELETE' then old.item_id else new.item_id end;
begin
  if TG_OP = 'UPDATE' then raise exception 'Las referencias no se editan'; end if;
  if exists (
    select 1 from public.quote_items i join public.quote_requests r on r.id = i.request_id
     where i.id = v_item and r.estado <> 'borrador'
  ) and coalesce(current_setting('esc.partida_opcion', true), '') <> 'on' then
    raise exception 'Las referencias de una solicitud enviada no se pueden modificar';
  end if;
  return case when TG_OP = 'DELETE' then old else new end;
end $$;

create or replace function public.partida_otra_opcion(p_item uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare it public.quote_items; rq public.quote_requests; v_base public.quote_items; v_pos integer; v_n integer; v_id uuid;
begin
  if not public.is_buyer() then raise exception 'Solo compras agrega opciones' using errcode = '42501'; end if;
  select * into it from public.quote_items where id = p_item;
  if it.id is null then raise exception 'Partida no encontrada'; end if;
  select * into rq from public.quote_requests where id = it.request_id for update;
  if rq.estado = 'borrador' then raise exception 'La solicitud todavia no se envia'; end if;
  -- Las opciones cuelgan de la partida original.
  select * into v_base from public.quote_items where id = coalesce(it.opcion_de, it.id);
  select count(*) into v_n from public.quote_items where opcion_de = v_base.id;
  if v_n >= 5 then raise exception 'Ya tiene 6 opciones'; end if;
  select coalesce(max(posicion), 0) + 1 into v_pos from public.quote_items where request_id = rq.id;
  perform set_config('esc.partida_opcion', 'on', true);
  insert into public.quote_items (request_id, folio, posicion, producto, descripcion, cantidad, unidad, talla, notas, opcion_de)
  values (rq.id, rq.folio || '-' || lpad(v_pos::text, 2, '0'), v_pos, v_base.producto, v_base.descripcion, v_base.cantidad, v_base.unidad, v_base.talla,
          left('Opción ' || (v_n + 2) || ' de la partida ' || coalesce(v_base.folio, '') || coalesce('. ' || nullif(trim(v_base.notas), ''), ''), 2000),
          v_base.id)
  returning id into v_id;
  insert into public.item_references (item_id, tipo, url) select v_id, tipo, url from public.item_references where item_id = v_base.id;
  perform set_config('esc.partida_opcion', '', true);
  return v_id;
end $$;
revoke all on function public.partida_otra_opcion(uuid) from public, anon;
grant execute on function public.partida_otra_opcion(uuid) to authenticated;

create or replace function public.partida_quitar_opcion(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare it public.quote_items;
begin
  if not public.is_buyer() then raise exception 'Solo compras quita opciones' using errcode = '42501'; end if;
  select * into it from public.quote_items where id = p_item for update;
  if it.id is null then raise exception 'Partida no encontrada'; end if;
  if it.opcion_de is null then raise exception 'Solo se quitan las opciones que agrego compras'; end if;
  if it.estado <> 'pendiente' or exists (select 1 from public.item_quotes where item_id = it.id) then
    raise exception 'Esa opcion ya se cotizo: ya no se puede quitar';
  end if;
  perform set_config('esc.partida_opcion', 'on', true);
  delete from public.item_references where item_id = it.id;
  delete from public.quote_items where id = it.id;
  perform set_config('esc.partida_opcion', '', true);
end $$;
revoke all on function public.partida_quitar_opcion(uuid) from public, anon;
grant execute on function public.partida_quitar_opcion(uuid) to authenticated;

commit;
