// entrada: abre el panel SIN login cuando la entrada libre está encendida (app_ajustes.entrada_libre).
// POST → { ok, token_hash }. El navegador cambia ese token por una sesión con verifyOtp y queda dentro como
// "Acceso libre" (dueño). Es pública a propósito: con la entrada libre encendida, quien tenga la dirección entra.
// Con la entrada libre apagada responde 403 y el panel vuelve a pedir correo y clave.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const EMAIL = 'acceso-libre@effi-connect.invalid';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const cab = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };

async function rpc(fn: string, args: Record<string, unknown> = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: cab, body: JSON.stringify(args) });
  if (!res.ok) throw new Error(`${fn} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function enlace() {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: cab,
    body: JSON.stringify({ type: 'magiclink', email: EMAIL }),
  });
  return { ok: res.ok, status: res.status, j: await res.json().catch(() => ({})) };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { ok: false, mensaje: 'Solo POST' });
  try {
    if (!(await rpc('app_entrada_libre'))) return json(403, { ok: false, mensaje: 'Este panel pide correo y clave.' });

    let r = await enlace();
    if (!r.ok) {
      // La primera vez el usuario compartido no existe: se crea ya confirmado y se pide el enlace de nuevo.
      await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
        method: 'POST',
        headers: cab,
        body: JSON.stringify({ email: EMAIL, email_confirm: true, user_metadata: { nombre: 'Acceso libre', cedula: '00000' } }),
      });
      r = await enlace();
    }
    const token = r.j.hashed_token ?? r.j.properties?.hashed_token;
    const userId = r.j.id ?? r.j.user?.id;
    if (!r.ok || !token || !userId) {
      console.error('entrada', r.status, JSON.stringify(r.j).slice(0, 300));
      return json(500, { ok: false, mensaje: 'No se pudo abrir el panel. Intenta de nuevo.' });
    }
    await rpc('app_entrada_libre_usuario', { p_user: userId });
    return json(200, { ok: true, token_hash: token });
  } catch (e) {
    console.error('entrada', e);
    return json(500, { ok: false, mensaje: 'No se pudo abrir el panel. Intenta de nuevo.' });
  }
});
