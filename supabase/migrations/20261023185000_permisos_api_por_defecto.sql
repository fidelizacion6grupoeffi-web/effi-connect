-- Permisos por defecto de la API sobre lo que se cree en public.
-- Effi Connect da por hecho el comportamiento clásico de Supabase: las tablas, secuencias y funciones nuevas de
-- public quedan accesibles a los roles de la API (anon, authenticated, service_role) y el acceso real lo deciden
-- las políticas RLS y los "revoke" de cada migración. En proyectos nuevos Supabase permite apagar ese
-- comportamiento ("Grant API access to new tables automatically"); si queda apagado, el panel recibiría
-- "permission denied" en todas las consultas. Esta migración va primero para que el resto del esquema se cree
-- igual en cualquier proyecto, sin depender de esa casilla.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
