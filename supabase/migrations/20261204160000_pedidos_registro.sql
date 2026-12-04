-- Pedidos: bitácora de lo que el panel crea en Effi (remisión desde una orden y guía de transporte).
-- La escribe solo el servidor (función `pedidos`); solo el dueño la lee.
create table public.ped_registro (
  id bigint generated always as identity primary key,
  cuenta text not null references public.effi_accounts(slug),
  usuario text,
  tipo text not null,            -- 'orden' o 'remision': de dónde partió
  sucursal bigint not null,
  id_origen bigint not null,
  transportadora text,
  ok boolean not null,
  mensaje text,
  detalle jsonb,
  creado_en timestamptz not null default now()
);
create index ped_registro_origen on public.ped_registro (cuenta, tipo, sucursal, id_origen);
alter table public.ped_registro enable row level security;
revoke all on public.ped_registro from anon;
revoke insert, update, delete, truncate on public.ped_registro from authenticated;
create policy ped_registro_ver on public.ped_registro for select to authenticated using (public.app_es_owner());

create function public.ped_registrar(p_cuenta text, p_usuario text, p_tipo text, p_sucursal bigint, p_id bigint, p_transportadora text, p_ok boolean, p_mensaje text, p_detalle jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.ped_registro (cuenta, usuario, tipo, sucursal, id_origen, transportadora, ok, mensaje, detalle)
  values (p_cuenta, p_usuario, p_tipo, p_sucursal, p_id, p_transportadora, p_ok, p_mensaje, p_detalle);
$$;
revoke all on function public.ped_registrar(text, text, text, bigint, bigint, text, boolean, text, jsonb) from public, anon, authenticated;
grant execute on function public.ped_registrar(text, text, text, bigint, bigint, text, boolean, text, jsonb) to service_role;
