-- =============================================================================
-- 0146_gerente_notificaciones_consumo_almacen.sql   (requiere 0093, 0094, 0134 y 0135)
-- 1) LA GERENTE SOLO VE SUS PROPIAS NOTIFICACIONES
--    La 0134 (la gerente ve todo) tambien le abrio la tabla de notificaciones, y por eso en su campana
--    le salian los avisos de TODOS los usuarios. Se le quita: solo ve las suyas (las que dejo la 0135).
-- 2) CONSUMO INTERNO DEL SUPERVISOR DE ALMACEN SIN APROBACION
--    Lo que pide el supervisor de almacen ya no pasa por la gerente: queda aprobado y le llega
--    directo a compras. Las que tenia esperando aprobacion se aprueban ya.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

drop policy if exists gerente_ve_todo on public.notifications;

create or replace function public.consumo_aprobador(p_uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select case p.rol::text when 'vendedor' then 'jefe_ventas' when 'marketplaces' then 'jefe_ventas'
    when 'gerente' then null when 'ceo' then null when 'supervisor_almacen' then null else 'gerente' end
    from public.profiles p where p.id = p_uid;
$$;

create or replace function public.consumo_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if TG_OP = 'INSERT' then
    new.solicitante_id := auth.uid();
    new.solicitante_nombre := public.my_name();
    new.aprobador_rol := public.consumo_aprobador(auth.uid());
    -- La gerente y el supervisor de almacen no necesitan aprobacion: le llega directo a compras.
    if public.is_gerente() or exists (select 1 from public.profiles where id = auth.uid() and rol = 'supervisor_almacen') then
      new.estado := 'aprobada'; new.aprobada_por := auth.uid(); new.aprobada_nombre := new.solicitante_nombre; new.aprobada_at := now();
    else
      new.estado := 'por_aprobar';
    end if;
  elsif new.estado is distinct from old.estado and current_setting('esc.consumo_rpc', true) is distinct from '1' then
    raise exception 'El estatus solo cambia con los botones del portal';
  end if;
  return new;
end $$;

-- Las del supervisor de almacen que estaban esperando: aprobadas y avisadas a compras.
do $$
declare r record;
begin
  perform set_config('esc.consumo_rpc', '1', true);
  for r in select c.* from public.consumo_solicitudes c join public.profiles p on p.id = c.solicitante_id
            where c.estado = 'por_aprobar' and p.rol = 'supervisor_almacen'
  loop
    update public.consumo_solicitudes set estado = 'aprobada', aprobador_rol = null, aprobada_por = r.solicitante_id,
           aprobada_nombre = r.solicitante_nombre, aprobada_at = now() where id = r.id;
    insert into public.consumo_eventos (solicitud_id, tipo, nota) values (r.id, 'aprobada', 'Lo del supervisor de almacén ya no necesita aprobación.');
    perform public.notify_role('comprador', 'consumo_aprobado', 'Consumo interno ' || r.numero || ': ' || r.descripcion,
                               r.solicitante_nombre || ': ' || r.motivo, '/consumo/' || r.id, r.id);
  end loop;
  perform set_config('esc.consumo_rpc', '', true);
end $$;

commit;

select (select count(*) from pg_policies where tablename = 'notifications' and policyname = 'gerente_ve_todo') as gerente_ve_notificaciones_de_otros_debe_ser_0,
       (select count(*) from public.consumo_solicitudes c join public.profiles p on p.id = c.solicitante_id
         where c.estado = 'por_aprobar' and p.rol = 'supervisor_almacen') as almacen_esperando_aprobacion_debe_ser_0;
