-- Conciliación por medio de pago: el cruce se hace en vivo contra Effi (función conciliacion). Aquí solo queda la
-- bitácora de los comprobantes de ingreso que el panel mandó crear: quién, cuándo, de qué venta y qué respondió Effi.
create table public.conc_ingresos (
  id bigint generated always as identity primary key,
  cuenta text not null references public.effi_accounts(slug),
  usuario text,
  t_trans int not null,          -- 4 remisión de venta · 1 factura de venta
  sucursal bigint not null,
  id_trans bigint not null,
  valor numeric not null,
  ok boolean not null,
  mensaje text,
  respuesta jsonb,
  creado_en timestamptz not null default now()
);
create index conc_ingresos_venta on public.conc_ingresos (cuenta, t_trans, sucursal, id_trans);
alter table public.conc_ingresos enable row level security;
revoke all on public.conc_ingresos from anon;
revoke insert, update, delete, truncate on public.conc_ingresos from authenticated;
create policy conc_ingresos_ver on public.conc_ingresos for select to authenticated using (public.app_es_owner());

create function public.conc_registrar(p_cuenta text, p_usuario text, p_t int, p_sucursal bigint, p_id bigint, p_valor numeric, p_ok boolean, p_mensaje text, p_respuesta jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.conc_ingresos (cuenta, usuario, t_trans, sucursal, id_trans, valor, ok, mensaje, respuesta)
  values (p_cuenta, p_usuario, p_t, p_sucursal, p_id, p_valor, p_ok, p_mensaje, p_respuesta);
$$;
revoke all on function public.conc_registrar(text, text, int, bigint, bigint, numeric, boolean, text, jsonb) from public, anon, authenticated;
grant execute on function public.conc_registrar(text, text, int, bigint, bigint, numeric, boolean, text, jsonb) to service_role;
