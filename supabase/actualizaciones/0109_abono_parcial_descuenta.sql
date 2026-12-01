-- =============================================================================
-- 0109_abono_parcial_descuenta.sql   (requiere 0105)
-- EL ABONO PARCIAL DESCUENTA LO QUE FALTA DE LA FACTURA (SIN PONER PORCENTAJES)
--  * Cuando un pago se identifica como abono parcial, el % cobrado de la factura sube solo:
--    abono (con IVA) / total de la factura con IVA (lo de la factura sin IVA x 1.16).
--    Ej. factura de $10,000 + IVA = $11,600; abono de $4,640 -> lleva 40% cobrado, falta $6,960.
--  * Asi la cartera vencida y "por cobrar" muestran solo lo que realmente falta.
--  * La factura no queda pagada con un abono parcial (maximo 99.99%) ni se pide la comision; queda pagada
--    con el ultimo abono, como hasta ahora.
--  * Si el pago viene en otra moneda se convierte con el tipo de cambio de la factura (o el del dia del pago).
--  * Si se suelta el pago, se regresa lo que ese abono habia descontado.
--  * Los abonos parciales que ya estaban identificados se aplican al correr este archivo.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.conciliacion_facturas add column if not exists abono_pct numeric(6, 2);
alter table public.conciliacion_facturas add column if not exists abono_monto numeric(14, 2);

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
  v_total := v.monto * 1.16;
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

-- Los abonos parciales que ya estaban identificados.
update public.conciliacion_facturas set parcial = true where parcial and venta_id is not null and abono_pct is null;

commit;
