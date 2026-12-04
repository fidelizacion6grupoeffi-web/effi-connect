// pedidos: los pedidos de Effi en una sola lista, en vivo y solo de consulta.
//   · Órdenes de venta pendientes (sin remisión ni factura)  → "por remisionar"
//   · Remisiones de venta sin guía                           → "por guía"
//   · Remisiones con guía, con el estado y la transportadora de la guía
//
// POST /functions/v1/pedidos   (Authorization: Bearer <sesión del dueño>)
//   { accion: "consultar", cuenta, desde, hasta }
//
// No crea ni cambia nada en Effi. Solo el dueño del panel (la lista trae teléfono y dirección de los clientes).
// La API key nunca sale de aquí.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_ENV = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const EFFI_API = 'https://effi.com.co/api';
const MIN_GAP_MS = 560; // 120 peticiones/min por API key
const MAX_PAGINAS = 30; // por recurso: hasta 3.000 registros por consulta

type Json = Record<string, any>;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const num = (x: unknown) => Number(x) || 0;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

async function rpc(fn: string, body: unknown, token = SERVICE_KEY, apikey = SERVICE_KEY) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${fn} HTTP ${res.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

class Effi {
  private ultima = 0;
  constructor(private key: string) {}
  private async turno() {
    const espera = this.ultima + MIN_GAP_MS - Date.now();
    if (espera > 0) await sleep(espera);
    this.ultima = Date.now();
  }
  async get(recurso: string, params: Record<string, string | number>): Promise<{ status: number; j: Json }> {
    for (let intento = 0; ; intento++) {
      await this.turno();
      const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
      const res = await fetch(`${EFFI_API}/${recurso}?${qs}`, { headers: { Authorization: `Bearer ${this.key}`, Accept: 'application/json' } });
      if (res.status === 429 && intento < 3) { await sleep(Math.min(Number(res.headers.get('retry-after') || 5), 20) * 1000); continue; }
      if (res.status >= 500 && intento < 2) { await sleep(2000); continue; }
      const j = await res.json().catch(() => ({}));
      return { status: res.status, j };
    }
  }
  /** Todas las páginas (hasta MAX_PAGINAS). `negado` = la API key no tiene permiso sobre ese recurso. */
  async todo(recurso: string, params: Record<string, string | number>) {
    const filas: Json[] = [];
    let paginas = 1, total = 0;
    for (let p = 1; p <= paginas && p <= MAX_PAGINAS; p++) {
      const { status, j } = await this.get(recurso, { ...params, por_pagina: 100, pagina: p });
      if (status === 401 || status === 403) return { filas, total, truncado: false, negado: true };
      if (j?.ok !== true) throw new Error(`Effi ${recurso} HTTP ${status}: ${String(j?.mensaje ?? '').slice(0, 160)}`);
      filas.push(...(j.data ?? []));
      paginas = num(j.paginacion?.total_paginas) || 1;
      total = num(j.paginacion?.total);
    }
    return { filas, total, truncado: paginas > MAX_PAGINAS, negado: false };
  }
}

const texto = (x: unknown) => (x != null && String(x).trim() !== '' && !/^\d+$/.test(String(x).trim()) ? String(x).trim() : null);
const txt = (x: unknown) => (x == null ? '' : String(x).trim());
/** Primer campo con valor entre varios nombres posibles (la API nombra distinto según el recurso). */
const uno = (r: Json, ...nombres: string[]) => { for (const n of nombres) { const v = txt(r[n]); if (v) return v; } return ''; };

const productos = (r: Json) => (Array.isArray(r.lista_detalles) ? r.lista_detalles : [])
  .map((d: Json) => ({ nombre: txt(d.descripcion) || `Artículo ${txt(d.articulo)}`, cantidad: num(d.cantidad) || 1 }))
  .filter((p: { nombre: string }) => p.nombre).slice(0, 30);

function pedido(tipo: 'orden' | 'remision', r: Json) {
  const formas = (Array.isArray(r.lista_formas_pago) ? r.lista_formas_pago : []).map((f: Json) => txt(f.tipo_forma_pago)).filter(Boolean);
  return {
    tipo, sucursal: String(r.sucursal), id: String(r.id), numero: String(r.id_transaccion ?? r.id), fecha: txt(r.fecha_trans).slice(0, 16),
    cliente: txt(r.nombre_cliente), telefono: uno(r, 'celular_cliente', 'telefono_cliente', 'telefonos_cliente', 'celular', 'telefono'),
    ciudad: uno(r, 'nombre_ciudad_cliente', 'nombre_ciudad'), depto: uno(r, 'nombre_provincia_cliente', 'nombre_provincia'),
    direccion: uno(r, 'direccion_cliente', 'direccion'),
    total: num(r.total), pdte: tipo === 'remision' ? num(r.pdte_cobro) : 0, divisa: txt(r.divisa),
    forma: [...new Set(formas)].join(' + '), pago_tienda: txt(r.transaction_status),
    canal: txt(r.nombre_ecommerce) || (r.ecommerce != null && txt(r.ecommerce) !== '' ? 'Tienda en línea' : ''),
    vendedor: txt(r.nombre_vendedor), observacion: txt(r.observacion).slice(0, 200),
    productos: productos(r),
    tiene_guia: tipo === 'remision' && r.id_guia_transporte != null, guia: r.guia ? String(r.guia) : null,
    clave_guia: tipo === 'remision' && r.id_guia_transporte != null ? `${r.sucursal_guia_transporte}-${r.id_guia_transporte}` : null,
    transportadora: '', estado_guia: tipo === 'remision' ? texto(r.estado_efficommerce) : null, recaudo: 0,
  };
}

function conGuia(p: ReturnType<typeof pedido>, g: Json | undefined) {
  if (!g) return p;
  p.tiene_guia = true;
  p.guia = p.guia ?? (g.guia ? String(g.guia) : null);
  p.transportadora = txt(g.nombre_transportadora_efficommerce ?? g.nombre_transportadora);
  p.estado_guia = texto(g.estado_efficommerce) ?? p.estado_guia ?? texto(g.estado);
  p.recaudo = String(g.recaudo) === '1' || g.recaudo === true ? num(g.valor_recaudo) : 0;
  if (!p.ciudad) p.ciudad = txt(g.nombre_ciudad_destinatario);
  if (!p.depto) p.depto = txt(g.nombre_provincia_destinatario);
  if (!p.direccion) p.direccion = txt(g.direccion_destinatario);
  if (!p.telefono) p.telefono = txt(g.telefonos_destinatario);
  return p;
}

async function consultar(effi: Effi, desde: string, hasta: string) {
  const ord = await effi.todo('orden_v', { desde, hasta, vigente: 1, est_facturacion: 1 });
  const rem = await effi.todo('remision_v', { desde, hasta, vigente: 1 });
  const gui = await effi.todo('guia_transporte', { desde, vigente: 1 });
  const guias = new Map<string, Json>();
  for (const g of gui.filas) {
    guias.set(`g-${g.sucursal}-${g.id}`, g);
    if (g.id_ref != null) guias.set(`${g.t_trans_ref}-${g.sucursal_ref}-${g.id_ref}`, g);
  }
  const pedidos = [
    ...ord.filas.filter((o) => o.id_remision_v == null && o.id_factura_v == null).map((o) => pedido('orden', o)),
    ...rem.filas.map((r) => conGuia(pedido('remision', r), (r.id_guia_transporte != null ? guias.get(`g-${r.sucursal_guia_transporte}-${r.id_guia_transporte}`) : undefined) ?? guias.get(`4-${r.sucursal}-${r.id}`))),
  ];
  const avisos: string[] = [];
  if (ord.negado) avisos.push('La API key no tiene permiso para consultar órdenes de venta: no se ven los pedidos por remisionar.');
  if (rem.negado) avisos.push('La API key no tiene permiso para consultar remisiones de venta.');
  if (gui.negado) avisos.push('La API key no tiene permiso para consultar guías de transporte: no se ve la transportadora ni el estado.');
  if (ord.truncado || rem.truncado || gui.truncado) avisos.push(`El periodo tiene más de ${MAX_PAGINAS * 100} registros de un tipo: se muestran los más recientes. Usa un rango de fechas más corto.`);
  // Solo nombres de campos (sin valores), para ajustar la lectura si Effi cambia un nombre.
  const campos = (r: Json | undefined) => (r ? Object.keys(r).filter((k) => /tel|cel|direc|ciudad|provincia|ecommerce/.test(k)) : []);
  return { ok: true, pedidos, avisos, diagnostico: { ordenes: ord.filas.length, remisiones: rem.filas.length, guias: gui.filas.length, campos_orden: campos(ord.filas[0]), campos_remision: campos(rem.filas[0]) } };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { ok: false, mensaje: 'Solo POST' });
  try {
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    const ANON_KEY = req.headers.get('apikey') || ANON_ENV;
    const dueno = token ? await rpc('app_es_owner', {}, token, ANON_KEY).catch(() => false) : false;
    if (dueno !== true) return json(403, { ok: false, mensaje: 'Solo el dueño del panel puede ver los pedidos.' });

    const b: Json = await req.json().catch(() => ({}));
    const keys: { slug: string; api_key: string }[] = await rpc('effi_get_api_keys', {});
    const key = keys.find((k) => k.slug === String(b.cuenta ?? ''))?.api_key;
    if (!key) return json(400, { ok: false, mensaje: 'Esa cuenta de Effi no está conectada o está pausada.' });
    if (b.accion !== 'consultar') return json(400, { ok: false, mensaje: 'Acción no válida.' });
    if (!FECHA.test(String(b.desde)) || !FECHA.test(String(b.hasta))) return json(400, { ok: false, mensaje: 'Fechas no válidas.' });
    return json(200, await consultar(new Effi(key), b.desde, b.hasta));
  } catch (e) {
    console.error('pedidos', e);
    return json(500, { ok: false, mensaje: String(e instanceof Error ? e.message : e).slice(0, 300) });
  }
});
