-- =============================================================================
-- 0135_gerente_notificaciones.sql
-- A LA GERENTE SOLO LE LLEGAN LAS NOTIFICACIONES QUE LE TOCAN A ELLA
--  * Ve todo el portal (0134), pero ya no le llegan avisos de todo.
--  * Solo le llegan:
--      - Vacaciones y permisos (RRHH): solicitudes por autorizar y las suyas.
--      - Minutas.
--      - Control de cambios de documentos (los autoriza ella).
--      - Consumo interno: lo que le toca aprobar y la respuesta de lo que ella pide.
--      - Sus propias guias (lista, faltan datos, en proceso, cancelada).
--  * Las que ya tenia sin leer de otras cosas se marcan como leidas.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create or replace function public.notificacion_gerente_le_toca(p_tipo text) returns boolean
language sql immutable as $$
  select p_tipo in ('rrhh', 'vacaciones', 'control_cambio', 'guia_lista', 'guia_requiere_datos', 'guia_en_proceso', 'guia_cancelada')
      or p_tipo like 'minuta%' or p_tipo like 'consumo%' $$;

create or replace function public.notifications_filtro_gerente() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.notificacion_gerente_le_toca(new.tipo)
     and exists (select 1 from public.profiles p where p.id = new.user_id and p.rol = 'gerente') then
    return null; -- no se guarda: no le llega
  end if;
  return new;
end $$;
revoke all on function public.notifications_filtro_gerente() from public, anon, authenticated;
drop trigger if exists notifications_filtro_gerente on public.notifications;
create trigger notifications_filtro_gerente before insert on public.notifications
  for each row execute function public.notifications_filtro_gerente();

-- Las que ya tenia de otras cosas: leidas.
update public.notifications n set read_at = now()
 where n.read_at is null and not public.notificacion_gerente_le_toca(n.tipo)
   and exists (select 1 from public.profiles p where p.id = n.user_id and p.rol = 'gerente');

commit;

select n.tipo, count(*) filter (where n.read_at is null) as sin_leer, count(*) as total
  from public.notifications n join public.profiles p on p.id = n.user_id and p.rol = 'gerente'
 group by 1 order by 3 desc;
