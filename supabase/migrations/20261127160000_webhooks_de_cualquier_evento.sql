-- Avisos en vivo de CUALQUIER evento de Effi (no solo los recomendados).
-- Effi tiene muchos eventos de webhook y cada uno trae su propio secreto. Cuando una cuenta ya exige firma y llega un
-- aviso de un evento que todavía no tiene secreto guardado, effi-webhook lo rechaza (como antes) pero anota aquí el
-- nombre del evento. Así Configuración lo muestra solo y el dueño puede pegarle su secreto, sin tener que saberse
-- el código del evento. No se guarda el contenido del aviso.
create table public.effi_webhook_pendientes (
  cuenta   text not null,
  evento   text not null check (evento ~ '^[a-z_]+\.[a-z_]+$'),
  primera  timestamptz not null default now(),
  ultima   timestamptz not null default now(),
  veces    bigint not null default 1,
  primary key (cuenta, evento)
);
alter table public.effi_webhook_pendientes enable row level security;
revoke all on public.effi_webhook_pendientes from public, anon, authenticated;

-- Solo el servidor (effi-webhook). Tope de 300 eventos distintos por cuenta para que nadie pueda llenar la tabla.
create function public.effi_webhook_pendiente(p_cuenta text, p_evento text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_evento is null or p_evento !~ '^[a-z_]+\.[a-z_]+$' then return; end if;
  if not exists (select 1 from public.effi_accounts where slug = p_cuenta) then return; end if;
  update public.effi_webhook_pendientes set ultima = now(), veces = veces + 1 where cuenta = p_cuenta and evento = p_evento;
  if found then return; end if;
  if (select count(*) from public.effi_webhook_pendientes where cuenta = p_cuenta) >= 300 then return; end if;
  insert into public.effi_webhook_pendientes (cuenta, evento) values (p_cuenta, p_evento) on conflict do nothing;
end $$;
revoke all on function public.effi_webhook_pendiente(text, text) from public, anon, authenticated;
grant execute on function public.effi_webhook_pendiente(text, text) to service_role;

-- Al guardar el secreto de un evento deja de estar pendiente.
create or replace function public.app_config_guardar_secreto(p_cuenta text, p_evento text, p_secreto text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_secreto text := btrim(coalesce(p_secreto, ''));
begin
  if not public.app_es_owner() then raise exception 'Solo el dueño puede guardar secretos'; end if;
  if length(v_secreto) < 32 or length(v_secreto) > 200 then
    raise exception 'El secreto parece incompleto: cópialo entero desde Effi (64 caracteres)';
  end if;
  perform public.effi_set_webhook_secreto(p_cuenta, p_evento, v_secreto);
  delete from public.effi_webhook_pendientes where cuenta = p_cuenta and evento = p_evento;
end $$;

-- Quitar un evento que el dueño ya no usa: borra su secreto y lo saca de la lista de pendientes.
create function public.app_config_quitar_evento(p_cuenta text, p_evento text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.app_es_owner() then raise exception 'Solo el dueño puede quitar eventos'; end if;
  if p_evento is null or p_evento !~ '^[a-z_]+\.[a-z_]+$' then raise exception 'Evento inválido'; end if;
  if not exists (select 1 from public.effi_accounts where slug = p_cuenta) then raise exception 'Cuenta desconocida'; end if;
  delete from vault.secrets where name = 'effi_webhook_' || p_cuenta || '_' || p_evento;
  delete from public.effi_webhook_pendientes where cuenta = p_cuenta and evento = p_evento;
end $$;
revoke all on function public.app_config_quitar_evento(text, text) from public, anon;
grant execute on function public.app_config_quitar_evento(text, text) to authenticated;

-- La lista de Configuración trae también los eventos pendientes de secreto.
create or replace function public.app_config_lista() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when not public.app_es_owner() then null else jsonb_build_object(
    'funciones_listas', exists (select 1 from vault.secrets where name = 'effi_functions_url'),
    'cuentas', coalesce((select jsonb_agg(jsonb_build_object(
        'slug', a.slug, 'nombre', a.nombre, 'tipo', a.tipo, 'pais', a.pais, 'activa', a.activa,
        'tiene_key', k.id is not null,
        'key_guardada_en', k.updated_at,
        'guias', (select count(*) from public.effi_guias g where g.cuenta = a.slug),
        'ultimo_ok', (select max(s.ultimo_ok) from public.effi_sync_state s where s.cuenta = a.slug),
        'error', (select left(max(s.ultimo_error), 200) from public.effi_sync_state s where s.cuenta = a.slug and s.ultimo_error is not null),
        'carga', coalesce((select jsonb_agg(jsonb_build_object('recurso', j.recurso, 'estado', j.estado) order by j.id)
                           from public.effi_sync_jobs j where j.cuenta = a.slug and j.creado_en > now() - interval '7 days'), '[]'::jsonb),
        'secretos', coalesce((select jsonb_agg(substr(v.name, length('effi_webhook_' || a.slug || '_') + 1) order by v.name)
                              from vault.secrets v where v.name ~ public.app_config_patron_webhook(a.slug)), '[]'::jsonb),
        'avisos', (select count(*) from public.effi_webhook_events e where e.cuenta = a.slug),
        'ultimos_avisos', coalesce((select jsonb_object_agg(x.evento, x.ultimo) from (
            select e.evento, max(e.recibido_en) ultimo from public.effi_webhook_events e
            where e.cuenta = a.slug and e.evento is not null group by e.evento) x), '{}'::jsonb),
        'pendientes', coalesce((select jsonb_object_agg(p.evento, p.ultima)
                                from public.effi_webhook_pendientes p where p.cuenta = a.slug), '{}'::jsonb)
      ) order by a.slug)
      from public.effi_accounts a
      left join vault.secrets k on k.name = 'effi_api_key_' || a.slug
      where a.slug not like 'DEMO\_%'), '[]'::jsonb)
  ) end;
$$;
