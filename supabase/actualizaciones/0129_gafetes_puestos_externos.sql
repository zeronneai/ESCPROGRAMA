-- =============================================================================
-- 0129_gafetes_puestos_externos.sql   (requiere 0093, 0126, 0127 y 0128)
-- GAFETES: PUESTOS OFICIALES, CURP Y NSS, Y COLABORADORES SIN PORTAL
--  * Datos del gafete: ademas del contacto de emergencia, CURP y NSS (opcionales; no se imprimen).
--  * Colaboradores sin portal (los que da de alta el supervisor de almacen o la gerente en Vacaciones):
--    son la misma lista. Tienen gafete con QR, foto y datos, y checan igual que todos.
--    El supervisor de almacen los da de alta, les sube la foto y llena sus datos; la gerente los ve en
--    Vacaciones (y le sale que les falta la fecha de ingreso) y viceversa.
--  * Puesto del gafete: sale del puesto de Vacaciones (rrhh_empleados.puesto) si es uno de la lista
--    oficial; si no, el del rol. Lo cambian la gerente y el comprador (cualquiera) y el supervisor de
--    almacen (solo su gente: Auxiliar de Almacen o Chofer Repartidor).
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

-- ---------------------------------------------------------------------------
-- Colaboradores sin portal: su gafete
-- ---------------------------------------------------------------------------
alter table public.rrhh_empleados add column if not exists gafete_token text unique;
alter table public.rrhh_empleados add column if not exists gafete_foto text check (gafete_foto is null or (gafete_foto like 'data:image/%' and length(gafete_foto) <= 400000));
alter table public.rrhh_empleados add column if not exists gafete_datos jsonb not null default '{}'::jsonb;

-- Checadas y rostros: de un usuario del portal o de un colaborador sin portal.
alter table public.checador_registros add column if not exists empleado_id uuid references public.rrhh_empleados (id) on delete cascade;
alter table public.checador_registros alter column profile_id drop not null;
alter table public.checador_registros drop constraint if exists checador_registros_quien;
alter table public.checador_registros add constraint checador_registros_quien check (num_nonnulls(profile_id, empleado_id) = 1);

alter table public.checador_rostros add column if not exists id uuid not null default gen_random_uuid();
alter table public.checador_rostros add column if not exists empleado_id uuid references public.rrhh_empleados (id) on delete cascade;
alter table public.checador_rostros drop constraint if exists checador_rostros_pkey;
alter table public.checador_rostros add primary key (id);
alter table public.checador_rostros alter column profile_id drop not null;
create unique index if not exists checador_rostros_profile_uq on public.checador_rostros (profile_id) where profile_id is not null;
create unique index if not exists checador_rostros_empleado_uq on public.checador_rostros (empleado_id) where empleado_id is not null;
alter table public.checador_rostros drop constraint if exists checador_rostros_quien;
alter table public.checador_rostros add constraint checador_rostros_quien check (num_nonnulls(profile_id, empleado_id) = 1);

drop policy if exists checador_registros_select on public.checador_registros;
create policy checador_registros_select on public.checador_registros for select to authenticated
  using (profile_id = auth.uid() or public.is_buyer() or public.is_gerente() or public.is_ceo()
         or (public.has_role('supervisor_almacen') and empleado_id is not null));

-- ---------------------------------------------------------------------------
-- Puestos oficiales
-- ---------------------------------------------------------------------------
create or replace function public.puesto_rol(p_rol text) returns text
language sql immutable as $$
  select case p_rol
    when 'ceo' then 'Director General'
    when 'gerente' then 'Gerente General'
    when 'coordinador_iso' then 'Coordinador SGI'
    when 'supervisor_almacen' then 'Supervisor de Almacén y Logística'
    when 'jefe_ventas' then 'Supervisor de Ventas'
    when 'supervisor_finanzas' then 'Supervisor Administrativo'
    when 'aux_finanzas' then 'Auxiliar Administrativo'
    when 'almacen' then 'Auxiliar de Almacén'
    when 'vendedor' then 'Ventas Comercial'
    when 'comprador' then 'Comprador'
    when 'marketplaces' then 'Marketplaces'
    else null end
$$;

create or replace function public.puestos_oficiales() returns text[]
language sql immutable as $$
  select array['Director General', 'Gerente General', 'Coordinador SGI', 'Supervisor de Almacén y Logística', 'Supervisor de Ventas',
    'Supervisor Administrativo', 'Auxiliar Administrativo', 'Auxiliar de Almacén', 'Chofer Repartidor', 'Ventas Comercial',
    'Asesor de Ventas Telemarketing', 'Comprador', 'Marketplaces']
$$;

-- Puesto del gafete: el de Vacaciones si es oficial (sin importar mayusculas ni acentos); si no, el del rol.
create or replace function public.puesto_gafete(p_puesto text, p_rol text) returns text
language sql stable set search_path = public as $$
  select coalesce(
    (select o from unnest(public.puestos_oficiales()) o
      where lower(translate(o, 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU')) = lower(translate(trim(coalesce(p_puesto, '')), 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU')) limit 1),
    public.puesto_rol(p_rol), 'Auxiliar de Almacén')
$$;

-- ---------------------------------------------------------------------------
-- Quien puede editar el gafete de quien
-- p_id: id del usuario del portal (profiles) o del colaborador sin portal (rrhh_empleados).
-- ---------------------------------------------------------------------------
create or replace function public.gafete_puede(p_id uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_rol text; e public.rrhh_empleados;
begin
  if auth.uid() is null then return null; end if;
  select rol::text into v_rol from public.profiles where id = p_id;
  if v_rol is not null then
    if p_id = auth.uid() or public.is_buyer() or public.is_gerente() then return 'perfil'; end if;
    if public.has_role('supervisor_almacen') and v_rol = 'almacen' then return 'perfil'; end if;
    return null;
  end if;
  select * into e from public.rrhh_empleados where id = p_id and profile_id is null;
  if e.id is null then return null; end if;
  if public.is_buyer() or public.is_gerente() then return 'externo'; end if;
  if public.has_role('supervisor_almacen') and e.jefe_rol = 'supervisor_almacen' then return 'externo'; end if;
  return null;
end $$;
revoke all on function public.gafete_puede(uuid) from public, anon, authenticated;

create or replace function public.gafete_foto_guardar(p_id uuid, p_foto text) returns void
language plpgsql security definer set search_path = public as $$
declare v text := public.gafete_puede(p_id);
begin
  if v is null then raise exception 'Solo tú, tu supervisor o el comprador pueden cambiar esta foto' using errcode = '42501'; end if;
  if p_foto is not null and (p_foto not like 'data:image/%' or length(p_foto) > 400000) then raise exception 'La foto no es válida o es muy grande'; end if;
  if v = 'perfil' then update public.profiles set gafete_foto = p_foto where id = p_id;
  else update public.rrhh_empleados set gafete_foto = p_foto where id = p_id; end if;
end $$;
revoke all on function public.gafete_foto_guardar(uuid, text) from public, anon;
grant execute on function public.gafete_foto_guardar(uuid, text) to authenticated;

create or replace function public.gafete_datos_guardar(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare d jsonb; v text := public.gafete_puede(p_id);
begin
  if v is null then raise exception 'Solo tú, tu supervisor o el comprador pueden cambiar estos datos' using errcode = '42501'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Datos inválidos'; end if;
  d := jsonb_strip_nulls(jsonb_build_object(
    'emergencia_nombre', nullif(left(trim(p ->> 'emergencia_nombre'), 60), ''),
    'emergencia_parentesco', nullif(left(trim(p ->> 'emergencia_parentesco'), 30), ''),
    'emergencia_telefono', nullif(left(trim(p ->> 'emergencia_telefono'), 25), ''),
    'sangre', nullif(left(trim(p ->> 'sangre'), 4), ''),
    'alergias', nullif(left(trim(p ->> 'alergias'), 80), ''),
    'curp', nullif(upper(replace(trim(coalesce(p ->> 'curp', '')), ' ', '')), ''),
    'nss', nullif(regexp_replace(coalesce(p ->> 'nss', ''), '\D', '', 'g'), '')
  ));
  if d ? 'sangre' and d ->> 'sangre' not in ('O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-') then raise exception 'Tipo de sangre inválido'; end if;
  if d ? 'curp' and d ->> 'curp' !~ '^[A-Z][AEIOUX][A-Z]{2}[0-9]{6}[HMX][A-Z]{5}[A-Z0-9][0-9]$' then raise exception 'La CURP no es válida (son 18 letras y números)'; end if;
  if d ? 'nss' and d ->> 'nss' !~ '^[0-9]{11}$' then raise exception 'El NSS no es válido (son 11 números)'; end if;
  if v = 'perfil' then update public.profiles set gafete_datos = d where id = p_id;
  else update public.rrhh_empleados set gafete_datos = d where id = p_id; end if;
end $$;
revoke all on function public.gafete_datos_guardar(uuid, jsonb) from public, anon;
grant execute on function public.gafete_datos_guardar(uuid, jsonb) to authenticated;

-- Cambiar el puesto (se guarda en Vacaciones). Supervisor de almacen: solo su gente y solo Auxiliar/Chofer.
create or replace function public.gafete_puesto_guardar(p_id uuid, p_puesto text) returns void
language plpgsql security definer set search_path = public as $$
declare v text := public.gafete_puede(p_id); v_p text := trim(coalesce(p_puesto, ''));
begin
  if v is null or (p_id = auth.uid() and not (public.is_buyer() or public.is_gerente())) then
    raise exception 'El puesto lo cambia la gerente, el comprador o el supervisor de almacén' using errcode = '42501';
  end if;
  if not (v_p = any (public.puestos_oficiales())) then raise exception 'Puesto inválido'; end if;
  if not (public.is_buyer() or public.is_gerente()) and v_p not in ('Auxiliar de Almacén', 'Chofer Repartidor') then
    raise exception 'Solo puedes elegir Auxiliar de Almacén o Chofer Repartidor' using errcode = '42501';
  end if;
  if v = 'perfil' then
    insert into public.rrhh_empleados (profile_id, saldo_inicial) values (p_id, 0) on conflict (profile_id) do nothing;
    update public.rrhh_empleados set puesto = v_p where profile_id = p_id;
  else
    update public.rrhh_empleados set puesto = v_p where id = p_id;
  end if;
end $$;
revoke all on function public.gafete_puesto_guardar(uuid, text) from public, anon;
grant execute on function public.gafete_puesto_guardar(uuid, text) to authenticated;

-- Alta de un colaborador sin portal desde Gafetes (supervisor de almacen, gerente o comprador).
-- Es el mismo alta que en Vacaciones: la gerente lo ve ahi y le captura su fecha de ingreso.
create or replace function public.gafete_externo_alta(p_nombre text, p_puesto text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_nom text := left(trim(coalesce(p_nombre, '')), 120); v_p text := trim(coalesce(p_puesto, 'Auxiliar de Almacén'));
begin
  if not (public.is_buyer() or public.is_gerente() or public.has_role('supervisor_almacen')) then
    raise exception 'Solo el supervisor de almacén, la gerente o el comprador' using errcode = '42501';
  end if;
  if length(v_nom) < 3 then raise exception 'Escribe el nombre completo'; end if;
  if not (v_p = any (public.puestos_oficiales())) then v_p := 'Auxiliar de Almacén'; end if;
  if public.has_role('supervisor_almacen') and v_p not in ('Auxiliar de Almacén', 'Chofer Repartidor') then v_p := 'Auxiliar de Almacén'; end if;
  insert into public.rrhh_empleados (profile_id, nombre, puesto, jefe_rol, saldo_inicial)
  values (null, v_nom, v_p, 'supervisor_almacen', 0) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.gafete_externo_alta(text, text) from public, anon;
grant execute on function public.gafete_externo_alta(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Lista de gafetes
--  * Comprador (y gerente): todos los del portal y los sin portal.
--  * Supervisor de almacen: su gente (almacen del portal y los sin portal a su cargo).
-- ---------------------------------------------------------------------------
create or replace function public.gafetes_personas() returns table (
  id uuid, sin_portal boolean, nombre text, rol text, puesto text, token text, rostro boolean, foto text, datos jsonb,
  falta_ingreso boolean, alta_por text)
language plpgsql security definer set search_path = public as $$
declare v_todos boolean := public.is_buyer() or public.is_gerente(); v_sup boolean := public.has_role('supervisor_almacen');
begin
  if not (v_todos or v_sup) then raise exception 'Sin permiso' using errcode = '42501'; end if;
  update public.profiles pp set gafete_token = public.gafete_nuevo_token()
   where pp.activo and pp.gafete_token is null and (v_todos or pp.rol = 'almacen');
  update public.rrhh_empleados ee set gafete_token = public.gafete_nuevo_token()
   where ee.profile_id is null and ee.activo and ee.gafete_token is null and (v_todos or ee.jefe_rol = 'supervisor_almacen');
  return query
  select p.id, false, p.nombre, p.rol::text, public.puesto_gafete(e.puesto, p.rol::text), p.gafete_token,
         exists (select 1 from public.checador_rostros x where x.profile_id = p.id), p.gafete_foto, p.gafete_datos,
         e.fecha_ingreso is null, null::text
    from public.profiles p left join public.rrhh_empleados e on e.profile_id = p.id
   where p.activo and (v_todos or p.rol = 'almacen')
  union all
  select e.id, true, e.nombre, null::text, public.puesto_gafete(e.puesto, null), e.gafete_token,
         exists (select 1 from public.checador_rostros x where x.empleado_id = e.id), e.gafete_foto, e.gafete_datos,
         e.fecha_ingreso is null, (select pc.nombre from public.profiles pc where pc.id = e.created_by)
    from public.rrhh_empleados e
   where e.profile_id is null and e.activo and (v_todos or e.jefe_rol = 'supervisor_almacen')
  order by 3;
end $$;
revoke all on function public.gafetes_personas() from public, anon;
grant execute on function public.gafetes_personas() to authenticated;

-- Mi gafete: con el puesto oficial.
create or replace function public.mi_gafete() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.profiles; v_puesto text;
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode = '42501'; end if;
  update public.profiles set gafete_token = public.gafete_nuevo_token() where id = auth.uid() and gafete_token is null;
  select * into r from public.profiles where id = auth.uid();
  select public.puesto_gafete(e.puesto, r.rol::text) into v_puesto from public.rrhh_empleados e where e.profile_id = r.id;
  return jsonb_build_object('id', r.id, 'nombre', r.nombre, 'rol', r.rol, 'puesto', coalesce(v_puesto, public.puesto_rol(r.rol::text)),
    'token', r.gafete_token, 'foto', r.gafete_foto, 'datos', r.gafete_datos,
    'rostro', exists (select 1 from public.checador_rostros where profile_id = r.id));
end $$;

-- ---------------------------------------------------------------------------
-- Checador: tambien los sin portal
-- ---------------------------------------------------------------------------
drop function if exists public.checador_marcar(uuid, text, numeric);
create or replace function public.checador_marcar(p_profile uuid, p_empleado uuid, p_metodo text, p_dist numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ult public.checador_registros; v_tipo text; v_hoy date := (now() at time zone 'America/Chihuahua')::date; r public.checador_registros; v_nombre text; v_rostro boolean;
begin
  v_nombre := coalesce((select nombre from public.profiles where id = p_profile), (select nombre from public.rrhh_empleados where id = p_empleado));
  v_rostro := exists (select 1 from public.checador_rostros where profile_id = p_profile or empleado_id = p_empleado);
  select * into v_ult from public.checador_registros
   where (profile_id = p_profile or empleado_id = p_empleado) and (at at time zone 'America/Chihuahua')::date = v_hoy order by at desc limit 1;
  if v_ult.id is not null and v_ult.at > now() - interval '1 minute' then
    return jsonb_build_object('nombre', v_nombre, 'tipo', v_ult.tipo, 'at', v_ult.at, 'repetida', true, 'rostro', v_rostro);
  end if;
  v_tipo := case when v_ult.tipo = 'entrada' then 'salida' else 'entrada' end;
  insert into public.checador_registros (profile_id, empleado_id, tipo, metodo, distancia) values (p_profile, p_empleado, v_tipo, p_metodo, p_dist) returning * into r;
  return jsonb_build_object('nombre', v_nombre, 'tipo', r.tipo, 'at', r.at, 'repetida', false, 'rostro', v_rostro);
end $$;
revoke all on function public.checador_marcar(uuid, uuid, text, numeric) from public, anon, authenticated;

-- Quien es el dueno de un token de gafete.
create or replace function public.gafete_dueno(p_token text, out profile_id uuid, out empleado_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare t text := upper(trim(regexp_replace(coalesce(p_token, ''), '^ESC-CHK:', '', 'i')));
begin
  select p.id into profile_id from public.profiles p where p.gafete_token = t and p.activo;
  if profile_id is null then
    select e.id into empleado_id from public.rrhh_empleados e where e.gafete_token = t and e.profile_id is null and e.activo;
  end if;
end $$;
revoke all on function public.gafete_dueno(text) from public, anon, authenticated;

create or replace function public.checador_qr(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d record;
begin
  select * into d from public.gafete_dueno(p_token);
  if d.profile_id is null and d.empleado_id is null then return jsonb_build_object('error', 'Ese gafete no es válido'); end if;
  return public.checador_marcar(d.profile_id, d.empleado_id, 'qr', null);
end $$;

drop function if exists public.checador_comparar(float8[]);
create or replace function public.checador_comparar(p_desc float8[]) returns table (rostro_id uuid, profile_id uuid, empleado_id uuid, dist float8)
language sql stable security definer set search_path = public as $$
  with m as (
    select r.id, s.ord, sqrt(sum(power((e.val)::float8 - p_desc[e.i::int], 2))) as d
      from public.checador_rostros r
      cross join lateral jsonb_array_elements(r.descriptores) with ordinality s(muestra, ord)
      cross join lateral jsonb_array_elements_text(s.muestra) with ordinality e(val, i)
     group by r.id, s.ord
  ), k as (select m.id, m.d, row_number() over (partition by m.id order by m.d) as n from m)
  select r.id, r.profile_id, r.empleado_id, avg(k.d) from k join public.checador_rostros r on r.id = k.id
   where k.n <= 2 group by r.id, r.profile_id, r.empleado_id order by 4;
$$;
revoke all on function public.checador_comparar(float8[]) from public, anon, authenticated;

create or replace function public.checador_rostro(p_desc float8[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; b record; v_n int := 0;
begin
  if cardinality(p_desc) <> 128 then return jsonb_build_object('error', 'Huella inválida'); end if;
  for a in
    select c.* from public.checador_comparar(p_desc) c
      left join public.profiles p on p.id = c.profile_id
      left join public.rrhh_empleados e on e.id = c.empleado_id
     where coalesce(p.activo, e.activo)
  loop
    v_n := v_n + 1;
    if v_n = 1 then b := a; else
      if a.dist - b.dist < 0.06 then return jsonb_build_object('error', 'No se reconoció con seguridad. Usa tu gafete (QR).'); end if;
      exit;
    end if;
  end loop;
  if v_n = 0 then return jsonb_build_object('error', 'Todavía no hay rostros registrados. Checa con tu gafete (QR) y registra tu rostro.'); end if;
  if b.dist > 0.5 then return jsonb_build_object('error', 'No te reconocí. Intenta de nuevo o usa tu gafete (QR).'); end if;
  return public.checador_marcar(b.profile_id, b.empleado_id, 'rostro', round(b.dist::numeric, 3));
end $$;

create or replace function public.checador_registrar_rostro(p_token text, p_descs jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d record;
begin
  select * into d from public.gafete_dueno(p_token);
  if d.profile_id is null and d.empleado_id is null then return jsonb_build_object('error', 'Ese gafete no es válido'); end if;
  if not exists (select 1 from public.checador_registros r where (r.profile_id = d.profile_id or r.empleado_id = d.empleado_id) and r.metodo = 'qr' and r.at > now() - interval '3 minutes') then
    return jsonb_build_object('error', 'Primero checa con tu gafete (QR).');
  end if;
  if jsonb_typeof(p_descs) <> 'array' or jsonb_array_length(p_descs) not between 3 and 8
     or exists (select 1 from jsonb_array_elements(p_descs) x where jsonb_typeof(x) <> 'array' or jsonb_array_length(x) <> 128) then
    return jsonb_build_object('error', 'Muestras inválidas');
  end if;
  delete from public.checador_rostros r where r.profile_id = d.profile_id or r.empleado_id = d.empleado_id;
  insert into public.checador_rostros (profile_id, empleado_id, descriptores) values (d.profile_id, d.empleado_id, p_descs);
  return jsonb_build_object('ok', true, 'nombre', coalesce((select nombre from public.profiles where id = d.profile_id), (select nombre from public.rrhh_empleados where id = d.empleado_id)));
end $$;

create or replace function public.checador_hoy() returns table (nombre text, tipo text, metodo text, at timestamptz)
language sql stable security definer set search_path = public as $$
  select coalesce(p.nombre, e.nombre), r.tipo, r.metodo, r.at from public.checador_registros r
    left join public.profiles p on p.id = r.profile_id
    left join public.rrhh_empleados e on e.id = r.empleado_id
   where (r.at at time zone 'America/Chihuahua')::date = (now() at time zone 'America/Chihuahua')::date
   order by r.at desc limit 12;
$$;

commit;
