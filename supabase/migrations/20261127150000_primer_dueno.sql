-- ¿Ya hay dueño? La página pública /registro lo consulta para decirle a la primera persona que se registra que va a
-- quedar como dueña del panel (en vez de "espera a que el administrador te apruebe"). Solo devuelve sí o no.
create function public.app_hay_dueno() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_usuarios where rol = 'owner');
$$;
revoke all on function public.app_hay_dueno() from public;
grant execute on function public.app_hay_dueno() to anon, authenticated;
