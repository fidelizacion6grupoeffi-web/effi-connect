-- Informes de operación (etapa 2): ciudades por departamento, fletes y devoluciones, y productos por ciudad.
-- Mismas reglas del panel: guías vigentes creadas en el periodo (fecha local); el dinero sale del wallet.

-- "2 * Producto A. 1 * Producto B." -> (2, Producto A), (1, Producto B). Sin ese formato: una unidad del contenido completo.
create function public.operacion_items(p_contenido text) returns table (unidades numeric, producto text)
language sql immutable set search_path = '' as $$
  with l as (
    select least(m[1]::numeric, 100000) as unidades, btrim(m[2]) as producto
    from regexp_matches(coalesce(p_contenido, ''), '(\d{1,6})\s*\*\s*([^.*]+)', 'g') as m
    where btrim(m[2]) <> '' and m[1]::numeric > 0
  )
  select unidades, producto from l
  union all
  select 1, coalesce(nullif(btrim(regexp_replace(p_contenido, '\.\s*$', '')), ''), 'Sin contenido')
  where not exists (select 1 from l);
$$;
revoke all on function public.operacion_items(text) from public, anon;
grant execute on function public.operacion_items(text) to authenticated, service_role;

create function public.operacion_informes(p_cuenta text, p_desde date, p_hasta date) returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (select p_cuenta = any (public.app_cuentas_visibles_en(array['resumen']::text[])) as ok),
  g as (
    select v.sucursal, v.id, v.estado_u, v.contenido,
      coalesce(nullif(btrim(v.nombre_provincia_destinatario), ''), 'Sin departamento') as depto,
      coalesce(nullif(btrim(v.nombre_ciudad_destinatario), ''), 'Sin ciudad') as ciudad,
      coalesce(v.nombre_transportadora_efficommerce, v.nombre_transportadora, 'Sin transportadora') as transp,
      coalesce(v.recaudo, false) as con_recaudo, coalesce(v.valor_recaudo, 0) as valor_recaudo, coalesce(v.valor_flete, 0) as valor_flete,
      coalesce(w.recaudo, 0) as w_recaudo, coalesce(w.flete, 0) as flete,
      coalesce(w.flete_dev, 0) as flete_dev, coalesce(w.fulfillment, 0) as fulfillment
    from public.v_guias v
    left join public.effi_mv_guia_wallet w on w.cuenta = v.cuenta and w.guia = v.guia
    where v.cuenta = p_cuenta and (select ok from permitido)
      and not v.anulada and v.estado_u <> 'EXCLUIDA'
      and v.fecha_trans >= p_desde::timestamptz - interval '1 day' and v.fecha_trans < p_hasta::timestamptz + interval '2 days'
      and v.fecha_local between p_desde and p_hasta
  ),
  ciudades as (
    select depto, ciudad, count(*) as guias,
      count(*) filter (where estado_u = 'ENTREGADO') as entregadas,
      count(*) filter (where estado_u = 'DEVOLUCION') as devoluciones,
      count(*) filter (where estado_u in ('PENDIENTE', 'EN_TRANSITO', 'NOVEDAD', 'EN_OFICINA')) as abiertas,
      sum(w_recaudo) as recaudo, sum(flete) as flete, sum(flete_dev) as flete_dev
    from g group by 1, 2
  ),
  ciudad_transp as (
    select depto, ciudad, transp, count(*) as guias,
      count(*) filter (where estado_u = 'ENTREGADO') as entregadas,
      count(*) filter (where estado_u = 'DEVOLUCION') as devoluciones
    from g group by 1, 2, 3
  ),
  fletes as (
    select transp, count(*) as guias,
      count(*) filter (where estado_u = 'ENTREGADO') as entregadas,
      count(*) filter (where estado_u = 'DEVOLUCION') as devoluciones,
      round(avg(valor_flete) filter (where valor_flete > 0), 2) as flete_guia_prom,
      sum(flete) as flete, count(*) filter (where flete <> 0) as n_flete,
      sum(flete_dev) as flete_dev, count(*) filter (where flete_dev <> 0) as n_flete_dev,
      sum(fulfillment) as fulfillment, sum(w_recaudo) as recaudo
    from g group by 1
  ),
  prod_ciudad as (
    select i.producto, g.depto, g.ciudad,
      count(distinct (g.sucursal, g.id)) as guias, sum(i.unidades) as unidades,
      count(distinct (g.sucursal, g.id)) filter (where g.estado_u = 'ENTREGADO') as entregadas,
      count(distinct (g.sucursal, g.id)) filter (where g.estado_u = 'DEVOLUCION') as devoluciones
    from g cross join lateral public.operacion_items(g.contenido) i
    group by 1, 2, 3
  )
  select jsonb_build_object(
    'ciudades', coalesce((select jsonb_agg(to_jsonb(c)) from (select * from ciudades order by guias desc, depto, ciudad limit 1500) c), '[]'::jsonb),
    'ciudad_transp', coalesce((select jsonb_agg(to_jsonb(c)) from (select * from ciudad_transp order by guias desc, depto, ciudad, transp limit 3000) c), '[]'::jsonb),
    'fletes', coalesce((select jsonb_agg(to_jsonb(f) order by f.guias desc, f.transp) from fletes f), '[]'::jsonb),
    'prod_ciudad', coalesce((select jsonb_agg(to_jsonb(p)) from (select * from prod_ciudad order by guias desc, producto, depto, ciudad limit 3000) p), '[]'::jsonb)
  );
$$;
revoke all on function public.operacion_informes(text, date, date) from public, anon;
grant execute on function public.operacion_informes(text, date, date) to authenticated, service_role;
