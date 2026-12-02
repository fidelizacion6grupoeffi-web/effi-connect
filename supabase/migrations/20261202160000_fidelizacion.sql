-- Fidelización: control de los clientes que un fidelizador tiene asignados.
-- Tres revisiones: que la bonificación asignada sea la que corresponde por el volumen de guías, quién cumple años cada
-- mes y qué clientes crecen o caen en envíos. Los datos los carga el usuario desde el panel (su Excel de fidelizados);
-- no vienen de la API de Effi y nunca van en el repositorio.
--
-- El módulo viene OCULTO: es para quien hace fidelización, no para una tienda. En Configuración el dueño elige:
--   'oculto' (por defecto) · 'junto' (aparece con los demás módulos) · 'solo' (el panel muestra solo fidelización).
alter table public.app_ajustes
  add column fidelizacion text not null default 'oculto' check (fidelizacion in ('oculto', 'junto', 'solo'));

create function public.app_fidelizacion_modo() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select fidelizacion from public.app_ajustes), 'oculto');
$$;
revoke all on function public.app_fidelizacion_modo() from public, anon;
grant execute on function public.app_fidelizacion_modo() to authenticated, service_role;

create function public.app_config_fidelizacion(p_modo text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.app_es_owner() then raise exception 'Solo el dueño puede cambiar los módulos del panel'; end if;
  if p_modo is null or p_modo not in ('oculto', 'junto', 'solo') then raise exception 'Opción no válida'; end if;
  update public.app_ajustes set fidelizacion = p_modo;
end $$;
revoke all on function public.app_config_fidelizacion(text) from public, anon;
grant execute on function public.app_config_fidelizacion(text) to authenticated;

-- Quién entra a fidelización: el dueño, los socios y quien tenga el módulo 'fidelizacion' en sus permisos.
create function public.app_puede_fidelizacion() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.app_es_owner() or exists (
    select 1 from public.app_usuarios u
    where u.user_id = (select auth.uid()) and u.activo
      and (u.rol = 'socio' or (u.rol in ('empleado', 'proveedor') and exists (
        select 1 from public.app_permisos p where p.user_id = u.user_id and 'fidelizacion' = any (p.modulos)))));
$$;
revoke all on function public.app_puede_fidelizacion() from public, anon;
grant execute on function public.app_puede_fidelizacion() to authenticated, service_role;

-- Cuatro documentos: las reglas (mínimos por país), los clientes con sus guías por mes, los cumpleaños y a quién ya
-- se felicitó cada año. Son pocos datos (decenas o cientos de clientes) y se guardan enteros.
create table public.fide_datos (
  clave text primary key check (clave in ('reglas', 'clientes', 'cumples', 'felicitados')),
  valor jsonb not null,
  actualizado timestamptz not null default now()
);
alter table public.fide_datos enable row level security;
revoke all on public.fide_datos from anon;
create policy fide_datos_ver on public.fide_datos for select to authenticated using (public.app_puede_fidelizacion());
create policy fide_datos_crear on public.fide_datos for insert to authenticated with check (public.app_puede_fidelizacion());
create policy fide_datos_cambiar on public.fide_datos for update to authenticated
  using (public.app_puede_fidelizacion()) with check (public.app_puede_fidelizacion());

create function public.fide_datos_tocar() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.actualizado := now();
  return new;
end $$;
create trigger fide_datos_tocar before update on public.fide_datos
for each row execute function public.fide_datos_tocar();
