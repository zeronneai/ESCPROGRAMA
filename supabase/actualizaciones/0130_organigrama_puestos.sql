-- =============================================================================
-- 0130_organigrama_puestos.sql   (requiere 0029)
-- ORGANIGRAMA Y DESCRIPCIONES DE PUESTO (Documentos)
--  * En Documentos sale el organigrama de ESC. Al picar un puesto se ve su descripcion de puesto (PDF).
--  * La suben o cambian el Coordinador SGI, el Director General y la Gerente General. Todos la ven.
--  * Se guarda como documento (categoria "Descripción de puesto", con su puesto); la version nueva
--    reemplaza a la anterior y la anterior queda en el historial.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.documentos add column if not exists puesto text check (puesto is null or length(puesto) <= 80);
create index if not exists documentos_puesto_idx on public.documentos (puesto) where puesto is not null and vigente;
grant insert (puesto) on public.documentos to authenticated;

alter table public.documentos drop constraint if exists documentos_categoria_check;
alter table public.documentos add constraint documentos_categoria_check check (categoria in ('Política', 'Valores', 'Manual', 'Procedimiento', 'Instructivo',
  'Formato', 'Organigrama', 'Registro', 'Descripción de puesto', 'Otro'));

-- Puede editar el organigrama: Coordinador SGI, Director General o Gerente General.
create or replace function public.edita_organigrama() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_iso() or public.is_gerente() or public.is_ceo();
$$;
revoke all on function public.edita_organigrama() from public, anon;
grant execute on function public.edita_organigrama() to authenticated;

drop policy if exists documentos_insert on public.documentos;
create policy documentos_insert on public.documentos for insert to authenticated
  with check (public.is_iso() or (public.edita_organigrama() and categoria in ('Descripción de puesto', 'Organigrama')));
drop policy if exists documentos_update on public.documentos;
create policy documentos_update on public.documentos for update to authenticated
  using (public.is_iso() or (public.edita_organigrama() and categoria in ('Descripción de puesto', 'Organigrama')))
  with check (public.is_iso() or (public.edita_organigrama() and categoria in ('Descripción de puesto', 'Organigrama')));

drop policy if exists documentos_storage_puestos on storage.objects;
create policy documentos_storage_puestos on storage.objects for insert to authenticated
  with check (bucket_id = 'documentos' and name like 'puestos/%' and public.edita_organigrama());

commit;
