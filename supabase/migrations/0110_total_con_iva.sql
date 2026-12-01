-- =============================================================================
-- 0110_total_con_iva.sql   (requiere 0108 y 0109)
-- CORRECCION: EL MONTO DE LAS FACTURAS YA ES EL TOTAL CON IVA
--  * En el portal el monto de cada factura es su TOTAL (con IVA). 0108 y 0109 lo tomaban como si fuera sin IVA:
--      - las facturas de antes de noviembre se guardaban sin IVA (en Recepcion se veian sin IVA);
--      - el abono parcial se comparaba contra el total x 1.16 (descontaba de menos).
--  * Esto corrige las funciones y lo que ya se haya guardado:
--      - facturas anteriores: el monto pasa a ser el total con IVA que puso el vendedor;
--      - abonos parciales: se vuelven a calcular con el total correcto.
-- Se puede volver a correr.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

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
  values (auth.uid(), v_cli, coalesce(p_fecha, date '2026-10-31'), v_folio, p_total, round(p_total / 1.16, 2), p_moneda, 'vendedor', true,
          'Factura anterior a noviembre: se capturo solo con folio y total neto (' || p_total || ' con IVA) al identificar un pago.')
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.venta_anterior_crear(text, numeric, public.currency, date) from public, anon;
grant execute on function public.venta_anterior_crear(text, numeric, public.currency, date) to authenticated;

create or replace function public.conciliacion_parcial_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v public.ventas; m public.conciliacion_movimientos;
  v_total numeric; v_tc numeric; v_resto numeric; v_falta numeric; v_usa numeric; v_nuevo numeric;
begin
  if TG_OP = 'DELETE' then
    -- Se solto el pago: regresa lo que este abono habia descontado (si la factura no se termino de pagar).
    if old.abono_pct > 0 and old.venta_id is not null then
      update public.ventas set porcentaje_cobrado = greatest(0, porcentaje_cobrado - old.abono_pct)
       where id = old.venta_id and porcentaje_cobrado < 100;
    end if;
    return old;
  end if;
  if not new.parcial or new.venta_id is null or new.abono_pct is not null then return new; end if;
  select * into v from public.ventas where id = new.venta_id;
  select * into m from public.conciliacion_movimientos where id = new.movimiento_id;
  if v.id is null or m.id is null or coalesce(v.monto, 0) <= 0 or v.porcentaje_cobrado >= 100 then return new; end if;
  v_total := v.monto; -- monto es el total de la factura (con IVA)
  -- Lo que queda del abono (si el mismo pago es abono de varias facturas, se van llenando en orden).
  v_resto := m.monto - coalesce((select sum(abono_monto) from public.conciliacion_facturas
                                  where movimiento_id = m.id and id <> new.id and abono_monto is not null), 0);
  if v_resto <= 0 then return new; end if;
  if m.moneda::text <> v.moneda::text then
    v_tc := coalesce(v.tipo_cambio, (select usd_mxn from public.tipo_cambio_para(m.fecha) limit 1));
    if v_tc is null or v_tc <= 0 then return new; end if;
    v_resto := case when m.moneda::text = 'USD' then v_resto * v_tc else v_resto / v_tc end;
  end if;
  v_falta := v_total * (1 - v.porcentaje_cobrado / 100);
  v_usa := least(v_resto, v_falta);
  v_nuevo := least(99.99, round(v.porcentaje_cobrado + v_usa / v_total * 100, 2));
  update public.ventas set porcentaje_cobrado = v_nuevo where id = v.id;
  new.abono_pct := v_nuevo - v.porcentaje_cobrado;
  new.abono_monto := round(case when m.moneda::text <> v.moneda::text then (case when m.moneda::text = 'USD' then v_usa / v_tc else v_usa * v_tc end) else v_usa end, 2);
  return new;
end $$;
revoke all on function public.conciliacion_parcial_trg() from public, anon, authenticated;

drop trigger if exists conciliacion_parcial on public.conciliacion_facturas;
create trigger conciliacion_parcial before insert or update of parcial, venta_id or delete on public.conciliacion_facturas
  for each row execute function public.conciliacion_parcial_trg();


drop trigger if exists conciliacion_parcial on public.conciliacion_facturas;
create trigger conciliacion_parcial before insert or update of parcial, venta_id or delete on public.conciliacion_facturas
  for each row execute function public.conciliacion_parcial_trg();

-- Facturas anteriores guardadas sin IVA: el monto es el total con IVA (el subtotal ya estaba sin IVA).
update public.ventas set monto = round(subtotal * 1.16, 2)
 where anterior and subtotal is not null and monto = subtotal;

-- Abonos parciales: quita lo que se desconto mal y vuelve a aplicarlo con el total correcto.
update public.ventas v set porcentaje_cobrado = greatest(0, v.porcentaje_cobrado - x.pct)
  from (select venta_id, sum(abono_pct) as pct from public.conciliacion_facturas
         where parcial and abono_pct is not null and venta_id is not null group by venta_id) x
 where v.id = x.venta_id and v.porcentaje_cobrado < 100;
update public.conciliacion_facturas set abono_pct = null, abono_monto = null where parcial and abono_pct is not null;
update public.conciliacion_facturas set parcial = true where parcial and venta_id is not null and abono_pct is null;

commit;
