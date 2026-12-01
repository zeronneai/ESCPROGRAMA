-- =============================================================================
-- 0115_factura_entregada_una_vez.sql   (requiere 0070 y 0108)
-- UNA FACTURA SE ENTREGA UNA SOLA VEZ (AUNQUE ESTE REPETIDA EN EL PORTAL)
--  * Si una factura (mismo folio) ya se entrego o recibio en Recepcion, nadie mas la puede volver a
--    entregar, aunque este capturada otra vez en la bitacora de otra persona.
--  * A quien la tiene repetida ya no le sale "por entregar".
--  * Al identificar un pago con una factura de antes de noviembre: si ese folio ya esta en el portal a
--    nombre de otro vendedor, ya no se crea otra copia (avisa de quien es).
--  * Nadie puede subir o capturar dos veces la misma factura (mismo folio), sea de su bitacora o de otro:
--    avisa de quien es. Las repetidas que ya existan se listan al final para limpiarlas.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

-- No se entrega dos veces el mismo folio.
create or replace function public.factura_recepcion_unica_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_folio text; v_quien text;
begin
  if new.estado = 'rechazada' then return new; end if;
  select public.folio_norm(factura) into v_folio from public.ventas where id = new.venta_id;
  if coalesce(v_folio, '') = '' then return new; end if;
  select p.nombre into v_quien
    from public.factura_recepcion r
    join public.ventas v on v.id = r.venta_id
    join public.profiles p on p.id = r.vendedor_id
   where r.estado <> 'rechazada' and r.venta_id <> new.venta_id and r.id <> new.id
     and public.folio_norm(v.factura) = v_folio
   limit 1;
  if v_quien is not null then
    raise exception 'La factura % ya la entrego %', (select factura from public.ventas where id = new.venta_id), v_quien;
  end if;
  return new;
end $$;
revoke all on function public.factura_recepcion_unica_trg() from public, anon, authenticated;
drop trigger if exists factura_recepcion_unica on public.factura_recepcion;
create trigger factura_recepcion_unica before insert or update of estado on public.factura_recepcion
  for each row execute function public.factura_recepcion_unica_trg();

-- Folios de mis facturas que ya entrego otra persona (para no mostrarlas "por entregar").
create or replace function public.recepcion_folios_ya_entregados() returns setof text
language sql stable security definer set search_path = public as $$
  select distinct public.folio_norm(v.factura)
    from public.factura_recepcion r join public.ventas v on v.id = r.venta_id
   where r.estado <> 'rechazada'
     and public.folio_norm(v.factura) in (select public.folio_norm(m.factura) from public.ventas m
                                           where m.vendedor_id = auth.uid() and m.factura is not null and m.cancelada_at is null);
$$;
revoke all on function public.recepcion_folios_ya_entregados() from public, anon;
grant execute on function public.recepcion_folios_ya_entregados() to authenticated;

-- Factura de antes de noviembre: si ya existe a nombre de otro vendedor no se duplica.
create or replace function public.venta_anterior_crear(p_folio text, p_total numeric, p_moneda public.currency default 'MXN', p_fecha date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_cli uuid; v_folio text := upper(trim(coalesce(p_folio, ''))); v_otro text;
begin
  if not public.is_seller() then raise exception 'Solo los vendedores' using errcode = '42501'; end if;
  if length(v_folio) < 2 or length(v_folio) > 40 then raise exception 'Folio invalido'; end if;
  if p_fecha is not null and (p_fecha >= date '2026-11-01' or p_fecha < date '2015-01-01') then raise exception 'La fecha de la factura % debe ser de antes de noviembre 2026', v_folio; end if;
  if coalesce(p_total, 0) <= 0 or p_total > 999999999 then raise exception 'Pon el total neto de la factura %', v_folio; end if;
  select id into v_id from public.ventas
   where vendedor_id = auth.uid() and tipo = 'venta' and cancelada_at is null and public.folio_norm(factura) = public.folio_norm(v_folio)
   order by created_at desc limit 1;
  if v_id is not null then return v_id; end if;
  select p.nombre into v_otro from public.ventas v join public.profiles p on p.id = v.vendedor_id
   where v.tipo = 'venta' and v.cancelada_at is null and public.folio_norm(v.factura) = public.folio_norm(v_folio) limit 1;
  if v_otro is not null then raise exception 'La factura % ya esta en el portal a nombre de %', v_folio, v_otro; end if;
  select id into v_cli from public.customers where lower(nombre) = lower('FACTURA ANTERIOR A NOVIEMBRE (SIN CLIENTE)');
  insert into public.ventas (vendedor_id, customer_id, fecha, factura, monto, subtotal, moneda, origen, anterior, comentarios)
  values (auth.uid(), v_cli, coalesce(p_fecha, date '2026-10-31'), v_folio, p_total, round(p_total / 1.16, 2), p_moneda, 'vendedor', true,
          'Factura anterior a noviembre: se capturo solo con folio y total neto (' || p_total || ' con IVA) al identificar un pago.')
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.venta_anterior_crear(text, numeric, public.currency, date) from public, anon;
grant execute on function public.venta_anterior_crear(text, numeric, public.currency, date) to authenticated;

-- Un folio de factura solo puede estar una vez en el portal (ventas no canceladas).
create or replace function public.ventas_folio_unico_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_quien text;
begin
  if new.tipo <> 'venta' or new.cancelada_at is not null or coalesce(public.folio_norm(new.factura), '') = '' then return new; end if;
  if TG_OP = 'UPDATE' and public.folio_norm(new.factura) = public.folio_norm(old.factura) and old.cancelada_at is null then return new; end if;
  select coalesce(p.nombre, 'otro vendedor') into v_quien
    from public.ventas v left join public.profiles p on p.id = v.vendedor_id
   where v.id <> new.id and v.tipo = 'venta' and v.cancelada_at is null
     and public.folio_norm(v.factura) = public.folio_norm(new.factura)
   limit 1;
  if v_quien is not null then
    raise exception 'La factura % ya esta en el portal (de %). No se puede subir dos veces.', new.factura, v_quien;
  end if;
  return new;
end $$;
revoke all on function public.ventas_folio_unico_trg() from public, anon, authenticated;
drop trigger if exists ventas_folio_unico on public.ventas;
create trigger ventas_folio_unico before insert or update of factura, cancelada_at, tipo on public.ventas
  for each row execute function public.ventas_folio_unico_trg();

commit;

-- Facturas que ya estaban repetidas (para limpiarlas): folio, a nombre de quien y si ya se entrego.
select v.factura, p.nombre as vendedor, v.fecha, v.monto, v.origen,
       coalesce((select r.estado from public.factura_recepcion r where r.venta_id = v.id and r.estado <> 'rechazada' limit 1), 'sin entregar') as recepcion
  from public.ventas v join public.profiles p on p.id = v.vendedor_id
 where v.tipo = 'venta' and v.cancelada_at is null and v.factura is not null
   and public.folio_norm(v.factura) in (select public.folio_norm(x.factura) from public.ventas x
                                         where x.tipo = 'venta' and x.cancelada_at is null and x.factura is not null
                                         group by public.folio_norm(x.factura) having count(*) > 1)
 order by public.folio_norm(v.factura), v.created_at;
