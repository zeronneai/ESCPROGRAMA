-- =============================================================================
-- 0140_proveedores_articulos_evaluacion.sql   (requiere 0026 y planeacion)
-- LOS PROVEEDORES DE LOS ARTICULOS ENTRAN SOLOS A LA EVALUACION
--  * La Evaluacion de proveedores toma los proveedores de "Proveedores" que tienen marcado "Evaluar".
--    Los que se cargaron con los articulos (Planeacion de compras) estaban en otra lista, por eso no salian.
--  * Ahora cada proveedor de Planeacion queda tambien en "Proveedores" con "Evaluar" marcado (si ya existia
--    con el mismo nombre o razon social, solo se le marca). Si hay una evaluacion activa, entran a ella.
--  * Los que se den de alta en Planeacion despues, entran solos. Otros proveedores se siguen agregando a mano
--    marcando "Evaluar" en Proveedores.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create or replace function public.plan_proveedor_a_evaluacion(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare pp public.plan_proveedores; v_id uuid;
begin
  select * into pp from public.plan_proveedores where id = p_id;
  if pp.id is null then return null; end if;
  select s.id into v_id from public.suppliers s
   where lower(trim(s.nombre)) = lower(trim(pp.nombre))
      or (pp.razon_social is not null and lower(trim(s.nombre)) = lower(trim(pp.razon_social)))
      or (pp.razon_social is not null and lower(trim(coalesce(s.razon_social, ''))) = lower(trim(pp.razon_social)))
   order by (lower(trim(s.nombre)) = lower(trim(pp.nombre))) desc
   limit 1;
  if v_id is null then
    insert into public.suppliers (nombre, razon_social, tipo, pais, contacto_nombre, direccion, evaluar, created_by)
    values (trim(pp.nombre), left(pp.razon_social, 200),
            case when pp.origen = 'local' then 'nacional' else 'extranjero' end,
            case pp.origen when 'china' then 'China' when 'usa' then 'Estados Unidos' else 'México' end,
            left(pp.contacto, 150), left(pp.enviar_a, 300), true, auth.uid())
    returning id into v_id;
  else
    update public.suppliers set evaluar = true where id = v_id and not evaluar;
  end if;
  return v_id;
end $$;
revoke all on function public.plan_proveedor_a_evaluacion(uuid) from public, anon, authenticated;

create or replace function public.plan_proveedores_evaluacion_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.plan_proveedor_a_evaluacion(new.id);
  return null;
end $$;
revoke all on function public.plan_proveedores_evaluacion_trg() from public, anon, authenticated;
drop trigger if exists plan_proveedores_evaluacion on public.plan_proveedores;
create trigger plan_proveedores_evaluacion after insert on public.plan_proveedores
  for each row execute function public.plan_proveedores_evaluacion_trg();

commit;

-- Los que ya estan cargados: entran a Proveedores con "Evaluar" (y a la evaluacion activa, si hay).
select pp.nombre as proveedor_de_articulos, s.nombre as en_proveedores, s.evaluar
  from public.plan_proveedores pp
  cross join lateral (select public.plan_proveedor_a_evaluacion(pp.id) as sid) x
  join public.suppliers s on s.id = x.sid
 order by pp.nombre;
