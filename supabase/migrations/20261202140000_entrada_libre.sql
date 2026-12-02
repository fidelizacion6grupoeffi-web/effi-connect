-- Entrada libre: el panel se puede usar SIN login.
-- Con entrada_libre = true (valor por defecto de esta edición) quien abre la dirección del panel entra de inmediato
-- como "Acceso libre", con permisos de dueño. No hay correo ni clave. Riesgo asumido: cualquiera que conozca la
-- dirección ve los datos y puede cambiar la configuración; por eso el dueño puede volver a exigir correo y clave
-- desde Configuración (app_config_entrada_libre(false)).
-- Por dentro nada más cambia: sigue habiendo una sesión de Supabase y las mismas políticas RLS; la función
-- `entrada` entrega esa sesión compartida solo mientras entrada_libre esté encendida.
create table public.app_ajustes (
  id boolean primary key default true check (id),
  entrada_libre boolean not null default true
);
insert into public.app_ajustes (id) values (true);
alter table public.app_ajustes enable row level security;
revoke all on public.app_ajustes from public, anon, authenticated;

-- La consulta la página de entrada, sin sesión: solo dice sí o no.
create function public.app_entrada_libre() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select entrada_libre from public.app_ajustes), false);
$$;
revoke all on function public.app_entrada_libre() from public;
grant execute on function public.app_entrada_libre() to anon, authenticated, service_role;

-- Solo el servidor (función `entrada`): deja al usuario compartido como dueño activo. No hace nada si la entrada
-- libre está apagada.
create function public.app_entrada_libre_usuario(p_user uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not public.app_entrada_libre() then return false; end if;
  update public.app_usuarios set rol = 'owner', activo = true, nombre = coalesce(nullif(nombre, ''), 'Acceso libre')
  where user_id = p_user and email = 'acceso-libre@effi-connect.invalid';
  return found;
end $$;
revoke all on function public.app_entrada_libre_usuario(uuid) from public, anon, authenticated;
grant execute on function public.app_entrada_libre_usuario(uuid) to service_role;

-- El dueño enciende o apaga la entrada libre. Al apagarla, el usuario compartido pierde el acceso: si no queda otro
-- dueño, la primera persona que se registre en /registro será la dueña (con su correo y su clave).
create function public.app_config_entrada_libre(p_activa boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.app_es_owner() then raise exception 'Solo el dueño puede cambiar el acceso al panel'; end if;
  update public.app_ajustes set entrada_libre = coalesce(p_activa, false);
  if not coalesce(p_activa, false) then
    update public.app_usuarios set rol = 'rechazado', activo = false where email = 'acceso-libre@effi-connect.invalid';
  end if;
end $$;
revoke all on function public.app_config_entrada_libre(boolean) from public, anon;
grant execute on function public.app_config_entrada_libre(boolean) to authenticated;
