-- =============================================================================
-- 0142_minutas_documento_firma.sql   (requiere 0028, 0029 y 0103)
-- MINUTAS CON DOCUMENTO PARA FIRMAR
--  * Cada minuta puede llevar un documento PDF para que lo firmen de enterado:
--      - un documento de Documentos (ej. una politica), o
--      - un PDF que se sube en la misma minuta.
--  * Desde Documentos, el boton "Pedir firmas" crea la minuta con ese documento ya puesto.
--  * Quien firma ve el PDF desde la minuta; al firmar confirma que lo leyo.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.minutas
  add column if not exists documento_id uuid references public.documentos (id),
  add column if not exists adjunto_path text,
  add column if not exists adjunto_nombre text check (adjunto_nombre is null or length(adjunto_nombre) <= 200);
grant insert (documento_id), update (documento_id) on public.minutas to authenticated;

-- PDFs subidos en las minutas (bucket privado). Ruta: {minuta_id}/{archivo}.pdf
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('minutas', 'minutas', false, 15728640, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 15728640, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.storage_minuta_id(p_name text) returns uuid
language sql immutable as $$
  select case when (storage.foldername(p_name))[1] ~ '^[0-9a-f-]{36}$' then ((storage.foldername(p_name))[1])::uuid end $$;

drop policy if exists minutas_storage_select on storage.objects;
create policy minutas_storage_select on storage.objects for select to authenticated
  using (bucket_id = 'minutas' and public.can_read_minuta(public.storage_minuta_id(name)));
drop policy if exists minutas_storage_insert on storage.objects;
create policy minutas_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'minutas' and exists (
    select 1 from public.minutas m where m.id = public.storage_minuta_id(name) and m.created_by = auth.uid() and m.estado = 'borrador'));

-- Poner o quitar el PDF subido (solo quien hace la minuta, en borrador).
create or replace function public.minuta_adjunto(p_id uuid, p_path text, p_nombre text) returns void
language plpgsql security definer set search_path = public as $$
declare m public.minutas;
begin
  select * into m from public.minutas where id = p_id;
  if m.id is null or m.created_by <> auth.uid() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if m.estado <> 'borrador' then raise exception 'La minuta ya se envio a firmas'; end if;
  if p_path is not null and p_path not like p_id::text || '/%' then raise exception 'Archivo invalido'; end if;
  update public.minutas set adjunto_path = p_path, adjunto_nombre = case when p_path is null then null else left(coalesce(nullif(trim(p_nombre), ''), 'documento.pdf'), 200) end
   where id = p_id;
end $$;
revoke all on function public.minuta_adjunto(uuid, text, text) from public, anon;
grant execute on function public.minuta_adjunto(uuid, text, text) to authenticated;

commit;
