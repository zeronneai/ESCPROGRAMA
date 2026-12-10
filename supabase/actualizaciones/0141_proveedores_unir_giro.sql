-- =============================================================================
-- 0141_proveedores_unir_giro.sql   (requiere 0140)
-- PROVEEDORES REPETIDOS Y "QUE VENDE" DESDE LOS ARTICULOS
--  * El proveedor de Planeacion queda LIGADO a su proveedor de Compras, asi ya no se duplica aunque el
--    nombre este escrito distinto (ej. TSINGAO en Planeacion y TSINGHAO en Proveedores).
--  * proveedor_unir(quitar, queda): pasa todo del repetido al bueno (evaluacion, cotizaciones, ordenes) y
--    el repetido queda inactivo y sin evaluar. Aqui ya se une TSINGAO -> TSINGHAO.
--  * "Que vende" (giro): a los que no lo tienen se les pone con los articulos que se les compran.
--  * Al final salen los posibles repetidos que quedan, para unirlos con proveedor_unir.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

alter table public.plan_proveedores add column if not exists supplier_id uuid references public.suppliers (id);

create or replace function public.plan_proveedor_a_evaluacion(p_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare pp public.plan_proveedores; v_id uuid;
begin
  select * into pp from public.plan_proveedores where id = p_id;
  if pp.id is null then return null; end if;
  v_id := pp.supplier_id;
  if v_id is null then
    select s.id into v_id from public.suppliers s
     where s.activo and (lower(trim(s.nombre)) = lower(trim(pp.nombre))
        or (pp.razon_social is not null and lower(trim(s.nombre)) = lower(trim(pp.razon_social)))
        or (pp.razon_social is not null and lower(trim(coalesce(s.razon_social, ''))) = lower(trim(pp.razon_social))))
     order by (lower(trim(s.nombre)) = lower(trim(pp.nombre))) desc
     limit 1;
  end if;
  if v_id is null then
    insert into public.suppliers (nombre, razon_social, tipo, pais, contacto_nombre, direccion, evaluar, created_by)
    values (trim(pp.nombre), left(pp.razon_social, 200),
            case when pp.origen = 'local' then 'nacional' else 'extranjero' end,
            case pp.origen when 'china' then 'China' when 'usa' then 'Estados Unidos' else 'México' end,
            left(pp.contacto, 150), left(pp.enviar_a, 300), true, auth.uid())
    returning id into v_id;
  else
    update public.suppliers set evaluar = true where id = v_id and not evaluar and activo;
  end if;
  update public.plan_proveedores set supplier_id = v_id where id = p_id and supplier_id is distinct from v_id;
  return v_id;
end $$;
revoke all on function public.plan_proveedor_a_evaluacion(uuid) from public, anon, authenticated;

-- Unir un proveedor repetido (p_quitar) con el bueno (p_queda).
create or replace function public.proveedor_unir(p_quitar uuid, p_queda uuid) returns text
language plpgsql security definer set search_path = public as $$
declare q public.suppliers; k public.suppliers;
begin
  if auth.uid() is not null and not public.is_buyer() then raise exception 'Solo el comprador une proveedores' using errcode = '42501'; end if;
  select * into q from public.suppliers where id = p_quitar;
  select * into k from public.suppliers where id = p_queda;
  if q.id is null or k.id is null or q.id = k.id then raise exception 'Proveedores invalidos'; end if;
  -- Evaluaciones (no se borran, ISO): pasan al bueno salvo en los periodos donde el bueno ya esta;
  -- ahi la del repetido se queda con el proveedor inactivo y ya no sale en la lista.
  update public.eval_proveedor e set supplier_id = p_queda
   where e.supplier_id = p_quitar
     and not exists (select 1 from public.eval_proveedor x where x.periodo_id = e.periodo_id and x.supplier_id = p_queda);
  update public.item_sourcing set supplier_id = p_queda where supplier_id = p_quitar;
  update public.ordenes_compra set supplier_id = p_queda where supplier_id = p_quitar;
  update public.plan_proveedores set supplier_id = p_queda where supplier_id = p_quitar or (supplier_id is null and lower(trim(nombre)) = lower(trim(q.nombre)));
  -- Lo que le faltaba al bueno se toma del repetido.
  update public.suppliers s set
    razon_social = coalesce(s.razon_social, q.razon_social), rfc = coalesce(s.rfc, q.rfc), pais = coalesce(s.pais, q.pais),
    giro = coalesce(s.giro, q.giro), contacto_nombre = coalesce(s.contacto_nombre, q.contacto_nombre), telefono = coalesce(s.telefono, q.telefono),
    correo = coalesce(s.correo, q.correo), direccion = coalesce(s.direccion, q.direccion), sitio_web = coalesce(s.sitio_web, q.sitio_web),
    condiciones_pago = coalesce(s.condiciones_pago, q.condiciones_pago), evaluar = s.evaluar or q.evaluar, activo = true
   where s.id = p_queda;
  update public.suppliers set activo = false, evaluar = false,
         notas = left(concat_ws(' · ', notas, 'Repetido: se unió con ' || k.nombre), 1000)
   where id = p_quitar;
  return q.nombre || ' -> ' || k.nombre;
end $$;
revoke all on function public.proveedor_unir(uuid, uuid) from public, anon;
grant execute on function public.proveedor_unir(uuid, uuid) to authenticated;

-- TSINGAO (de Planeacion) es TSINGHAO (de Compras).
select public.proveedor_unir(q.id, k.id)
  from public.suppliers q, public.suppliers k
 where upper(trim(q.nombre)) = 'TSINGAO' and upper(trim(k.nombre)) = 'TSINGHAO' and q.activo and k.activo;

-- Ligar los de Planeacion que todavia no estan ligados.
select public.plan_proveedor_a_evaluacion(id) from public.plan_proveedores where supplier_id is null;

-- "Que vende": las palabras principales de los articulos que se le compran (solo a los que no lo tienen).
update public.suppliers s set giro = left(x.giro, 200)
  from (
    select pp.supplier_id, string_agg(w.palabra, ', ' order by w.n desc, w.palabra) as giro
      from public.plan_proveedores pp
      join lateral (
        select upper(split_part(trim(a.nombre), ' ', 1)) as palabra, count(*) as n
          from public.plan_articulos a
         where a.proveedor_id = pp.id and a.activo and length(split_part(trim(a.nombre), ' ', 1)) >= 3
         group by 1 order by 2 desc limit 6
      ) w on true
     where pp.supplier_id is not null
     group by pp.supplier_id
  ) x
 where s.id = x.supplier_id and (s.giro is null or trim(s.giro) = '');

commit;

-- Posibles repetidos que quedan (mismas primeras letras); se unen con:
--   select public.proveedor_unir('<id del repetido>', '<id del bueno>');
select a.nombre as proveedor, a.id, b.nombre as parecido_a, b.id as id_parecido
  from public.suppliers a join public.suppliers b
    on a.id < b.id and a.activo and b.activo
   and left(regexp_replace(lower(a.nombre), '[^a-z0-9]', '', 'g'), 5) = left(regexp_replace(lower(b.nombre), '[^a-z0-9]', '', 'g'), 5)
 order by a.nombre;
