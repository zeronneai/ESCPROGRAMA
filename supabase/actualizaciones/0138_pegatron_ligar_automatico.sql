-- =============================================================================
-- 0138_pegatron_ligar_automatico.sql   (requiere 0117 y 0120)
-- PEDIDOS PEGATRON: LIGAR LOS CODIGOS EN AUTOMATICO
--  * En el catalogo cada articulo de Pegatron tiene su clave de Pegatron (ej. 460E-07VU000, en Baja) y
--    nuestra clave ESC- (ej. ESC-SBESDY-2XL) con el mismo nombre.
--  * Para cada numero de parte que todavia no esta ligado se busca su nombre y se liga con la clave ESC-:
--      1) del articulo con el mismo nombre,
--      2) o la del codigo del modelo que viene al final del nombre (ej. "..., SBESDY-2XL" -> ESC-SBESDY-2XL),
--      3) o la del articulo igual sin contar lo que va despues de la ultima coma.
--    Solo se liga si sale UNA sola clave; si no, se queda para ligarlo a mano.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
create or replace function public.texto_norm(p text) returns text language sql immutable as $$
  select regexp_replace(lower(translate(coalesce(p, ''), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun')), '[^a-z0-9]', '', 'g') $$;

create or replace function public.pegatron_auto_ligar(p_partes text[]) returns table (parte text, clave text, como text)
language plpgsql security definer set search_path = public as $$
declare v text; v_nom text; v_corte uuid; v_c text[]; v_tok text; v_pre text;
begin
  if not (public.is_buyer() or public.is_sales_manager()) then raise exception 'Solo la jefa de ventas o el comprador ligan los codigos' using errcode = '42501'; end if;
  select id into v_corte from public.plan_cortes order by fecha desc limit 1;
  for v in select distinct public.pegatron_parte_norm(x) from unnest(coalesce(p_partes, '{}')) x where length(public.pegatron_parte_norm(x)) >= 2 loop
    if exists (select 1 from public.pegatron_partes pp where pp.parte = v) then continue; end if;
    -- Nombre del articulo que tiene la clave de Pegatron.
    select n into v_nom from (
      select a.nombre n from public.articulos a where public.pegatron_parte_norm(a.clave) = v
      union all
      select ie.nombre from public.inv_existencias ie where ie.corte_id = v_corte and public.pegatron_parte_norm(ie.clave) = v
    ) s where n is not null limit 1;
    if v_nom is null then
      parte := v; clave := null; como := 'No está en el catálogo'; return next; continue;
    end if;
    -- 1) Mismo nombre.
    select array_agg(distinct c) into v_c from (
      select upper(trim(a.clave)) c, a.nombre n from public.articulos a where a.clave ilike 'ESC-%'
      union all
      select upper(trim(ie.clave)), ie.nombre from public.inv_existencias ie where ie.corte_id = v_corte and ie.clave ilike 'ESC-%'
    ) s where public.texto_norm(n) = public.texto_norm(v_nom);
    como := 'mismo nombre';
    -- 2) Codigo del modelo al final del nombre.
    if coalesce(cardinality(v_c), 0) <> 1 then
      v_tok := upper(trim(regexp_replace(v_nom, '^.*,', '')));
      select array_agg(distinct c) into v_c from (
        select upper(trim(a.clave)) c from public.articulos a where upper(trim(a.clave)) = 'ESC-' || v_tok
        union all
        select upper(trim(ie.clave)) from public.inv_existencias ie where ie.corte_id = v_corte and upper(trim(ie.clave)) = 'ESC-' || v_tok
      ) s where length(v_tok) >= 3;
      como := 'código del modelo';
    end if;
    -- 3) Mismo articulo sin lo que va despues de la ultima coma.
    if coalesce(cardinality(v_c), 0) <> 1 and position(',' in v_nom) > 0 then
      v_pre := public.texto_norm(regexp_replace(v_nom, ',[^,]*$', ''));
      select array_agg(distinct c) into v_c from (
        select upper(trim(a.clave)) c, a.nombre n from public.articulos a where a.clave ilike 'ESC-%'
        union all
        select upper(trim(ie.clave)), ie.nombre from public.inv_existencias ie where ie.corte_id = v_corte and ie.clave ilike 'ESC-%'
      ) s where position(',' in n) > 0 and public.texto_norm(regexp_replace(n, ',[^,]*$', '')) = v_pre and length(v_pre) >= 10;
      como := 'mismo artículo';
    end if;
    parte := v;
    if coalesce(cardinality(v_c), 0) = 1 then
      insert into public.pegatron_partes (parte, claves, factor, actualizado_por) values (v, v_c, 1, auth.uid()) on conflict on constraint pegatron_partes_pkey do nothing;
      clave := v_c[1];
    else
      clave := null;
      como := case when coalesce(cardinality(v_c), 0) = 0 then 'No encontré su clave ESC-' else 'Hay varias claves ESC- posibles' end;
    end if;
    return next;
  end loop;
end $$;
revoke all on function public.pegatron_auto_ligar(text[]) from public, anon;
grant execute on function public.pegatron_auto_ligar(text[]) to authenticated;
