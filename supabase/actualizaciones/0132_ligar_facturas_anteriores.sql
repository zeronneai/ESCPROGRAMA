-- =============================================================================
-- 0132_ligar_facturas_anteriores.sql   (requiere 0075, 0108 y 0115)
-- EL PDF DE UNA FACTURA DE ANTES DE NOVIEMBRE SE LIGA A LA QUE YA ESTABA EN LA BITACORA
--  * Las facturas de antes de noviembre que se capturaron solo con folio y total (al identificar un pago)
--    no traen articulos, asi que no generan comision aunque se hayan pagado este mes.
--  * Ahora el vendedor sube el PDF de esa factura como siempre: se lee, pone el % de comision de cada
--    articulo y se liga a la MISMA venta (con su pago). No se duplica y no se manda a almacen.
--  * Se reconoce aunque el folio se haya escrito distinto (ej. 11227 y F11227).
--  * Las que ya se subieron y quedaron repetidas se ligan solas al correr esto: la del PDF se cancela y sus
--    articulos, cliente y PDF pasan a la anterior (la que tiene el pago).
--  * Al final se ve lo que se ligo y como quedaron las facturas F11227, F11219 y F11217 de Esteban Ruiz.
-- Como aplicarlo: pega este archivo COMPLETO en SQL Editor y presiona Run.
-- =============================================================================
begin;

-- Folios parecidos: el mismo numero, con o sin la serie (11227 = F11227 = F-011227).
create or replace function public.folio_digitos(p text) returns text language sql immutable as $$
  select nullif(ltrim(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '0'), '') $$;
create or replace function public.folio_letras(p text) returns text language sql immutable as $$
  select regexp_replace(upper(coalesce(p, '')), '[^A-Z]', '', 'g') $$;
create or replace function public.folio_parecido(a text, b text) returns boolean language sql immutable as $$
  select (public.folio_norm(a) <> '' and public.folio_norm(a) = public.folio_norm(b))
      or (public.folio_digitos(a) is not null and public.folio_digitos(a) = public.folio_digitos(b)
          and (public.folio_letras(a) = '' or public.folio_letras(b) = '' or public.folio_letras(a) = public.folio_letras(b))) $$;

-- La factura anterior (sin articulos) de ese vendedor con ese folio.
create or replace function public.venta_anterior_de(p_vend uuid, p_folio text) returns uuid
language sql stable security definer set search_path = public as $$
  select v.id from public.ventas v
   where v.vendedor_id = p_vend and v.anterior and v.tipo = 'venta' and v.cancelada_at is null
     and public.folio_parecido(v.factura, p_folio)
     and not exists (select 1 from public.venta_lineas l where l.venta_id = v.id)
   order by (public.folio_norm(v.factura) = public.folio_norm(p_folio)) desc, v.created_at
   limit 1 $$;
revoke all on function public.venta_anterior_de(uuid, text) from public, anon, authenticated;

-- Para la pantalla de subir factura: avisar que se va a ligar y pedir la comision.
create or replace function public.venta_anterior_buscar(p_folio text, p_por uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid; v public.ventas;
begin
  if not public.is_seller() then return null; end if;
  v_id := public.venta_anterior_de(case when p_por is not null and public.has_role('jefe_ventas') then p_por else auth.uid() end, p_folio);
  if v_id is null then return null; end if;
  select * into v from public.ventas where id = v_id;
  return jsonb_build_object('id', v.id, 'folio', v.factura, 'monto', v.monto, 'moneda', v.moneda,
    'pagada', v.porcentaje_cobrado >= 100, 'fecha_cobro', v.fecha_cobro);
end $$;
revoke all on function public.venta_anterior_buscar(text, uuid) from public, anon;
grant execute on function public.venta_anterior_buscar(text, uuid) to authenticated;

create or replace function public.venta_desde_factura(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_folio text := upper(trim(coalesce(p ->> 'folio', '')));
  v_uuid text := nullif(upper(trim(coalesce(p ->> 'uuid', ''))), '');
  v_rfc text := nullif(upper(regexp_replace(coalesce(p ->> 'rfc', ''), '[\s.-]', '', 'g')), '');
  v_razon text := nullif(left(trim(coalesce(p ->> 'razon_social', '')), 200), '');
  v_nombre text := nullif(left(trim(coalesce(p ->> 'nombre', '')), 200), '');
  v_dir text := nullif(left(trim(coalesce(p ->> 'direccion', '')), 300), '');
  v_tel text := nullif(left(trim(coalesce(p ->> 'telefono', '')), 40), '');
  v_pago text := case when p ->> 'pago' = 'credito' then 'credito' else 'contado' end;
  v_dias integer := nullif(p ->> 'dias_credito', '')::integer;
  v_fecha date := coalesce(nullif(p ->> 'fecha', '')::date, public.local_today());
  v_lineas jsonb := coalesce(p -> 'lineas', '[]'::jsonb);
  v_ent_nombre text := nullif(left(trim(coalesce(p ->> 'entrega_nombre', '')), 80), '');
  v_ent_dir text := nullif(left(trim(coalesce(p ->> 'entrega_direccion', '')), 300), '');
  v_elegido boolean := nullif(p ->> 'customer_id', '') is not null;
  v_matriz uuid; v_suc uuid; v_suc_nueva boolean := false;
  v_usado jsonb; v_ant uuid; v_cust uuid; v_nuevo boolean := false; v_venta uuid; v_salida uuid; v_catalogo boolean; l jsonb; v_clave text;
begin
  if not public.is_seller() then raise exception 'Las ventas las registran los vendedores' using errcode = '42501'; end if;
  if v_folio = '' then raise exception 'Falta el folio de la factura'; end if;
  if jsonb_typeof(v_lineas) <> 'array' or jsonb_array_length(v_lineas) = 0 then raise exception 'La factura no tiene articulos'; end if;
  if v_fecha > public.local_today() then raise exception 'La fecha de la factura no puede ser futura'; end if;
  v_usado := public.salida_folio_usado(v_folio);
  if v_usado is not null then
    raise exception '%', 'La factura ' || (v_usado ->> 'folio') || ' ya se subio el ' || (v_usado ->> 'fecha') || ' por '
      || coalesce(v_usado ->> 'subio', '?') || ' (' || (v_usado ->> 'estado_txt') || '). No se puede subir dos veces.';
  end if;
  if v_uuid is not null and exists (select 1 from public.ventas where upper(factura_uuid) = v_uuid and cancelada_at is null) then
    raise exception 'Esa factura (folio fiscal %) ya esta registrada', v_uuid;
  end if;
  if v_rfc is not null and not public.rfc_valido(v_rfc) then v_rfc := null; end if;
  if v_tel is not null and length(regexp_replace(v_tel, '\D', '', 'g')) < 7 then v_tel := null; end if;

  -- Cliente: el que eligio el vendedor, o el de la factura (RFC o nombre), o uno nuevo.
  if nullif(p ->> 'customer_id', '') is not null then
    select id into v_cust from public.customers where id = (p ->> 'customer_id')::uuid and activo;
    if v_cust is null then raise exception 'Cliente no encontrado'; end if;
  else
    v_cust := public.cliente_de_factura(v_rfc, v_nombre, v_razon);
  end if;
  if v_cust is not null then
    -- Se completan los datos que le falten (no se pisa lo que ya tiene).
    update public.customers
       set razon_social = coalesce(razon_social, v_razon),
           rfc = coalesce(rfc, case when v_rfc in ('XAXX010101000', 'XEXX010101000') then null else v_rfc end),
           direccion = coalesce(direccion, v_dir),
           contacto_telefono = coalesce(contacto_telefono, v_tel)
     where id = v_cust
       and (razon_social is null or rfc is null or direccion is null or contacto_telefono is null);
  else
    if coalesce(v_nombre, v_razon) is null then raise exception 'Falta el nombre del cliente'; end if;
    insert into public.customers (nombre, tipo, razon_social, rfc, direccion, contacto_telefono, created_by)
    values (coalesce(v_nombre, v_razon), 'cliente', v_razon,
            case when v_rfc in ('XAXX010101000', 'XEXX010101000') then null else v_rfc end, v_dir, v_tel, auth.uid())
    returning id into v_cust;
    v_nuevo := true;
  end if;

  -- Domicilio de entrega distinto al fiscal: va como SUCURSAL del cliente (se busca o se crea).
  if v_ent_dir is not null then
    select coalesce(parent_id, id) into v_matriz from public.customers where id = v_cust;
    if v_elegido and exists (select 1 from public.customers where id = v_cust and parent_id is not null) then
      v_suc := v_cust;  -- el vendedor ya eligio la sucursal
    else
      select id into v_suc from public.customers
       where parent_id = v_matriz and activo
         and (lower(coalesce(direccion, '')) = lower(v_ent_dir)
              or (v_ent_nombre is not null and lower(sucursal) = lower(v_ent_nombre)))
       order by (lower(coalesce(direccion, '')) = lower(v_ent_dir)) desc, created_at limit 1;
      if v_suc is null then
        insert into public.customers (parent_id, sucursal, nombre, direccion, contacto_telefono, created_by)
        values (v_matriz, coalesce(v_ent_nombre, left('Entrega ' || v_ent_dir, 80)), 'sucursal', v_ent_dir, v_tel, auth.uid())
        returning id into v_suc;
        v_suc_nueva := true;
      end if;
    end if;
    v_cust := v_suc;
  end if;

  -- Factura de antes de noviembre que ya estaba en su bitacora (capturada solo con folio y total al identificar
  -- un pago): el PDF se liga a ESA misma venta (no se duplica, no va a almacen) y se le ponen los articulos.
  v_ant := public.venta_anterior_de(coalesce(nullif(current_setting('esc.venta_por', true), '')::uuid, auth.uid()), v_folio);
  if v_ant is not null then
    update public.ventas
       set customer_id = v_cust, factura = v_folio,
           fecha = case when v_fecha < date '2026-11-01' then v_fecha else fecha end,
           monto = coalesce(nullif(p ->> 'total', '')::numeric, monto),
           pago = v_pago, dias_credito = case when v_pago = 'credito' then case when v_dias between 1 and 365 then v_dias else 30 end end,
           factura_uuid = coalesce(v_uuid, factura_uuid),
           factura_path = coalesce(nullif(p ->> 'pdf_path', ''), factura_path),
           factura_nombre = coalesce(left(nullif(p ->> 'pdf_nombre', ''), 200), factura_nombre),
           xml_path = coalesce(nullif(p ->> 'xml_path', ''), xml_path),
           pedido = coalesce(pedido, nullif(left(trim(coalesce(p ->> 'pedido', '')), 80), '')),
           comentarios = left(concat_ws(' · ', comentarios, 'Se ligo el PDF de la factura ' || v_folio || ' el ' || to_char(public.local_today(), 'DD/MM/YYYY'),
                                        nullif(left(trim(coalesce(p ->> 'comentarios', '')), 2000), '')), 2000)
     where id = v_ant;
    v_venta := v_ant;
  else
    -- Almacen: solo si esta conectado (Configuracion) y hay articulos del catalogo que cargar.
    select exists (
      select 1 from jsonb_array_elements(v_lineas) x
        join public.articulos a on upper(a.clave) = upper(trim(coalesce(x ->> 'clave', '')))
    ) into v_catalogo;
    if v_catalogo and public.almacen_ventas_activo() then
      v_salida := public.salida_crear(v_folio, v_fecha,
        coalesce((select nombre from public.customers where id = v_cust), v_nombre, v_razon),
        nullif(p ->> 'vendedor_factura', ''), nullif(p ->> 'notas_almacen', ''),
        nullif(p ->> 'pdf_path', ''), nullif(p ->> 'pdf_nombre', ''), nullif(p ->> 'xml_path', ''), v_lineas);
    end if;

    insert into public.ventas (customer_id, fecha, factura, monto, moneda, pago, dias_credito, entregado, porcentaje_cobrado,
                               comentarios, origen, factura_uuid, factura_path, factura_nombre, xml_path, pedido)
    values (v_cust, v_fecha, v_folio, nullif(p ->> 'total', '')::numeric,
            case when p ->> 'moneda' = 'USD' then 'USD' else 'MXN' end::public.currency,
            v_pago, case when v_pago = 'credito' then case when v_dias between 1 and 365 then v_dias else 30 end end, false, 0,
            nullif(left(trim(coalesce(p ->> 'comentarios', '')), 2000), ''), 'factura', v_uuid,
            nullif(p ->> 'pdf_path', ''), left(nullif(p ->> 'pdf_nombre', ''), 200), nullif(p ->> 'xml_path', ''),
            nullif(left(trim(coalesce(p ->> 'pedido', '')), 80), ''))
    returning id into v_venta;
  end if;

  for l in select * from jsonb_array_elements(v_lineas) loop
    v_clave := nullif(upper(trim(coalesce(l ->> 'clave', ''))), '');
    insert into public.venta_lineas (venta_id, articulo_id, descripcion, cantidad, importe, comision_pct, envio)
    values (v_venta, (select id from public.articulos where upper(clave) = v_clave limit 1),
            left(coalesce(nullif(trim(coalesce(l ->> 'descripcion', '')), ''), v_clave, 'Partida'), 300),
            nullif(l ->> 'cantidad', '')::numeric,
            case when coalesce(nullif(l ->> 'importe', '')::numeric, -1) >= 0 then round((l ->> 'importe')::numeric, 2) end,
            case when coalesce(nullif(l ->> 'comision_pct', '')::numeric, -1) between 0 and 100 then round((l ->> 'comision_pct')::numeric, 2) end,
            case when coalesce(nullif(l ->> 'envio', '')::numeric, 0) > 0
                  and (l ->> 'envio')::numeric <= coalesce(nullif(l ->> 'importe', '')::numeric, 0)
                 then round((l ->> 'envio')::numeric, 2) end);
  end loop;

  if v_salida is not null then update public.salidas set venta_id = v_venta where id = v_salida; end if;
  return jsonb_build_object('venta_id', v_venta, 'salida_id', v_salida, 'customer_id', v_cust, 'cliente_nuevo', v_nuevo,
                            'sucursal_id', v_suc, 'sucursal_nueva', v_suc_nueva, 'ligada_anterior', v_ant is not null);
end $$;


-- Las que ya quedaron repetidas: la del PDF pasa todo a la anterior (que tiene el pago) y se cancela.
create or replace function public.ligar_facturas_anteriores() returns table (vendedor text, folio_anterior text, folio_pdf text, articulos integer, aviso text)
language plpgsql security definer set search_path = public as $$
declare r record; n integer; v_aviso text;
begin
  for r in
    select a.id a_id, a.factura a_folio, f.id f_id, f.factura f_folio, p.nombre vend
      from public.ventas a
      join public.ventas f on f.vendedor_id = a.vendedor_id and f.id <> a.id and not f.anterior and f.origen = 'factura'
                          and f.tipo = 'venta' and f.cancelada_at is null and public.folio_parecido(a.factura, f.factura)
      left join public.profiles p on p.id = a.vendedor_id
     where a.anterior and a.tipo = 'venta' and a.cancelada_at is null
       and not exists (select 1 from public.venta_lineas l where l.venta_id = a.id)
     order by a.created_at
  loop
    -- Si la anterior ya se ligo en una vuelta de este mismo ciclo, no se repite.
    if exists (select 1 from public.venta_lineas l where l.venta_id = r.a_id)
       or exists (select 1 from public.ventas x where x.id = r.f_id and x.cancelada_at is not null) then continue; end if;
    update public.ventas set cancelada_at = now(),
           comentarios = left(concat_ws(' · ', comentarios, 'Repetida: se ligo a la factura anterior ' || r.a_folio || ' (la que tiene el pago).'), 2000)
     where id = r.f_id;
    update public.venta_lineas set venta_id = r.a_id where venta_id = r.f_id;
    get diagnostics n = row_count;
    update public.conciliacion_facturas set venta_id = r.a_id where venta_id = r.f_id;
    update public.salidas set venta_id = r.a_id where venta_id = r.f_id;
    if not exists (select 1 from public.factura_recepcion x where x.venta_id = r.a_id and x.estado <> 'rechazada') then
      update public.factura_recepcion set venta_id = r.a_id where venta_id = r.f_id;
    end if;
    update public.ventas a
       set customer_id = f.customer_id, factura = f.factura,
           fecha = case when f.fecha < date '2026-11-01' then f.fecha else a.fecha end,
           monto = coalesce(f.monto, a.monto), pago = f.pago, dias_credito = f.dias_credito,
           factura_uuid = coalesce(f.factura_uuid, a.factura_uuid), factura_path = coalesce(f.factura_path, a.factura_path),
           factura_nombre = coalesce(f.factura_nombre, a.factura_nombre), xml_path = coalesce(f.xml_path, a.xml_path),
           pedido = coalesce(a.pedido, f.pedido), orden_compra = coalesce(a.orden_compra, f.orden_compra),
           vendedor_factura = coalesce(a.vendedor_factura, f.vendedor_factura),
           subtotal = case when f.subtotal_estimado is false then f.subtotal else a.subtotal end,
           subtotal_estimado = case when f.subtotal_estimado is false then false else a.subtotal_estimado end,
           tipo_cambio = coalesce(a.tipo_cambio, f.tipo_cambio), tipo_cambio_fuente = coalesce(a.tipo_cambio_fuente, f.tipo_cambio_fuente),
           comentarios = left(concat_ws(' · ', a.comentarios, 'Se ligo el PDF de la factura ' || f.factura || ' (estaba repetida).'), 2000)
      from public.ventas f
     where a.id = r.a_id and f.id = r.f_id;
    select case when exists (select 1 from public.salidas s where s.venta_id = r.a_id and s.estado not in ('cancelada', 'cargada'))
                then 'Se mando a almacen como salida por cargar; si ya se entrego, cancelala en Entregas.' end into v_aviso;
    vendedor := r.vend; folio_anterior := r.a_folio; folio_pdf := r.f_folio; articulos := n; aviso := v_aviso;
    return next;
  end loop;
end $$;
revoke all on function public.ligar_facturas_anteriores() from public, anon, authenticated;

commit;

-- Resultado: lo que se ligo ahora y como quedaron las de Esteban Ruiz.
select jsonb_pretty(jsonb_build_object(
  'ligadas_ahora', coalesce((select jsonb_agg(to_jsonb(x)) from public.ligar_facturas_anteriores() x), '[]'::jsonb),
  'esteban_ruiz', coalesce((select jsonb_agg(jsonb_build_object(
      'folio', v.factura, 'antes_de_noviembre', v.anterior, 'subida_con', case when v.origen = 'factura' then 'PDF' else 'a mano' end,
      'cancelada', v.cancelada_at is not null, 'articulos', (select count(*) from public.venta_lineas l where l.venta_id = v.id),
      'articulos_sin_comision', (select count(*) from public.venta_lineas l where l.venta_id = v.id and l.comision_pct is null),
      'pagada', v.porcentaje_cobrado >= 100, 'fecha_pago', v.fecha_cobro, 'tiene_pdf', v.factura_path is not null,
      'cliente', (select c.nombre from public.customers c where c.id = v.customer_id)) order by v.factura, v.created_at)
     from public.ventas v join public.profiles p on p.id = v.vendedor_id
    where p.nombre ilike '%esteban%' and v.tipo = 'venta' and public.folio_digitos(v.factura) in ('11227', '11219', '11217')), '[]'::jsonb)
)) as resultado;
