-- =============================================================================
-- 0126_checador_gafetes.sql
-- CHECADOR CON GAFETE (QR) O ROSTRO (PRUEBA)
--  * Cada usuario tiene un codigo unico para el QR de su gafete (gafete_token). Lo genera el sistema la
--    primera vez que se pide el gafete.
--  * Pantalla publica /pantalla/checador (como la de metas): se checa con el QR del gafete o con el rostro.
--    Guarda fecha, hora, quien y como (entrada o salida, alternando en el dia).
--  * El rostro se registra en el mismo checador despues de checar con QR (asi se sabe de quien es). La huella
--    del rostro (128 numeros) nunca sale de la base: la comparacion se hace aqui.
--  * Los registros los ve el comprador, gerente y CEO; cada quien ve los suyos.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.profiles add column if not exists gafete_token text unique;

create table if not exists public.checador_registros (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  tipo text not null check (tipo in ('entrada', 'salida')),
  metodo text not null check (metodo in ('qr', 'rostro')),
  at timestamptz not null default now(),
  distancia numeric(5, 3)
);
create index if not exists checador_registros_at_idx on public.checador_registros (at desc);
alter table public.checador_registros enable row level security;
revoke all on public.checador_registros from anon, authenticated;
grant select on public.checador_registros to authenticated;
drop policy if exists checador_registros_select on public.checador_registros;
create policy checador_registros_select on public.checador_registros for select to authenticated
  using (profile_id = auth.uid() or public.is_buyer() or public.is_gerente() or public.is_ceo());

create table if not exists public.checador_rostros (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  descriptores jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.checador_rostros enable row level security;
revoke all on public.checador_rostros from anon, authenticated;

create or replace function public.gafete_nuevo_token() returns text
language sql volatile as $$ select upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)) $$;

-- Mi gafete (cualquier usuario).
create or replace function public.mi_gafete() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.profiles;
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode = '42501'; end if;
  update public.profiles set gafete_token = public.gafete_nuevo_token() where id = auth.uid() and gafete_token is null;
  select * into r from public.profiles where id = auth.uid();
  return jsonb_build_object('id', r.id, 'nombre', r.nombre, 'rol', r.rol, 'token', r.gafete_token,
    'rostro', exists (select 1 from public.checador_rostros where profile_id = r.id));
end $$;
revoke all on function public.mi_gafete() from public, anon;
grant execute on function public.mi_gafete() to authenticated;

-- Todos los gafetes (comprador, para imprimirlos).
create or replace function public.gafetes_todos() returns table (id uuid, nombre text, rol text, token text, rostro boolean)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_buyer() then raise exception 'Solo el comprador ve todos los gafetes' using errcode = '42501'; end if;
  update public.profiles set gafete_token = public.gafete_nuevo_token() where activo and gafete_token is null;
  return query
  select p.id, p.nombre, p.rol::text, p.gafete_token, exists (select 1 from public.checador_rostros x where x.profile_id = p.id)
    from public.profiles p where p.activo order by p.nombre;
end $$;
revoke all on function public.gafetes_todos() from public, anon;
grant execute on function public.gafetes_todos() to authenticated;

-- Registra la checada: entrada si es la primera del dia (o la anterior fue salida), si no salida.
-- Si checo hace menos de 1 minuto, no la repite.
create or replace function public.checador_marcar(p_profile uuid, p_metodo text, p_dist numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ult public.checador_registros; v_tipo text; v_hoy date := (now() at time zone 'America/Chihuahua')::date; r public.checador_registros;
begin
  select * into v_ult from public.checador_registros
   where profile_id = p_profile and (at at time zone 'America/Chihuahua')::date = v_hoy order by at desc limit 1;
  if v_ult.id is not null and v_ult.at > now() - interval '1 minute' then
    return jsonb_build_object('nombre', (select nombre from public.profiles where id = p_profile), 'tipo', v_ult.tipo, 'at', v_ult.at, 'repetida', true,
      'rostro', exists (select 1 from public.checador_rostros where profile_id = p_profile));
  end if;
  v_tipo := case when v_ult.tipo = 'entrada' then 'salida' else 'entrada' end;
  insert into public.checador_registros (profile_id, tipo, metodo, distancia) values (p_profile, v_tipo, p_metodo, p_dist) returning * into r;
  return jsonb_build_object('nombre', (select nombre from public.profiles where id = p_profile), 'tipo', r.tipo, 'at', r.at, 'repetida', false,
    'rostro', exists (select 1 from public.checador_rostros where profile_id = p_profile));
end $$;
revoke all on function public.checador_marcar(uuid, text, numeric) from public, anon, authenticated;

-- Pantalla del checador (sin sesion): con el QR del gafete.
create or replace function public.checador_qr(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.profiles
   where gafete_token = upper(trim(regexp_replace(coalesce(p_token, ''), '^ESC-CHK:', '', 'i'))) and activo;
  if v_id is null then return jsonb_build_object('error', 'Ese gafete no es válido'); end if;
  return public.checador_marcar(v_id, 'qr', null);
end $$;
revoke all on function public.checador_qr(text) from public;
grant execute on function public.checador_qr(text) to anon, authenticated;

-- Distancia entre una huella y las muestras de cada persona (promedio de sus 2 muestras mas parecidas).
create or replace function public.checador_comparar(p_desc float8[]) returns table (profile_id uuid, dist float8)
language sql stable security definer set search_path = public as $$
  with m as (
    select r.profile_id, s.ord,
           sqrt(sum(power((e.val)::float8 - p_desc[e.i::int], 2))) as d
      from public.checador_rostros r
      cross join lateral jsonb_array_elements(r.descriptores) with ordinality s(muestra, ord)
      cross join lateral jsonb_array_elements_text(s.muestra) with ordinality e(val, i)
     group by r.profile_id, s.ord
  ), k as (
    select m.profile_id, m.d, row_number() over (partition by m.profile_id order by m.d) as n from m
  )
  select k.profile_id, avg(k.d) from k where k.n <= 2 group by k.profile_id order by 2;
$$;
revoke all on function public.checador_comparar(float8[]) from public, anon, authenticated;

-- Pantalla del checador: con el rostro. Solo cuenta si el mas parecido esta claramente cerca y el segundo lejos.
create or replace function public.checador_rostro(p_desc float8[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; b record; v_n int := 0;
begin
  if cardinality(p_desc) <> 128 then return jsonb_build_object('error', 'Huella inválida'); end if;
  for a in select * from public.checador_comparar(p_desc) c join public.profiles p on p.id = c.profile_id where p.activo loop
    v_n := v_n + 1;
    if v_n = 1 then b := a; else
      if a.dist - b.dist < 0.06 then return jsonb_build_object('error', 'No se reconoció con seguridad. Usa tu gafete (QR).'); end if;
      exit;
    end if;
  end loop;
  if v_n = 0 then return jsonb_build_object('error', 'Todavía no hay rostros registrados. Checa con tu gafete (QR) y registra tu rostro.'); end if;
  if b.dist > 0.5 then return jsonb_build_object('error', 'No te reconocí. Intenta de nuevo o usa tu gafete (QR).'); end if;
  return public.checador_marcar(b.profile_id, 'rostro', round(b.dist::numeric, 3));
end $$;
revoke all on function public.checador_rostro(float8[]) from public;
grant execute on function public.checador_rostro(float8[]) to anon, authenticated;

-- Registrar el rostro: con el QR del gafete y solo si acaba de checar con el (ultimos 3 minutos).
create or replace function public.checador_registrar_rostro(p_token text, p_descs jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.profiles
   where gafete_token = upper(trim(regexp_replace(coalesce(p_token, ''), '^ESC-CHK:', '', 'i'))) and activo;
  if v_id is null then return jsonb_build_object('error', 'Ese gafete no es válido'); end if;
  if not exists (select 1 from public.checador_registros where profile_id = v_id and metodo = 'qr' and at > now() - interval '3 minutes') then
    return jsonb_build_object('error', 'Primero checa con tu gafete (QR).');
  end if;
  if jsonb_typeof(p_descs) <> 'array' or jsonb_array_length(p_descs) not between 3 and 8
     or exists (select 1 from jsonb_array_elements(p_descs) x where jsonb_typeof(x) <> 'array' or jsonb_array_length(x) <> 128) then
    return jsonb_build_object('error', 'Muestras inválidas');
  end if;
  insert into public.checador_rostros (profile_id, descriptores) values (v_id, p_descs)
  on conflict (profile_id) do update set descriptores = excluded.descriptores, updated_at = now();
  return jsonb_build_object('ok', true, 'nombre', (select nombre from public.profiles where id = v_id));
end $$;
revoke all on function public.checador_registrar_rostro(text, jsonb) from public;
grant execute on function public.checador_registrar_rostro(text, jsonb) to anon, authenticated;

-- Ultimas checadas de hoy para la pantalla (nombre, hora, tipo).
create or replace function public.checador_hoy() returns table (nombre text, tipo text, metodo text, at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.nombre, r.tipo, r.metodo, r.at from public.checador_registros r join public.profiles p on p.id = r.profile_id
   where (r.at at time zone 'America/Chihuahua')::date = (now() at time zone 'America/Chihuahua')::date
   order by r.at desc limit 12;
$$;
revoke all on function public.checador_hoy() from public;
grant execute on function public.checador_hoy() to anon, authenticated;

commit;
