-- =============================================================================
-- TERMINAR DE LIMPIAR ···2041 (los 2 pagos que quedaron)
--  1) $4,738.60 del 3 dic (0000003PAGO FACTURA), identificado por Blanca Aguirre: venia en el PDF de BBVA de hoy
--     pero en ···9059 no estaba. Es un pago real: se PASA a ···9059 con todo y su identificacion (no se borra).
--  2) $5,382.40 del 3 dic (3974997TRANSFERENCI): esta en las dos cuentas y las DOS copias ya estan identificadas.
--     Si las dos tienen las mismas facturas, se borra la copia de ···2041. Si no, no se toca y se muestra quien
--     identifico cada una para decidir.
-- Como aplicarlo: en fburgos@elsauz.com's Project, pega este archivo COMPLETO en SQL Editor y Run.
-- =============================================================================
do $$
declare m record; c9059 record; t record; fa text; fb text;
begin
  perform set_config('esc.previo', 'on', true);
  -- La subida mas reciente de 9059 (para colgarle el pago que se pasa).
  select c.id, c.cuenta into c9059 from public.conciliaciones c where c.cuenta like '%9059' order by c.created_at desc limit 1;
  for m in
    select x.* from public.conciliacion_movimientos x join public.conciliaciones c on c.id = x.conciliacion_id
     where x.cuenta like '%2041' and (c.created_at at time zone 'America/Chihuahua')::date = (now() at time zone 'America/Chihuahua')::date
  loop
    select o.* into t from public.conciliacion_movimientos o where o.cuenta like '%9059' and o.fecha = m.fecha and o.monto = m.monto order by o.created_at limit 1;
    if t.id is null then
      -- 1) No esta en 9059: se pasa con su identificacion.
      update public.conciliacion_movimientos
         set cuenta = c9059.cuenta, conciliacion_id = c9059.id, clave = c9059.cuenta || '|' || m.fecha || '|' || m.monto || '|movido|' || m.id
       where id = m.id;
      raise notice 'Pasado a 9059: % del %', m.monto, m.fecha;
    else
      -- 2) Esta en las dos: se compara con que facturas se identifico cada una.
      select coalesce(string_agg(upper(folio), ',' order by upper(folio)), '') into fa from public.conciliacion_facturas where movimiento_id = m.id;
      select coalesce(string_agg(upper(folio), ',' order by upper(folio)), '') into fb from public.conciliacion_facturas where movimiento_id = t.id;
      if fa = fb then
        delete from public.conciliacion_facturas where movimiento_id = m.id;
        delete from public.conciliacion_movimientos where id = m.id;
        raise notice 'Copia de 2041 borrada: % del % (mismas facturas %)', m.monto, m.fecha, fa;
      else
        raise notice 'NO se toco % del %: en 2041 [%] vs en 9059 [%]', m.monto, m.fecha, fa, fb;
      end if;
    end if;
  end loop;
  delete from public.conciliaciones c
   where c.cuenta like '%2041' and (c.created_at at time zone 'America/Chihuahua')::date = (now() at time zone 'America/Chihuahua')::date
     and not exists (select 1 from public.conciliacion_movimientos mm where mm.conciliacion_id = c.id);
  perform set_config('esc.previo', 'off', true);
end $$;

-- Como quedaron esos dos pagos (en que cuenta, quien los identifico y con que facturas).
select right(m.cuenta, 4) as cuenta, m.fecha, m.monto, m.descripcion, coalesce(m.tomado_nombre, 'sin identificar') as identificado_por,
       coalesce((select string_agg(f.folio || case when f.marco_pagada then ' (marco pagada)' else '' end, ', ') from public.conciliacion_facturas f where f.movimiento_id = m.id), '') as facturas
  from public.conciliacion_movimientos m
 where m.fecha = date '2026-12-03' and m.monto in (4738.60, 5382.40)
 order by m.monto, 1;
