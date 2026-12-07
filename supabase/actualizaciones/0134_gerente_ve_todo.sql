-- =============================================================================
-- 0134_gerente_ve_todo.sql
-- LA GERENTE VE TODO EL PORTAL (SOLO LECTURA)
--  * Puede ver la informacion de todas las secciones: compras y cotizaciones con costos y proveedores,
--    pagos a proveedores, finanzas, almacen, bitacoras de los vendedores, gafetes, etc.
--  * Solo VER: no se le da permiso de crear, cambiar ni borrar nada que antes no pudiera.
--  * Tambien puede ver los archivos (PDF, comprobantes, fotos) guardados en el portal.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

do $$
declare t text;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
  loop
    execute format('drop policy if exists gerente_ve_todo on public.%I', t);
    execute format('create policy gerente_ve_todo on public.%I for select to authenticated using (public.is_gerente())', t);
  end loop;
end $$;

-- Consultas de compras que solo eran del comprador (por comprar, historial de costos y cotizaciones parecidas).
do $$
declare r record;
begin
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('por_comprar', 'similar_quotes', 'product_cost_history')
  loop
    execute replace(pg_get_functiondef(r.oid), 'if not public.is_buyer() then', 'if not (public.is_buyer() or public.is_gerente()) then');
  end loop;
end $$;

drop policy if exists gerente_ve_todo_archivos on storage.objects;
create policy gerente_ve_todo_archivos on storage.objects for select to authenticated using (public.is_gerente());

commit;

select count(*) as tablas_que_ya_ve_la_gerente from pg_policies where policyname = 'gerente_ve_todo';
