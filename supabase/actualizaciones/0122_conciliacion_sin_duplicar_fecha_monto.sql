-- =============================================================================
-- 0122_conciliacion_sin_duplicar_fecha_monto.sql   (requiere 0076)
-- SUBIR ESTADO DE CUENTA SIN DUPLICAR POR FECHA Y MONTO
--  * BBVA cambio su estado de cuenta: ahora la descripcion viene recortada y no trae el numero de cuenta.
--  * Al subir, un abono ya no se repite si en esa cuenta ya hay uno con la MISMA FECHA y el MISMO MONTO
--    (antes tambien comparaba la descripcion, que ahora cambia). Si ese dia hubo dos pagos iguales, se
--    respetan los dos: solo se agregan los que falten.
--  * Si el PDF no trae numero de cuenta, se usa la que elija finanzas al subir (o la ultima de ese banco y moneda).
-- Se puede volver a correr.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

create or replace function public.conciliacion_subir(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_mon public.currency; v_n integer; v_tot integer;
  v_banco text := left(coalesce(nullif(trim(p ->> 'banco'), ''), 'Banco'), 40);
  v_cuenta text := nullif(left(trim(coalesce(p ->> 'cuenta', '')), 30), '');
begin
  if not public.is_finanzas() then raise exception 'Solo finanzas sube conciliaciones' using errcode = '42501'; end if;
  if jsonb_typeof(p -> 'abonos') <> 'array' or jsonb_array_length(p -> 'abonos') = 0 then raise exception 'El estado de cuenta no trae abonos'; end if;
  if jsonb_array_length(p -> 'abonos') > 5000 then raise exception 'Demasiados movimientos'; end if;
  v_mon := case when p ->> 'moneda' = 'USD' then 'USD' else 'MXN' end;
  -- Sin numero de cuenta en el PDF: la ultima cuenta usada de ese banco y moneda.
  if v_cuenta is null then
    select cuenta into v_cuenta from public.conciliaciones
     where banco = v_banco and moneda = v_mon and cuenta is not null
     order by created_at desc limit 1;
  end if;
  insert into public.conciliaciones (banco, cuenta, moneda, desde, hasta, archivo_path, nombre_archivo, abonos)
  values (v_banco, v_cuenta, v_mon, nullif(p ->> 'desde', '')::date, nullif(p ->> 'hasta', '')::date,
          nullif(left(p ->> 'archivo_path', 300), ''), nullif(left(p ->> 'nombre_archivo', 200), ''), jsonb_array_length(p -> 'abonos'))
  returning id into v_id;

  with a as (
    select (x ->> 'fecha')::date as fecha, left(trim(coalesce(x ->> 'descripcion', '')), 500) as descripcion,
           nullif(left(trim(coalesce(x ->> 'referencia', '')), 80), '') as referencia, round((x ->> 'monto')::numeric, 2) as monto
      from jsonb_array_elements(p -> 'abonos') x
     where (x ->> 'monto')::numeric > 0 and nullif(x ->> 'fecha', '') is not null
  ), n as (
    -- k = numero de abono con esa fecha y monto dentro del PDF (1, 2, ...).
    select a.*, row_number() over (partition by fecha, monto order by descripcion, referencia nulls last) as k from a
  ), ya as (
    -- Cuantos hay ya subidos con esa fecha y monto en esa cuenta.
    select m.fecha, m.monto, count(*) as c
      from public.conciliacion_movimientos m
     where m.banco = v_banco and m.moneda = v_mon and coalesce(m.cuenta, '') = coalesce(v_cuenta, '')
       and m.fecha in (select fecha from a)
     group by m.fecha, m.monto
  ), ins as (
    insert into public.conciliacion_movimientos (conciliacion_id, banco, cuenta, moneda, fecha, descripcion, referencia, monto, clave)
    select v_id, v_banco, v_cuenta, v_mon, n.fecha, n.descripcion, n.referencia, n.monto,
           coalesce(v_cuenta, '') || '|' || n.fecha || '|' || n.monto || '|fm' || n.k
      from n left join ya on ya.fecha = n.fecha and ya.monto = n.monto
     where n.k > coalesce(ya.c, 0)
    on conflict (clave) do nothing
    returning 1
  )
  select count(*) into v_n from ins;
  select count(*) into v_tot from jsonb_array_elements(p -> 'abonos');
  update public.conciliaciones set nuevos = v_n where id = v_id;

  if v_n > 0 then
    insert into public.notifications (user_id, tipo, titulo, cuerpo, link, ref_id)
    select id, 'conciliacion', 'Nuevos pagos en Conciliaciones',
           v_n || ' abono(s) nuevo(s) de ' || v_banco || coalesce(' ' || right(v_cuenta, 4), '') || case when v_mon = 'USD' then ' (USD)' else '' end || ': identifica los tuyos.',
           '/vendedor/conciliaciones', v_id
      from public.profiles where activo and rol in ('vendedor', 'jefe_ventas');
  end if;
  return jsonb_build_object('id', v_id, 'nuevos', v_n, 'repetidos', v_tot - v_n, 'cuenta', v_cuenta);
end $$;
revoke all on function public.conciliacion_subir(jsonb) from public, anon;
grant execute on function public.conciliacion_subir(jsonb) to authenticated;

commit;
