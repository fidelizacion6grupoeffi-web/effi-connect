-- Supabase rechaza desde la API los UPDATE sin WHERE ("UPDATE requires a WHERE clause"), también dentro de funciones.
-- app_ajustes tiene una sola fila (id = true): las dos funciones que la cambian lo dicen de forma explícita.
create or replace function public.app_config_fidelizacion(p_modo text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.app_es_owner() then raise exception 'Solo el dueño puede cambiar los módulos del panel'; end if;
  if p_modo is null or p_modo not in ('oculto', 'junto', 'solo') then raise exception 'Opción no válida'; end if;
  update public.app_ajustes set fidelizacion = p_modo where id;
end $$;

create or replace function public.app_config_entrada_libre(p_activa boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.app_es_owner() then raise exception 'Solo el dueño puede cambiar el acceso al panel'; end if;
  update public.app_ajustes set entrada_libre = coalesce(p_activa, false) where id;
  if not coalesce(p_activa, false) then
    update public.app_usuarios set rol = 'rechazado', activo = false where email = 'acceso-libre@effi-connect.invalid';
  end if;
end $$;
