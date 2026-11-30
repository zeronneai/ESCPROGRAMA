-- =============================================================================
-- 0106_planeacion_kardex.sql   (requiere 0059)
-- PLANEACION DE COMPRAS: KARDEX POR ARTICULO
--  * Guarda los movimientos del kardex de Microsip (ventas, compras, traspasos, ajustes...) para verlos
--    en la planeacion al abrir cada articulo.
--  * Solo el comprador los ve. Se llenan con la carga cargas/planeacion_2026-11-30_parte1.sql a parte5.sql (en orden).
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create table if not exists public.plan_movimientos (
  id bigint generated always as identity primary key,
  corte_id uuid not null references public.plan_cortes (id) on delete cascade,
  clave text not null,
  fecha date not null,
  concepto text not null check (length(concepto) <= 60),
  folio text check (folio is null or length(folio) <= 40),
  entrada numeric(14, 3) not null default 0,
  salida numeric(14, 3) not null default 0,
  existencia numeric(14, 3)
);
create index if not exists plan_movimientos_clave_idx on public.plan_movimientos (clave, fecha desc);

alter table public.plan_movimientos enable row level security;
revoke all on public.plan_movimientos from anon, authenticated;
grant select, insert, update, delete on public.plan_movimientos to authenticated;
drop policy if exists plan_movimientos_comprador on public.plan_movimientos;
create policy plan_movimientos_comprador on public.plan_movimientos for all to authenticated
  using (public.is_buyer()) with check (public.is_buyer());

commit;
