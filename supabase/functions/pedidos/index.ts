// pedidos: los pedidos de Effi en una sola lista, en vivo y solo de consulta.
//   · Órdenes de venta pendientes (sin remisión ni factura)  → "por remisionar"
//   · Remisiones de venta sin guía                           → "por guía"
//   · Remisiones con guía, con el estado y la transportadora de la guía
//
// POST /functions/v1/pedidos   (Authorization: Bearer <sesión del dueño>)
//   { accion: "consultar", cuenta, desde, hasta }
//       → pedidos + cotizador: las transportadoras que la cuenta ya usa y lo que han cobrado por ciudad (sale de las
//         guías de la propia cuenta en Effi; aquí no hay tablas de tarifas).
//   { accion: "crear", cuenta, pedido: {tipo, sucursal, id}, envio: {transportadora, t_servicio, t_forma_pago, remitente, alto?, ancho?, largo?}, peso?, intento? }
//       → si es una orden, primero la remisión (con los datos de la misma orden) y después la guía. El pedido se vuelve
//         a leer en Effi antes de crear y todo lleva idempotency_key: repetir no duplica.
//
// Solo el dueño del panel (la lista trae teléfono y dirección de los clientes, y crear escribe documentos en Effi).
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
  /** Crear en Effi: devuelve la respuesta tal cual (ok o el mensaje de error de Effi), sin lanzar excepción. */
  async post(recurso: string, cuerpo: Json): Promise<{ status: number; ok: boolean; j: Json }> {
    await this.turno();
    const res = await fetch(`${EFFI_API}/${recurso}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
    const t = await res.text();
    let j: Json;
    try { j = JSON.parse(t); } catch { j = { mensaje: t.slice(0, 300) }; }
    return { status: res.status, ok: res.ok && j?.ok === true, j };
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
    ciudad_id: txt(r.ciudad_cliente), dir_completa: !!(txt(r.pais_cliente) && txt(r.provincia_cliente) && txt(r.ciudad_cliente) && txt(r.direccion_cliente)),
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

const masComun = <T,>(xs: T[]): T | undefined => {
  const n = new Map<string, { v: T; n: number }>();
  for (const x of xs) { const k = JSON.stringify(x); const e = n.get(k) ?? { v: x, n: 0 }; e.n++; n.set(k, e); }
  return [...n.values()].sort((a, b) => b.n - a.n)[0]?.v;
};
const mediana = (xs: number[]) => { const o = [...xs].sort((a, b) => a - b); const m = o.length >> 1; return o.length ? (o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2) : null; };
const entero = (x: unknown) => (x == null || txt(x) === '' || !Number.isFinite(Number(x)) ? null : Number(x));

/** Lo que la cuenta ya hace: con qué transportadoras despacha, con qué servicio, forma de pago y remitente, y cuánto
 *  le han cobrado de flete a cada ciudad. Todo sale de sus propias guías. */
function cotizador(guias: Json[]) {
  const con = guias.filter((g) => String(g.vigente) !== '0' && entero(g.transportadora) != null);
  const remitenteGeneral = masComun(con.map((g) => entero(g.remitente)).filter((x) => x != null));
  const transportadoras = [...new Set(con.map((g) => Number(g.transportadora)))].map((id) => {
    const xs = con.filter((g) => Number(g.transportadora) === id);
    const fletes = xs.map((g) => num(g.valor_flete)).filter((v) => v > 0);
    const medidas = masComun(xs.filter((g) => num(g.alto) > 0).map((g) => ({ alto: num(g.alto), ancho: num(g.ancho), largo: num(g.largo) })));
    return {
      id, nombre: txt(masComun(xs.map((g) => txt(g.nombre_transportadora_efficommerce ?? g.nombre_transportadora)))),
      t_servicio: masComun(xs.map((g) => entero(g.id_t_servicio))) ?? null, t_forma_pago: masComun(xs.map((g) => entero(g.t_forma_pago)).filter((x) => x != null)) ?? null,
      remitente: masComun(xs.map((g) => entero(g.remitente)).filter((x) => x != null)) ?? remitenteGeneral ?? null,
      ...(medidas ?? {}), guias: xs.length, flete: mediana(fletes),
      entregadas: xs.filter((g) => /entregad/i.test(txt(g.estado_efficommerce ?? g.estado))).length,
      devueltas: xs.filter((g) => /devol/i.test(txt(g.estado_efficommerce ?? g.estado))).length,
    };
  }).filter((t) => t.t_forma_pago != null && t.remitente != null).sort((a, b) => b.guias - a.guias);
  const rutas: Record<string, { n: number; flete: number | null; entregadas: number; devueltas: number }> = {};
  const porRuta = new Map<string, Json[]>();
  for (const g of con) { const k = `${Number(g.transportadora)}|${txt(g.ciudad_destinatario)}`; porRuta.set(k, [...(porRuta.get(k) ?? []), g]); }
  for (const [k, xs] of porRuta) rutas[k] = {
    n: xs.length, flete: mediana(xs.map((g) => num(g.valor_flete)).filter((v) => v > 0)),
    entregadas: xs.filter((g) => /entregad/i.test(txt(g.estado_efficommerce ?? g.estado))).length,
    devueltas: xs.filter((g) => /devol/i.test(txt(g.estado_efficommerce ?? g.estado))).length,
  };
  return { transportadoras, rutas };
}

/* ---------- crear remisión (desde una orden) y guía ---------- */
const mensajeEffi = (r: { status: number; j: Json }) => { const m = r.j?.mensaje ?? r.j?.error ?? `HTTP ${r.status}`; return (typeof m === 'string' ? m : JSON.stringify(m)).slice(0, 400); };
const primero = (j: Json) => { const d = j?.data; return (Array.isArray(d) ? d[0] : d?.guias?.[0] ?? d) as Json | undefined; };
async function leer(effi: Effi, recurso: string, sucursal: number, id: number) {
  const { j } = await effi.get(recurso, { sucursal, id });
  return ((j?.data ?? []) as Json[]).find((x) => String(x.sucursal) === String(sucursal) && String(x.id) === String(id));
}
const impuestosDe = (x: unknown): number[] => (Array.isArray(x) ? x.map((i) => Number(typeof i === 'object' && i ? (i.impuesto ?? i.id) : i)) : typeof x === 'string' ? x.split(',').map(Number) : [])
  .filter((n) => Number.isInteger(n) && n > 0);

/** Remisión con los mismos datos de la orden: artículos, precios, dirección y formas de pago. */
function remisionDeOrden(o: Json) {
  const det: Json[] = Array.isArray(o.lista_detalles) ? o.lista_detalles : [];
  const formas = new Map<number, number>();
  for (const f of (Array.isArray(o.lista_formas_pago) ? o.lista_formas_pago : []) as Json[]) if (entero(f.t_forma_pago) != null) formas.set(Number(f.t_forma_pago), num(f.valor));
  const impuestos: Record<string, number[]> = {};
  det.forEach((d, i) => { const xs = impuestosDe(d.lista_impuestos ?? d.impuestos); if (xs.length) impuestos[String(i + 1)] = xs; });
  const hoy = new Date().toISOString().slice(0, 10);
  const fecha = txt(o.fecha_entrega).slice(0, 10);
  const cuerpo: Json = {
    idempotency_key: `ec-rv-${o.sucursal}-${o.id}`.slice(0, 36), action: 3, json_ref: JSON.stringify([{ sucursal: Number(o.sucursal), id: Number(o.id) }]),
    sucursal: Number(o.sucursal), bodega: Number(o.bodega), centro_costos: Number(o.centro_costos),
    fecha_entrega: FECHA.test(fecha) && fecha >= hoy ? fecha : hoy, divisa: txt(o.divisa), trm: num(o.trm) || 1, cliente: Number(o.cliente),
    observacion: (txt(o.observacion) || `Orden ${o.id_transaccion ?? o.id} · Effi Connect`).slice(0, 255),
    articulo: det.map((d) => Number(d.articulo)), descripcion: det.map((d) => txt(d.descripcion)), cantidad: det.map((d) => num(d.cantidad)),
    precio: det.map((d) => num(d.p_venta_divisa ?? d.p_venta)), descuento: det.map((d) => num(d.descuento_divisa ?? d.descuento)), gift: det.map((d) => (String(d.gift) === '1' ? 1 : 0)),
    t_forma_pago: [...formas.keys()], valor_forma_pago: [...formas.values()],
  };
  if (Object.keys(impuestos).length) cuerpo.impuestos = impuestos;
  if (entero(o.vendedor) != null) cuerpo.vendedor = Number(o.vendedor);
  if (txt(o.pais_cliente) && txt(o.provincia_cliente) && txt(o.ciudad_cliente) && txt(o.direccion_cliente)) Object.assign(cuerpo, {
    id_pais_cliente: Number(o.pais_cliente), id_provincia_cliente: Number(o.provincia_cliente), id_ciudad_cliente: Number(o.ciudad_cliente), direccion_cliente: txt(o.direccion_cliente),
  });
  return { cuerpo, sinDetalle: !det.length, sinForma: !formas.size };
}

async function crear(effi: Effi, cuenta: string, usuario: string | null, b: Json) {
  const tipo = b.pedido?.tipo === 'orden' ? 'orden' : 'remision';
  let sucursal = Number(b.pedido?.sucursal), id = Number(b.pedido?.id);
  const e = b.envio ?? {};
  const envio = { transportadora: entero(e.transportadora), t_servicio: entero(e.t_servicio), t_forma_pago: entero(e.t_forma_pago), remitente: entero(e.remitente), alto: num(e.alto), ancho: num(e.ancho), largo: num(e.largo) };
  const peso = Math.min(Math.max(num(b.peso) || 1, 0.1), 500);
  const intento = Math.min(Math.max(Math.trunc(num(b.intento)), 0), 9);
  const res: Json = { ok: false, mensaje: '', remision: null, guia: null, flete: null };
  const origen = { sucursal, id };
  const fin = async (ok: boolean, mensaje: string, detalle: Json = {}) => {
    res.ok = ok; res.mensaje = mensaje.slice(0, 400);
    await rpc('ped_registrar', { p_cuenta: cuenta, p_usuario: usuario, p_tipo: tipo, p_sucursal: origen.sucursal, p_id: origen.id, p_transportadora: txt(e.nombre).slice(0, 80) || String(envio.transportadora), p_ok: ok, p_mensaje: res.mensaje, p_detalle: detalle })
      .catch((x) => console.error('ped_registrar', x));
    return res;
  };
  if (!Number.isInteger(sucursal) || !Number.isInteger(id)) return { ...res, mensaje: 'Pedido no válido.' };
  if (envio.transportadora == null || envio.t_forma_pago == null || envio.remitente == null) return { ...res, mensaje: 'Falta la transportadora, su forma de pago o el remitente.' };

  if (tipo === 'orden') {
    const o = await leer(effi, 'orden_v', sucursal, id);
    if (!o) return fin(false, 'No encontré la orden en Effi.');
    if (String(o.vigente) === '0' && o.id_remision_v == null) return fin(false, 'La orden está anulada en Effi.');
    if (o.id_factura_v != null) return fin(false, 'La orden ya tiene factura: la guía se crea desde Effi.');
    if (o.id_remision_v == null) {
      const r = remisionDeOrden(o);
      if (r.sinDetalle) return fin(false, 'La orden no trae productos: remisiónala en Effi.');
      if (r.sinForma) return fin(false, 'La orden no trae forma de pago: remisiónala en Effi.');
      const p = await effi.post('remision_v', r.cuerpo);
      if (!p.ok && p.status !== 409) return fin(false, `Effi no dejó crear la remisión: ${mensajeEffi(p)}`, { enviado: r.cuerpo, respuesta: p.j });
      const creada = primero(p.j);
      const o2 = creada?.id != null ? null : await leer(effi, 'orden_v', sucursal, id);
      const idRem = entero(creada?.id) ?? entero(o2?.id_remision_v);
      if (idRem == null) return fin(false, 'La remisión se creó pero no pude leer su número. Búscala en Effi y crea la guía desde «Por guía».', { respuesta: p.j });
      sucursal = entero(creada?.sucursal) ?? entero(o2?.sucursal_remision_v) ?? sucursal; id = idRem;
    } else { sucursal = entero(o.sucursal_remision_v) ?? sucursal; id = Number(o.id_remision_v); }
  }

  const r = await leer(effi, 'remision_v', sucursal, id);
  if (!r) return fin(false, 'No encontré la remisión en Effi.', { remision: { sucursal, id } });
  res.remision = String(r.id_transaccion ?? r.id);
  if (String(r.vigente) === '0') return fin(false, `La remisión ${res.remision} está anulada en Effi.`);
  if (r.id_guia_transporte != null) return fin(false, `La remisión ${res.remision} ya tiene guía${r.guia ? ` (${r.guia})` : ''}.`);
  if (!(txt(r.pais_cliente) && txt(r.provincia_cliente) && txt(r.ciudad_cliente) && txt(r.direccion_cliente))) return fin(false, `La remisión ${res.remision} no tiene dirección completa del cliente: complétala en Effi.`);
  const guia: Json = {
    idempotency_key: `ec-gt-${sucursal}-${id}${intento ? `-${intento}` : ''}`.slice(0, 36),
    sucursal, transportadora: envio.transportadora, t_servicio: envio.t_servicio, t_forma_pago: envio.t_forma_pago,
    cant_paquetes: 1, peso_total: peso, volumen_total: 1, contenido_check: true, valor_declarado_check: true,
    t_trans_ref: [4], sucursal_ref: [sucursal], id_ref: [id],
    centro_costos: [Number(r.centro_costos)], remitente: [envio.remitente], destinatario: [r.cliente],
    id_pais_destinatario: [Number(r.pais_cliente)], id_provincia_destinatario: [Number(r.provincia_cliente)],
    id_ciudad_destinatario: [Number(r.ciudad_cliente)], direccion_destinatario: [txt(r.direccion_cliente)],
    observacion: 'Creada desde Effi Connect',
  };
  if (envio.alto > 0 && envio.ancho > 0 && envio.largo > 0) Object.assign(guia, { alto: envio.alto, ancho: envio.ancho, largo: envio.largo });
  const g = await effi.post('guia_transporte', guia);
  const pg = primero(g.j);
  if (g.status === 409) return fin(false, `Effi dice que la guía de la remisión ${res.remision} ya se había pedido: ${mensajeEffi(g)}`, { respuesta: g.j });
  if (!g.ok) return fin(false, `Effi no dejó crear la guía: ${mensajeEffi(g)}`, { enviado: guia, respuesta: g.j });
  if (pg && String(pg.vigente) === '0') {
    const motivo = typeof pg.response === 'string' ? pg.response : JSON.stringify(pg.response ?? '');
    return fin(false, `La transportadora rechazó la guía y quedó anulada: ${motivo.slice(0, 250)}`, { enviado: guia, respuesta: g.j });
  }
  res.guia = pg?.guia ? String(pg.guia) : null; res.flete = pg?.valor_flete != null ? num(pg.valor_flete) : null;
  return fin(true, `Guía creada${res.guia ? ` ${res.guia}` : ''}`, { remision: res.remision, guia: res.guia, flete: res.flete });
}

async function consultar(effi: Effi, desde: string, hasta: string) {
  const ord = await effi.todo('orden_v', { desde, hasta, vigente: 1, est_facturacion: 1 });
  const rem = await effi.todo('remision_v', { desde, hasta, vigente: 1 });
  // Guías desde 60 días atrás (o desde el inicio del periodo): de ahí sale también el cotizador.
  const atras = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const gui = await effi.todo('guia_transporte', { desde: desde < atras ? desde : atras, vigente: 1 });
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
  return { ok: true, pedidos, cotizador: cotizador(gui.filas), avisos, diagnostico: { ordenes: ord.filas.length, remisiones: rem.filas.length, guias: gui.filas.length, campos_orden: campos(ord.filas[0]), campos_remision: campos(rem.filas[0]) } };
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
    if (b.accion === 'crear') {
      const usuario = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` } })
        .then((r) => r.json()).then((u) => u?.email ?? null).catch(() => null);
      return json(200, await crear(new Effi(key), String(b.cuenta), usuario, b));
    }
    if (b.accion !== 'consultar') return json(400, { ok: false, mensaje: 'Acción no válida.' });
    if (!FECHA.test(String(b.desde)) || !FECHA.test(String(b.hasta))) return json(400, { ok: false, mensaje: 'Fechas no válidas.' });
    return json(200, await consultar(new Effi(key), b.desde, b.hasta));
  } catch (e) {
    console.error('pedidos', e);
    return json(500, { ok: false, mensaje: String(e instanceof Error ? e.message : e).slice(0, 300) });
  }
});
