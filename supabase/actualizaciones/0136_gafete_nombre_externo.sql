-- =============================================================================
-- 0136_gafete_nombre_externo.sql   (requiere 0129)
-- CORREGIR EL NOMBRE DE UN COLABORADOR SIN PORTAL DESDE GAFETES
--  * Los que se dieron de alta a mano (no tienen usuario en el portal) no salen en Usuarios.
--    Ahora su nombre se corrige desde su gafete con "Cambiar nombre".
--  * Lo pueden hacer el comprador, la gerente y el supervisor de almacen (para su equipo).
--  * Es el mismo dato de RRHH (Vacaciones), asi que se corrige en los dos lados.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
create or replace function public.gafete_nombre_guardar(p_id uuid, p_nombre text) returns void
language plpgsql security definer set search_path = public as $$
declare v_nom text := regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
begin
  if public.gafete_puede(p_id) is distinct from 'externo' then
    raise exception 'Solo el comprador, la gerente o su supervisor pueden cambiar el nombre de alguien sin portal' using errcode = '42501';
  end if;
  if length(v_nom) < 3 or length(v_nom) > 120 then raise exception 'Escribe el nombre completo (de 3 a 120 letras)'; end if;
  update public.rrhh_empleados set nombre = v_nom where id = p_id and profile_id is null;
end $$;
revoke all on function public.gafete_nombre_guardar(uuid, text) from public, anon;
grant execute on function public.gafete_nombre_guardar(uuid, text) to authenticated;
