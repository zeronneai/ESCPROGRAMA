-- =============================================================================
-- 0131_organigrama_personas.sql   (requiere 0079 y 0129)
-- ORGANIGRAMA CON LAS PERSONAS Y PUESTO DE LOS VENDEDORES
--  * En el organigrama de Documentos, debajo de cada puesto salen las personas que lo ocupan (con su foto
--    del gafete si ya la subieron). Incluye a los del portal y a los colaboradores sin portal.
--  * Vendedores: su puesto sale del tipo que la Supervisora de Ventas les puso en Configurar metas:
--      campo o sin meta  -> Ventas Comercial
--      telemarketing     -> Asesor de Ventas Telemarketing (todos empiezan asi)
--    Si en Vacaciones tienen un puesto oficial, ese manda.
--  * Lo mismo en Gafetes, Mi gafete y el organigrama.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create or replace function public.puesto_persona(p_puesto text, p_rol text, p_profile uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select o from unnest(public.puestos_oficiales()) o
      where lower(translate(o,'áéíóúÁÉÍÓÚ','aeiouAEIOU')) = lower(translate(trim(coalesce(p_puesto,'')),'áéíóúÁÉÍÓÚ','aeiouAEIOU')) limit 1),
    case when p_rol = 'vendedor' then
      case coalesce((select pv.tipo from public.prospeccion_vendedor pv where pv.vendedor_id = p_profile), 'telemarketing')
        when 'telemarketing' then 'Asesor de Ventas Telemarketing' else 'Ventas Comercial' end end,
    public.puesto_rol(p_rol), 'Auxiliar de Almacén')
$$;
revoke all on function public.puesto_persona(text, text, uuid) from public, anon;
grant execute on function public.puesto_persona(text, text, uuid) to authenticated;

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
  select p.id, false, p.nombre, p.rol::text, public.puesto_persona(e.puesto, p.rol::text, p.id), p.gafete_token,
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


create or replace function public.mi_gafete() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.profiles; v_puesto text;
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode = '42501'; end if;
  update public.profiles set gafete_token = public.gafete_nuevo_token() where id = auth.uid() and gafete_token is null;
  select * into r from public.profiles where id = auth.uid();
  select public.puesto_persona(e.puesto, r.rol::text, r.id) into v_puesto from public.rrhh_empleados e where e.profile_id = r.id;
  return jsonb_build_object('id', r.id, 'nombre', r.nombre, 'rol', r.rol, 'puesto', coalesce(v_puesto, public.puesto_persona(null, r.rol::text, r.id)),
    'token', r.gafete_token, 'foto', r.gafete_foto, 'datos', r.gafete_datos,
    'rostro', exists (select 1 from public.checador_rostros where profile_id = r.id));
end $$;

create or replace function public.organigrama_personas() returns table (id uuid, nombre text, puesto text, foto text, sin_portal boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nombre, public.puesto_persona(e.puesto, p.rol::text, p.id), p.gafete_foto, false
    from public.profiles p left join public.rrhh_empleados e on e.profile_id = p.id
   where p.activo and auth.uid() is not null
  union all
  select e.id, e.nombre, public.puesto_gafete(e.puesto, null), e.gafete_foto, true
    from public.rrhh_empleados e
   where e.profile_id is null and e.activo and auth.uid() is not null
  order by 2;
$$;
revoke all on function public.organigrama_personas() from public, anon;
grant execute on function public.organigrama_personas() to authenticated;

commit;
