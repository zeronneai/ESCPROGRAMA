-- =============================================================================
-- REVISAR QUE LOS PAGOS DE CADA CUENTA SIGUEN COMPLETOS (solo consulta, no cambia nada)
-- Por cuenta: estados de cuenta subidos, abonos, cuantos ya identificados y el ultimo dia subido.
-- =============================================================================
select m.banco, coalesce(m.cuenta, '(sin numero)') as cuenta, m.moneda,
       count(distinct m.conciliacion_id) as estados_subidos, count(*) as abonos,
       count(*) filter (where m.tomado_por is not null or m.previo) as identificados,
       max(m.fecha) as ultimo_dia,
       coalesce((select case when c.activo then 'en la lista' else 'QUITADA de la lista' end from public.conciliacion_cuentas c where c.cuenta = m.cuenta), 'no esta en la lista') as lista_del_dia
  from public.conciliacion_movimientos m
 group by m.banco, m.cuenta, m.moneda
 order by 1, 2;
