-- =============================================================================
-- 0108_facturas_anteriores.sql   (requiere 0105)
-- IDENTIFICAR PAGOS DE FACTURAS DE ANTES DE NOVIEMBRE
--  * Al identificar un pago, si la factura es de antes de noviembre y no esta en la bitacora, el vendedor
--    solo pone el folio, la fecha de la factura y el total neto (con IVA). No tiene que subir el PDF.
--  * Se guarda en su bitacora como "factura anterior" (con su fecha, sin cliente ni articulos), queda
--    pagada con la fecha del abono y ya la puede entregar en Recepcion de facturas.
--  * No cuenta para las metas del mes (es de antes) ni genera comision en el portal (no trae articulos).
--  * Las de noviembre en adelante se siguen subiendo con su PDF, como hasta ahora.
-- Se puede volver a correr (si ya la corriste, correla otra vez para pedir tambien la fecha).
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.ventas add column if not exists anterior boolean not null default false;

-- Cliente comodin para las facturas anteriores (no sale en las listas de clientes).
insert into public.customers (nombre, tipo, tipo_inicial, activo)
values ('FACTURA ANTERIOR A NOVIEMBRE (SIN CLIENTE)', 'cliente', 'cliente', false)
on conflict do nothing;

drop function if exists public.venta_anterior_crear(text, numeric, public.currency);
create or replace function public.venta_anterior_crear(p_folio text, p_total numeric, p_moneda public.currency default 'MXN', p_fecha date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_cli uuid; v_folio text := upper(trim(coalesce(p_folio, '')));
begin
  if not public.is_seller() then raise exception 'Solo los vendedores' using errcode = '42501'; end if;
  if length(v_folio) < 2 or length(v_folio) > 40 then raise exception 'Folio invalido'; end if;
  if p_fecha is not null and (p_fecha >= date '2026-11-01' or p_fecha < date '2015-01-01') then raise exception 'La fecha de la factura % debe ser de antes de noviembre 2026', v_folio; end if;
  if coalesce(p_total, 0) <= 0 or p_total > 999999999 then raise exception 'Pon el total neto de la factura %', v_folio; end if;
  -- Si ya esta en su bitacora, no se duplica.
  select id into v_id from public.ventas
   where vendedor_id = auth.uid() and tipo = 'venta' and cancelada_at is null and public.folio_norm(factura) = public.folio_norm(v_folio)
   order by created_at desc limit 1;
  if v_id is not null then return v_id; end if;
  select id into v_cli from public.customers where lower(nombre) = lower('FACTURA ANTERIOR A NOVIEMBRE (SIN CLIENTE)');
  insert into public.ventas (vendedor_id, customer_id, fecha, factura, monto, subtotal, moneda, origen, anterior, comentarios)
  values (auth.uid(), v_cli, coalesce(p_fecha, date '2026-10-31'), v_folio, round(p_total / 1.16, 2), round(p_total / 1.16, 2), p_moneda, 'vendedor', true,
          'Factura anterior a noviembre: se capturo solo con folio y total neto (' || p_total || ' con IVA) al identificar un pago.')
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.venta_anterior_crear(text, numeric, public.currency, date) from public, anon;
grant execute on function public.venta_anterior_crear(text, numeric, public.currency, date) to authenticated;

commit;
