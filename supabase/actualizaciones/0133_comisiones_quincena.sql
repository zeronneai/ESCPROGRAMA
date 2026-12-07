-- =============================================================================
-- 0133_comisiones_quincena.sql   (requiere 0072, 0077 y 0108)
-- COMISIONES POR QUINCENA (CORTES EL 10 Y EL 25 A LAS 10:00 AM; PAGO EL 15 Y EL 30)
--  * Los cortes son el 10 y el 25 a las 10:00 am, y se paga el 15 y el 30 (el dia habil mas cercano).
--    Una factura entra segun el momento en que se REGISTRO como pagada en el portal:
--      - del 25 a las 10:00 am al 10 a las 9:59 am  -> corte del 10, se paga el 15
--      - del 10 a las 10:00 am al 25 a las 9:59 am  -> corte del 25, se paga el 30
--  * Si el pago se identifico tarde en Conciliaciones (-10%), se paga en la quincena siguiente.
--  * La gerente (o el director) marca cada quincena como pagada. Ya pagada, sus facturas no se mueven.
--  * Todo lo que se registro pagado antes del 25 de noviembre a las 10:00 am queda como YA PAGADO.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.ventas
  add column if not exists pagada_at timestamptz,
  add column if not exists comision_corte date;
create index if not exists ventas_comision_corte_idx on public.ventas (comision_corte) where comision_corte is not null;

-- Quincenas ya pagadas.
create table if not exists public.comision_cortes (
  corte date primary key check (extract(day from corte) in (10, 25)),
  pagada_at timestamptz not null default now(),
  pagada_por uuid references public.profiles (id)
);
alter table public.comision_cortes enable row level security;
drop policy if exists comision_cortes_select on public.comision_cortes;
create policy comision_cortes_select on public.comision_cortes for select to authenticated using (true);
grant select on public.comision_cortes to authenticated;

-- Corte (10 o 25) al que entra algo registrado pagado en ese momento (se paga el 15 o el 30).
create or replace function public.corte_de(p timestamptz) returns date
language plpgsql stable set search_path = public as $$
declare l timestamp := p at time zone coalesce((select timezone from public.app_settings limit 1), 'America/Chihuahua');
        d integer := extract(day from l); t time := l::time; m date := date_trunc('month', l)::date;
begin
  if d < 10 or (d = 10 and t < time '10:00') then return m + 9; end if;
  if d < 25 or (d = 25 and t < time '10:00') then return m + 24; end if;
  return (m + interval '1 month')::date + 9;
end $$;

create or replace function public.corte_siguiente(p date) returns date
language sql immutable as $$
  select case when extract(day from p) = 10 then p + 15 else (date_trunc('month', p) + interval '1 month')::date + 9 end $$;

-- Al registrarse pagada se guarda cuando y en que quincena se paga su comision.
create or replace function public.ventas_comision_corte_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_fija boolean := false;
begin
  -- Las canceladas no se tocan.
  if TG_OP = 'UPDATE' and old.cancelada_at is not null then return new; end if;
  if new.tipo <> 'venta' or new.porcentaje_cobrado < 100 then
    new.pagada_at := null; new.comision_corte := null;
    return new;
  end if;
  if TG_OP = 'UPDATE' and old.porcentaje_cobrado >= 100 and old.comision_corte is not null then
    v_fija := exists (select 1 from public.comision_cortes c where c.corte = old.comision_corte);
  end if;
  -- Carga inicial o ajuste a mano (solo desde el SQL Editor).
  if current_setting('esc.corte_manual', true) = '1' then return new; end if;
  if v_fija then
    new.pagada_at := old.pagada_at; new.comision_corte := old.comision_corte;
    return new;
  end if;
  if TG_OP = 'INSERT' or old.porcentaje_cobrado < 100 then
    new.pagada_at := now();
  elsif old.pagada_at is not null then
    new.pagada_at := old.pagada_at;
  else
    new.pagada_at := coalesce(new.pagada_at, now());
  end if;
  new.comision_corte := public.corte_de(new.pagada_at);
  if coalesce(new.comision_descuento_pct, 0) > 0 then new.comision_corte := public.corte_siguiente(new.comision_corte); end if;
  return new;
end $$;
revoke all on function public.ventas_comision_corte_trg() from public, anon, authenticated;
drop trigger if exists ventas_comision_corte on public.ventas;
create trigger ventas_comision_corte before insert or update on public.ventas
  for each row execute function public.ventas_comision_corte_trg();

-- Carga de las que ya estan pagadas: cuando se registraron pagadas (bitacora de cambios) o, si no hay,
-- su fecha de pago a mediodia.
select set_config('esc.corte_manual', '1', true);
update public.ventas v
   set pagada_at = coalesce(
         (select max(a.at) from public.audit_log a
           where a.entity = 'ventas' and a.entity_id = v.id::text
             and (a.new_value ->> 'porcentaje_cobrado') ~ '^[0-9.]+$' and (a.new_value ->> 'porcentaje_cobrado')::numeric >= 100),
         (coalesce(v.fecha_cobro, v.fecha) + time '12:00') at time zone coalesce((select timezone from public.app_settings limit 1), 'America/Chihuahua'))
 where v.tipo = 'venta' and v.porcentaje_cobrado >= 100 and v.pagada_at is null and v.cancelada_at is null;
update public.ventas v
   set comision_corte = case when coalesce(v.comision_descuento_pct, 0) > 0 then public.corte_siguiente(public.corte_de(v.pagada_at)) else public.corte_de(v.pagada_at) end
 where v.tipo = 'venta' and v.porcentaje_cobrado >= 100 and v.comision_corte is null and v.cancelada_at is null;
-- Lo registrado pagado antes del 25 de noviembre a las 10:00 am ya se pago (en esa quincena o antes).
update public.ventas v set comision_corte = date '2026-11-25'
 where v.comision_corte > date '2026-11-25' and v.cancelada_at is null
   and v.pagada_at < (timestamp '2026-11-25 10:00' at time zone coalesce((select timezone from public.app_settings limit 1), 'America/Chihuahua'));
select set_config('esc.corte_manual', '', true);
insert into public.comision_cortes (corte, pagada_at)
select distinct comision_corte, now() from public.ventas where comision_corte is not null and comision_corte <= date '2026-11-25'
union select date '2026-11-25', now()
on conflict (corte) do nothing;

-- La gerente o el director marcan (o desmarcan) una quincena como pagada.
create or replace function public.comision_corte_pagar(p_corte date, p_pagada boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_gerente() or public.is_ceo()) then raise exception 'Solo la gerente o el director' using errcode = '42501'; end if;
  if extract(day from p_corte) not in (10, 25) then raise exception 'Quincena invalida'; end if;
  if p_pagada then
    if p_corte > public.local_today() then raise exception 'Esa quincena todavia no se cierra'; end if;
    insert into public.comision_cortes (corte, pagada_por) values (p_corte, auth.uid()) on conflict (corte) do nothing;
  else
    delete from public.comision_cortes where corte = p_corte;
  end if;
end $$;
revoke all on function public.comision_corte_pagar(date, boolean) from public, anon;
grant execute on function public.comision_corte_pagar(date, boolean) to authenticated;

commit;

-- Resultado: cuantas facturas quedaron en cada quincena.
select c.comision_corte as quincena, count(*) as facturas,
       case when exists (select 1 from public.comision_cortes k where k.corte = c.comision_corte) then 'ya pagada' else 'por pagar' end as estado
  from public.ventas c where c.comision_corte is not null and c.cancelada_at is null
 group by 1 order by 1 desc limit 12;
