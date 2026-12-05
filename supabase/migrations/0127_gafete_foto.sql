-- =============================================================================
-- 0127_gafete_foto.sql   (requiere 0126)
-- FOTO DEL GAFETE
--  * Cada usuario sube su foto en "Mi gafete" (o se la toma con el celular). El comprador puede subir o
--    cambiar la de cualquiera en "Gafetes y checador".
--  * Se guarda chica (cuadrada, ~480 px) junto al perfil.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.profiles add column if not exists gafete_foto text check (gafete_foto is null or (gafete_foto like 'data:image/%' and length(gafete_foto) <= 400000));

create or replace function public.gafete_foto_guardar(p_id uuid, p_foto text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not (p_id = auth.uid() or public.is_buyer()) then
    raise exception 'Solo tú o el comprador pueden cambiar esta foto' using errcode = '42501';
  end if;
  if p_foto is not null and (p_foto not like 'data:image/%' or length(p_foto) > 400000) then raise exception 'La foto no es válida o es muy grande'; end if;
  update public.profiles set gafete_foto = p_foto where id = p_id;
  if not found then raise exception 'Usuario no encontrado'; end if;
end $$;
revoke all on function public.gafete_foto_guardar(uuid, text) from public, anon;
grant execute on function public.gafete_foto_guardar(uuid, text) to authenticated;

create or replace function public.mi_gafete() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.profiles;
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode = '42501'; end if;
  update public.profiles set gafete_token = public.gafete_nuevo_token() where id = auth.uid() and gafete_token is null;
  select * into r from public.profiles where id = auth.uid();
  return jsonb_build_object('id', r.id, 'nombre', r.nombre, 'rol', r.rol, 'token', r.gafete_token, 'foto', r.gafete_foto,
    'rostro', exists (select 1 from public.checador_rostros where profile_id = r.id));
end $$;

drop function if exists public.gafetes_todos();
create function public.gafetes_todos() returns table (id uuid, nombre text, rol text, token text, rostro boolean, foto text)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_buyer() then raise exception 'Solo el comprador ve todos los gafetes' using errcode = '42501'; end if;
  update public.profiles set gafete_token = public.gafete_nuevo_token() where activo and gafete_token is null;
  return query
  select p.id, p.nombre, p.rol::text, p.gafete_token, exists (select 1 from public.checador_rostros x where x.profile_id = p.id), p.gafete_foto
    from public.profiles p where p.activo order by p.nombre;
end $$;
revoke all on function public.gafetes_todos() from public, anon;
grant execute on function public.gafetes_todos() to authenticated;

commit;
