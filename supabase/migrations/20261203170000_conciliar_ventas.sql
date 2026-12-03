-- Conciliación manual: el usuario marca cada venta como conciliada (botón "Conciliar") y pasa al apartado de
-- conciliados; puede devolverla. Es su control propio: no cambia nada en Effi.
create table public.conc_conciliadas (
  cuenta text not null references public.effi_accounts(slug),
  t_trans int not null,            -- 4 remisión de venta · 1 factura de venta
  sucursal bigint not null,
  id_trans bigint not null,
  usuario uuid default auth.uid(),
  creado_en timestamptz not null default now(),
  primary key (cuenta, t_trans, sucursal, id_trans)
);
alter table public.conc_conciliadas enable row level security;
revoke all on public.conc_conciliadas from anon;
revoke insert, update, delete, truncate on public.conc_conciliadas from authenticated;
create policy conc_conciliadas_ver on public.conc_conciliadas for select to authenticated using (public.app_es_owner());

-- p_ventas: [{"t": 4, "sucursal": 1, "id": 213}, …]. p_conciliada = true las marca; false las devuelve.
create function public.conc_marcar(p_cuenta text, p_ventas jsonb, p_conciliada boolean) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.app_es_owner() then raise exception 'Solo el dueño puede conciliar'; end if;
  if jsonb_typeof(p_ventas) is distinct from 'array' or jsonb_array_length(p_ventas) > 2000 then raise exception 'Lista de ventas no válida'; end if;
  if p_conciliada then
    insert into public.conc_conciliadas (cuenta, t_trans, sucursal, id_trans, usuario)
    select p_cuenta, (v->>'t')::int, (v->>'sucursal')::bigint, (v->>'id')::bigint, (select auth.uid())
    from jsonb_array_elements(p_ventas) v
    where (v->>'t')::int in (1, 4)
    on conflict do nothing;
  else
    delete from public.conc_conciliadas c
    using jsonb_array_elements(p_ventas) v
    where c.cuenta = p_cuenta and c.t_trans = (v->>'t')::int and c.sucursal = (v->>'sucursal')::bigint and c.id_trans = (v->>'id')::bigint;
  end if;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.conc_marcar(text, jsonb, boolean) from public, anon;
grant execute on function public.conc_marcar(text, jsonb, boolean) to authenticated;
