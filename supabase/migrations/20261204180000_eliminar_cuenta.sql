-- Eliminar una cuenta de Effi desde Configuración: borra la cuenta, todos sus datos en el panel (guías, wallet,
-- novedades, permisos, bitácoras…) y sus llaves guardadas. No toca nada en Effi. No se puede deshacer.
-- Para confirmar hay que mandar el mismo código de la cuenta (lo escribe el dueño en pantalla).
create function public.app_config_eliminar_cuenta(p_slug text, p_confirmar text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  v_filas bigint := 0;
  v_n bigint;
  v_pendiente boolean;
  v_vuelta int := 0;
begin
  if not public.app_es_owner() then raise exception 'Solo el dueño puede eliminar cuentas'; end if;
  if p_slug like 'DEMO\_%' or not exists (select 1 from public.effi_accounts where slug = p_slug) then raise exception 'Cuenta desconocida'; end if;
  if p_confirmar is distinct from p_slug then raise exception 'Para eliminar escribe el código de la cuenta: %', p_slug; end if;
  -- Que el sync no escriba a mitad del borrado (effi_sync_try_lock devuelve null cuando el candado está tomado).
  if coalesce(public.effi_sync_try_lock(300), false) is false then
    raise exception 'El panel está actualizando datos en este momento: intenta de nuevo en un minuto.';
  end if;

  -- Tablas que apuntan a la cuenta. Si una depende de otra, se repite la vuelta hasta que todas queden limpias.
  loop
    v_pendiente := false;
    v_vuelta := v_vuelta + 1;
    for t in
      select c.conrelid::regclass as tabla, a.attname as columna
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'f' and c.confrelid = 'public.effi_accounts'::regclass
    loop
      begin
        execute format('delete from %s where %I = $1', t.tabla, t.columna) using p_slug;
        get diagnostics v_n = row_count;
        v_filas := v_filas + v_n;
      exception when foreign_key_violation then
        v_pendiente := true;
      end;
    end loop;
    exit when not v_pendiente;
    if v_vuelta >= 5 then
      perform public.effi_sync_unlock();
      raise exception 'No se pudo eliminar: hay datos de la cuenta enlazados entre sí.';
    end if;
  end loop;

  -- Tablas con la columna "cuenta" que no tienen el enlace declarado.
  for t in
    select format('%I.%I', c.table_schema, c.table_name)::regclass as tabla
    from information_schema.columns c
    join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'cuenta' and c.data_type = 'text'
  loop
    execute format('delete from %s where cuenta = $1', t.tabla) using p_slug;
    get diagnostics v_n = row_count;
    v_filas := v_filas + v_n;
  end loop;

  delete from vault.secrets where name = 'effi_api_key_' || p_slug or name ~ public.app_config_patron_webhook(p_slug);
  delete from public.effi_accounts where slug = p_slug;
  perform public.effi_sync_unlock();
  return jsonb_build_object('cuenta', p_slug, 'filas', v_filas);
end $$;
revoke all on function public.app_config_eliminar_cuenta(text, text) from public, anon;
grant execute on function public.app_config_eliminar_cuenta(text, text) to authenticated;
