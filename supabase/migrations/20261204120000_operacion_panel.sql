-- Panel de operación: lo que faltaba para verlo todo en una pantalla.
--   · Dinero en la calle: recaudo de guías entregadas que el wallet aún no paga + recaudo de guías que siguen en camino.
--   · Por producto: el campo "contenido" de la guía ("2 * Producto A. 1 * Producto B.") se separa por producto y el dinero
--     de la guía (recaudo, costo, fletes y fulfillment del wallet) se reparte por unidades.
-- Mismas reglas del resto del panel: guías vigentes creadas en el periodo (fecha local) y el wallet manda.
create function public.operacion_panel(p_cuenta text, p_desde date, p_hasta date) returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (select p_cuenta = any (public.app_cuentas_visibles_en(array['resumen']::text[])) as ok),
  g as (
    select v.sucursal, v.id, v.estado_u, v.contenido, v.est_guia_efficommerce, v.fecha_recaudo,
      coalesce(v.recaudo, false) as con_recaudo, coalesce(v.valor_recaudo, 0) as valor_recaudo,
      coalesce(w.recaudo, 0) as w_recaudo, coalesce(w.costo, 0) as costo, coalesce(w.flete, 0) as flete,
      coalesce(w.flete_dev, 0) as flete_dev, coalesce(w.fulfillment, 0) as fulfillment
    from public.v_guias v
    left join public.effi_mv_guia_wallet w on w.cuenta = v.cuenta and w.guia = v.guia
    where v.cuenta = p_cuenta and (select ok from permitido)
      and not v.anulada and v.estado_u <> 'EXCLUIDA'
      and v.fecha_trans >= p_desde::timestamptz - interval '1 day' and v.fecha_trans < p_hasta::timestamptz + interval '2 days'
      and v.fecha_local between p_desde and p_hasta
  ),
  calle as (
    select
      count(*) filter (where est_guia_efficommerce = 4 and fecha_recaudo is null and con_recaudo) as n_sin_liquidar,
      coalesce(sum(valor_recaudo) filter (where est_guia_efficommerce = 4 and fecha_recaudo is null and con_recaudo), 0) as sin_liquidar,
      count(*) filter (where estado_u in ('PENDIENTE', 'EN_TRANSITO', 'NOVEDAD', 'EN_OFICINA') and con_recaudo) as n_en_camino,
      coalesce(sum(valor_recaudo) filter (where estado_u in ('PENDIENTE', 'EN_TRANSITO', 'NOVEDAD', 'EN_OFICINA') and con_recaudo), 0) as en_camino
    from g
  ),
  lineas as (
    select g.sucursal, g.id, least(m[1]::numeric, 100000) as unidades, btrim(m[2]) as producto
    from g cross join lateral regexp_matches(coalesce(g.contenido, ''), '(\d{1,6})\s*\*\s*([^.*]+)', 'g') as m
    where btrim(m[2]) <> '' and m[1]::numeric > 0
  ),
  items as (
    select sucursal, id, unidades, producto from lineas
    union all
    select g.sucursal, g.id, 1, coalesce(nullif(btrim(regexp_replace(g.contenido, '\.\s*$', '')), ''), 'Sin contenido')
    from g where not exists (select 1 from lineas l where l.sucursal = g.sucursal and l.id = g.id)
  ),
  repartido as (
    select i.producto, i.unidades, g.sucursal, g.id, g.estado_u,
      i.unidades / sum(i.unidades) over (partition by i.sucursal, i.id) as peso,
      g.w_recaudo, g.costo, g.flete, g.flete_dev, g.fulfillment
    from items i join g on g.sucursal = i.sucursal and g.id = i.id
  ),
  productos as (
    select producto,
      count(distinct (sucursal, id)) as guias,
      sum(unidades) as unidades,
      count(distinct (sucursal, id)) filter (where estado_u = 'ENTREGADO') as entregadas,
      count(distinct (sucursal, id)) filter (where estado_u = 'DEVOLUCION') as devoluciones,
      count(distinct (sucursal, id)) filter (where estado_u in ('PENDIENTE', 'EN_TRANSITO', 'NOVEDAD', 'EN_OFICINA')) as abiertas,
      round(sum(peso * w_recaudo), 2) as recaudo,
      round(sum(peso * costo), 2) as costo,
      round(sum(peso * flete), 2) as flete,
      round(sum(peso * flete_dev), 2) as flete_dev,
      round(sum(peso * fulfillment), 2) as fulfillment
    from repartido group by producto
  )
  select jsonb_build_object(
    'calle', (select jsonb_build_object(
      'sin_liquidar', sin_liquidar, 'n_sin_liquidar', n_sin_liquidar,
      'en_camino', en_camino, 'n_en_camino', n_en_camino,
      'total', sin_liquidar + en_camino) from calle),
    'productos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'producto', producto, 'guias', guias, 'unidades', unidades,
        'entregadas', entregadas, 'devoluciones', devoluciones, 'abiertas', abiertas,
        'efectividad', round(entregadas::numeric / nullif(entregadas + devoluciones, 0), 4),
        'recaudo', recaudo, 'costo', costo, 'flete', flete, 'flete_dev', flete_dev, 'fulfillment', fulfillment,
        'utilidad', recaudo - costo - flete - flete_dev - fulfillment
      ) order by guias desc, producto)
      from (select * from productos order by guias desc, producto limit 200) p), '[]'::jsonb),
    'n_productos', (select count(*) from productos)
  );
$$;
revoke all on function public.operacion_panel(text, date, date) from public, anon;
grant execute on function public.operacion_panel(text, date, date) to authenticated, service_role;
