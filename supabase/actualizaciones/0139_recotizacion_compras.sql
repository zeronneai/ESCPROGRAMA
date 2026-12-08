-- =============================================================================
-- 0139_recotizacion_compras.sql   (requiere 0017 y 0008)
-- RECOTIZACION: COMPRAS SE ENTERA Y PUEDE DAR MEJOR PRECIO
--  * Cuando el vendedor abre una recotizacion (ej. "El cliente pidio mejor precio"), a Compras le llega
--    un aviso y le sale en sus Pendientes, en "Recotizaciones abiertas".
--  * Compras le da "Dar mejor precio": las partidas enviadas quedan como actualizacion solicitada y las
--    vuelve a cotizar como siempre (con otro costo). El vendedor elige el precio nuevo y la envia.
--  * Si no hace falta otro costo (el vendedor solo elige otro de los 5 precios), Compras no hace nada.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create or replace function public.open_renegotiation(p_request uuid, p_motivo text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.quote_requests; v_id uuid;
begin
  select * into r from public.quote_requests where id = p_request for update;
  if not found or r.vendedor_id <> auth.uid() or not public.is_seller() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'Escribe el motivo de la recotizacion'; end if;
  if public.open_renegotiation_id(p_request) is not null then raise exception 'Ya hay una recotizacion abierta'; end if;
  if not exists (select 1 from public.item_dispatch d join public.quote_items i on i.id = d.item_id where i.request_id = p_request) then
    raise exception 'Primero registra el envio de la cotizacion al cliente';
  end if;
  if exists (
    select 1 from public.quote_items i
      join lateral (select * from public.item_quotes q where q.item_id = i.id order by version desc limit 1) q on true
     where i.request_id = p_request and q.valid_until is not null and q.valid_until < now()
  ) then
    raise exception 'La vigencia vencio: solicita actualizacion de costos antes de recotizar';
  end if;
  insert into public.quote_renegotiations (request_id, motivo, abierta_por)
  values (p_request, trim(p_motivo), auth.uid()) returning id into v_id;
  -- Compras se entera: puede dar mejor precio desde sus Pendientes.
  perform public.notify_role('comprador', 'recotizacion', 'Recotización ' || coalesce(r.folio, ''),
    'El vendedor abrió una recotización: ' || trim(p_motivo), '/comprador/solicitudes/' || p_request, p_request);
  return v_id;
end $$;

create or replace function public.recotizacion_mejor_precio(p_request uuid, p_nota text default null) returns int
language plpgsql security definer set search_path = public as $$
declare r public.quote_requests; g public.quote_renegotiations; it record; v_sla integer; n int := 0;
begin
  if not public.is_buyer() then raise exception 'Solo Compras da mejor precio' using errcode = '42501'; end if;
  select * into r from public.quote_requests where id = p_request;
  if r.id is null then raise exception 'Solicitud no encontrada'; end if;
  select * into g from public.quote_renegotiations where request_id = p_request and cerrada_at is null;
  if g.id is null then raise exception 'Esta cotizacion no tiene una recotizacion abierta'; end if;
  select sla_business_hours into v_sla from public.app_settings;
  for it in
    select i.id, i.folio, (select max(q.version) from public.item_quotes q where q.item_id = i.id) v
      from public.quote_items i
     where i.request_id = p_request and i.estado = 'enviada_cliente'
       and not exists (select 1 from public.item_update_requests u where u.item_id = i.id and u.resolved_at is null)
       and coalesce((select o.resultado::text from public.item_outcomes o where o.item_id = i.id order by o.quote_version desc limit 1), '') not in ('ganada', 'perdida')
  loop
    insert into public.item_update_requests (item_id, quote_version, requested_by, nota, due_at)
    values (it.id, it.v, auth.uid(), left('Recotización: ' || g.motivo || coalesce(' · ' || nullif(trim(p_nota), ''), ''), 500),
            now() + make_interval(hours => coalesce(v_sla, 24)));
    update public.quote_items set estado = 'actualizacion_solicitada' where id = it.id;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'No hay partidas enviadas al cliente para volver a cotizar'; end if;
  perform public.notify_user(r.vendedor_id, 'recotizacion', 'Compras revisa el precio de ' || coalesce(r.folio, ''),
    'Te avisamos cuando tenga el precio nuevo.', '/vendedor/solicitudes/' || p_request, p_request);
  return n;
end $$;
revoke all on function public.recotizacion_mejor_precio(uuid, text) from public, anon;
grant execute on function public.recotizacion_mejor_precio(uuid, text) to authenticated;

commit;
