-- =============================================================================
-- 0128_gafete_vuelta.sql   (requiere 0127)
-- PARTE DE ATRAS DEL GAFETE
--  * Cada usuario llena en "Mi gafete" sus datos para la vuelta: contacto de emergencia (nombre, parentesco,
--    telefono) y, si quiere, tipo de sangre y alergias. El comprador los puede llenar por cualquiera.
--  * Se guardan en profiles.gafete_datos.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.profiles add column if not exists gafete_datos jsonb not null default '{}'::jsonb;

create or replace function public.gafete_datos_guardar(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare d jsonb;
begin
  if auth.uid() is null or not (p_id = auth.uid() or public.is_buyer()) then
    raise exception 'Solo tú o el comprador pueden cambiar estos datos' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Datos inválidos'; end if;
  d := jsonb_strip_nulls(jsonb_build_object(
    'emergencia_nombre', nullif(left(trim(p ->> 'emergencia_nombre'), 60), ''),
    'emergencia_parentesco', nullif(left(trim(p ->> 'emergencia_parentesco'), 30), ''),
    'emergencia_telefono', nullif(left(trim(p ->> 'emergencia_telefono'), 25), ''),
    'sangre', nullif(left(trim(p ->> 'sangre'), 4), ''),
    'alergias', nullif(left(trim(p ->> 'alergias'), 80), '')
  ));
  if d ? 'sangre' and d ->> 'sangre' not in ('O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-') then raise exception 'Tipo de sangre inválido'; end if;
  update public.profiles set gafete_datos = d where id = p_id;
  if not found then raise exception 'Usuario no encontrado'; end if;
end $$;
revoke all on function public.gafete_datos_guardar(uuid, jsonb) from public, anon;
grant execute on function public.gafete_datos_guardar(uuid, jsonb) to authenticated;

create or replace function public.mi_gafete() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.profiles;
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode = '42501'; end if;
  update public.profiles set gafete_token = public.gafete_nuevo_token() where id = auth.uid() and gafete_token is null;
  select * into r from public.profiles where id = auth.uid();
  return jsonb_build_object('id', r.id, 'nombre', r.nombre, 'rol', r.rol, 'token', r.gafete_token, 'foto', r.gafete_foto, 'datos', r.gafete_datos,
    'rostro', exists (select 1 from public.checador_rostros where profile_id = r.id));
end $$;

drop function if exists public.gafetes_todos();
create function public.gafetes_todos() returns table (id uuid, nombre text, rol text, token text, rostro boolean, foto text, datos jsonb)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_buyer() then raise exception 'Solo el comprador ve todos los gafetes' using errcode = '42501'; end if;
  update public.profiles set gafete_token = public.gafete_nuevo_token() where activo and gafete_token is null;
  return query
  select p.id, p.nombre, p.rol::text, p.gafete_token, exists (select 1 from public.checador_rostros x where x.profile_id = p.id), p.gafete_foto, p.gafete_datos
    from public.profiles p where p.activo order by p.nombre;
end $$;
revoke all on function public.gafetes_todos() from public, anon;
grant execute on function public.gafetes_todos() to authenticated;

commit;
