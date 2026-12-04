// conciliacion: cruza las ventas de Effi (remisiones y facturas) con sus guías, sus medios de pago y los comprobantes
// de ingreso, y crea comprobantes de ingreso para las ventas contra entrega. Solo datos de Effi, en vivo.
//
// POST /functions/v1/conciliacion   (Authorization: Bearer <sesión del dueño>)
//   { accion: "catalogos", cuenta }                       → medios de pago, cajas y cuentas bancarias de la empresa
//   { accion: "consultar", cuenta, desde, hasta }         → ventas del periodo + comprobantes de ingreso que las abonan
//   { accion: "crear", cuenta, ventas: [{t, sucursal, id}], medio_pago, sucursal_caja?, caja?, cuenta_banco?, fecha? }
//       → un comprobante de ingreso por venta, por su saldo pendiente. Cada venta se vuelve a consultar en Effi antes
//         de crear (no se confía en lo que manda el navegador) y lleva idempotency_key: repetir no duplica.
//
// Solo el dueño del panel. La API key nunca sale de aquí.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_ENV = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const EFFI_API = 'https://effi.com.co/api';
const MIN_GAP_MS = 560; // 120 peticiones/min por API key
const MAX_PAGINAS = 30; // por recurso: hasta 3.000 registros por consulta
const MAX_CREAR = 25; // comprobantes por llamada (cada uno son dos peticiones a Effi)
const T_TRANS = { remision_v: 4, factura_v: 1 } as const;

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
  async post(recurso: string, cuerpo: Json): Promise<{ status: number; j: Json }> {
    await this.turno();
    const res = await fetch(`${EFFI_API}/${recurso}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
    const texto = await res.text();
    let j: Json;
    try { j = JSON.parse(texto); } catch { j = { mensaje: texto.slice(0, 300) }; }
    return { status: res.status, j };
  }
}

/** Un nombre de estado: texto de verdad, no un id suelto. */
const texto = (x: unknown) => (x != null && String(x).trim() !== '' && !/^\d+$/.test(String(x).trim()) ? String(x).trim() : null);

const medios = (lista: unknown) => (Array.isArray(lista) ? lista : []).filter((m) => m.vigente === undefined || String(m.vigente) !== '0')
  .map((m) => ({ id: String(m.t_medio_pago), nombre: String(m.tipo_medio_pago ?? ''), valor: num(m.valor) }));

/** Lo que la pantalla necesita de una venta (nada de direcciones, teléfonos ni artículos). */
function venta(t: number, r: Json) {
  return {
    t, sucursal: String(r.sucursal), id: String(r.id), numero: String(r.id_transaccion ?? r.id), fecha: String(r.fecha_trans ?? '').slice(0, 10),
    cliente: String(r.nombre_cliente ?? ''), total: num(r.total), pdte: num(r.pdte_cobro), divisa: String(r.divisa ?? ''),
    sucursal_nombre: String(r.nombre_sucursal ?? ''), ciudad: String(r.nombre_ciudad ?? ''), vendedor: String(r.nombre_vendedor ?? ''),
    facturada: t === 4 && r.id_factura_v != null,
    guia: r.guia ? String(r.guia) : null, tiene_guia: r.id_guia_transporte != null, estado_guia: texto(r.estado_efficommerce),
    clave_guia: r.id_guia_transporte != null ? `${r.sucursal_guia_transporte}-${r.id_guia_transporte}` : null,
    // Liquidación de la guía en la wallet de Effi: se llena con la guía (ver `conGuia`). null = no se sabe o no aplica.
    liquidada: null as boolean | null, liquidacion: '', recaudo: 0,
    transportadora: '',
    forma: (Array.isArray(r.lista_formas_pago) ? r.lista_formas_pago : []).map((f: Json) => String(f.tipo_forma_pago ?? ''))[0] ?? '',
    medios: medios(r.lista_medios_pago),
  };
}

const marca = (x: unknown) => String(x) === '1' || x === true;

/** Completa la venta con su guía: estado (el de Effi o, si no hay, el de la transportadora) y si ya se liquidó en la wallet. */
function conGuia(v: ReturnType<typeof venta>, g: Json | undefined) {
  if (!g) return v;
  v.tiene_guia = true;
  v.guia = v.guia ?? (g.guia ? String(g.guia) : null);
  v.estado_guia = v.estado_guia ?? texto(g.estado_efficommerce) ?? texto(g.estado);
  v.transportadora = String(g.nombre_transportadora_efficommerce ?? g.nombre_transportadora ?? '').trim();
  v.recaudo = marca(g.recaudo) ? num(g.valor_recaudo) : 0;
  // Solo las guías de transportadoras Effi pasan por la wallet.
  if (g.transportadora_efficommerce != null || g.liquidacion_efficommerce != null) {
    v.liquidada = marca(g.liquidacion_efficommerce);
    v.liquidacion = marca(g.recaudo_efficommerce) ? 'con recaudo' : marca(g.devolucion_efficommerce) ? 'devolución' : marca(g.indemnizacion_efficommerce) ? 'indemnización' : marca(g.sin_recaudo_efficommerce) ? 'sin recaudo' : '';
  }
  return v;
}

async function consultar(effi: Effi, desde: string, hasta: string) {
  const rango = { desde, hasta, vigente: 1 };
  const rem = await effi.todo('remision_v', rango);
  const fac = await effi.todo('factura_v', rango);
  // Comprobantes de ingreso desde el inicio del periodo hasta hoy: un recaudo puede llegar semanas después de la venta.
  const ing = await effi.todo('ingreso', { desde, vigente: 1 });
  // Guías desde el inicio del periodo: cada una dice de qué venta es (t_trans_ref + sucursal_ref + id_ref).
  const gui = await effi.todo('guia_transporte', { desde, vigente: 1 });
  const guias = new Map<string, Json>();
  // Cada guía se busca de dos formas: por la venta a la que apunta y por su propia clave (la que trae la venta).
  for (const g of gui.filas) {
    guias.set(`g-${g.sucursal}-${g.id}`, g);
    if (g.id_ref != null) guias.set(`${g.t_trans_ref}-${g.sucursal_ref}-${g.id_ref}`, g);
  }
  const ventas = [
    ...rem.filas.map((r) => venta(T_TRANS.remision_v, r)),
    ...fac.filas.map((r) => venta(T_TRANS.factura_v, r)),
  ].map((v) => conGuia(v, (v.clave_guia ? guias.get(`g-${v.clave_guia}`) : undefined) ?? guias.get(`${v.t}-${v.sucursal}-${v.id}`)));
  const sinCruce = ventas.filter((v) => v.tiene_guia && v.liquidada === null).length;
  const ingresos = ing.filas.map((i) => ({
    sucursal: String(i.sucursal), id: String(i.id), numero: String(i.id_transaccion ?? i.id), fecha: String(i.fecha_ingreso ?? i.fecha_trans ?? '').slice(0, 10),
    total: num(i.total), medios: medios(i.lista_medios_pago),
    abonos: (Array.isArray(i.lista_detalles) ? i.lista_detalles : []).filter((d: Json) => d.id_trans_ref != null)
      .map((d: Json) => ({ t: num(d.t_trans_ref), sucursal: String(d.sucursal_ref), id: String(d.id_trans_ref), valor: num(d.subtotal ?? d.total) })),
  })).filter((i) => i.abonos.length);
  const avisos: string[] = [];
  if (rem.negado) avisos.push('La API key no tiene permiso para consultar remisiones de venta.');
  if (fac.negado) avisos.push('La API key no tiene permiso para consultar facturas de venta: solo se muestran remisiones.');
  if (ing.negado) avisos.push('La API key no tiene permiso para consultar comprobantes de ingreso: no se sabe cuáles ventas ya tienen comprobante.');
  if (gui.negado) avisos.push('La API key no tiene permiso para consultar guías de transporte: no se sabe cuáles están liquidadas en la wallet.');
  if (rem.truncado || fac.truncado || ing.truncado || gui.truncado) avisos.push(`El periodo tiene más de ${MAX_PAGINAS * 100} registros de un tipo: se muestran los más recientes. Usa un rango de fechas más corto.`);
  return { ok: true, ventas, ingresos, avisos, diagnostico: { guias: gui.filas.length, ventas_con_guia: ventas.filter((v) => v.tiene_guia).length, sin_dato_de_wallet: sinCruce } };
}

async function catalogos(effi: Effi) {
  const [m, c, b] = [await effi.todo('medio_pago', {}), await effi.todo('caja', {}), await effi.todo('cuenta', {})];
  return {
    ok: true,
    medios: m.filas.filter((x) => String(x.anticipo) !== '1').map((x) => ({ id: String(x.id), nombre: String(x.tipo), efectivo: String(x.efectivo) === '1', banco: String(x.banco) === '1' })),
    cajas: c.filas.map((x) => ({ sucursal: String(x.sucursal), id: String(x.id), nombre: `${x.nombre} · ${x.nombre_sucursal ?? ''}`.replace(/ · $/, '') })),
    // El número de la cuenta no sale completo del servidor: solo los últimos 4 dígitos.
    cuentas: b.filas.map((x) => ({ id: String(x.id), nombre: `${x.nombre_banco ?? ''} ${x.tipo ?? ''} ····${String(x.numero ?? '').slice(-4)}`.trim() })),
    avisos: [m.negado && 'medios de pago', c.negado && 'cajas', b.negado && 'cuentas bancarias'].filter(Boolean).map((x) => `La API key no tiene permiso para consultar ${x}.`),
  };
}

const RECURSO: Record<number, string> = { 4: 'remision_v', 1: 'factura_v' };
const NOMBRE: Record<number, string> = { 4: 'remisión', 1: 'factura' };

async function crear(effi: Effi, cuenta: string, usuario: string | null, b: Json) {
  const lista: Json[] = Array.isArray(b.ventas) ? b.ventas.slice(0, MAX_CREAR) : [];
  const medio = Number(b.medio_pago);
  if (!lista.length || !Number.isInteger(medio)) return { ok: false, mensaje: 'Faltan las ventas o el medio de pago.' };
  const conCaja = b.caja != null && b.sucursal_caja != null, conCuenta = b.cuenta_banco != null;
  if (!conCaja && !conCuenta) return { ok: false, mensaje: 'Elige la caja o la cuenta bancaria donde entra el dinero.' };
  const fecha = typeof b.fecha === 'string' && FECHA.test(b.fecha) ? b.fecha : undefined;

  const resultados: Json[] = [];
  for (const v of lista) {
    const t = Number(v.t), sucursal = Number(v.sucursal), id = Number(v.id);
    const res: Json = { t, sucursal: String(sucursal), id: String(id), ok: false, mensaje: '' };
    resultados.push(res);
    if (!RECURSO[t] || !Number.isInteger(sucursal) || !Number.isInteger(id)) { res.mensaje = 'Venta no válida'; continue; }
    try {
      // La venta se vuelve a leer en Effi: el saldo, el cliente y la vigencia son los de ahora.
      const { status, j } = await effi.get(RECURSO[t], { sucursal, id });
      const r: Json | undefined = (j?.data ?? []).find((x: Json) => String(x.sucursal) === String(sucursal) && String(x.id) === String(id));
      if (j?.ok !== true || !r) { res.mensaje = `No encontré la ${NOMBRE[t]} en Effi (HTTP ${status})`; continue; }
      const pdte = num(r.pdte_cobro);
      if (String(r.vigente) === '0') { res.mensaje = 'Está anulada en Effi'; continue; }
      if (pdte <= 0) { res.mensaje = 'Ya no tiene saldo pendiente'; continue; }
      const cuerpo: Json = {
        idempotency_key: `ec-${t}-${sucursal}-${id}-${Math.round(pdte * 100)}`.slice(0, 36),
        sucursal, centro_costos: Number(r.centro_costos), tercero: Number(r.cliente),
        observacion: `Recaudo ${NOMBRE[t]} ${r.id_transaccion ?? id}${r.guia ? ` · guía ${r.guia}` : ''} · Effi Connect`.slice(0, 255),
        abonos_cxc: [{ t_trans_ref: t, sucursal_ref: sucursal, id_trans_ref: id, subtotal: pdte }],
        medio_pago: [medio], valor_medio_pago: [pdte],
      };
      if (fecha) cuerpo.fecha_ingreso = fecha;
      if (conCaja) { cuerpo.sucursal_caja_medio_pago = [Number(b.sucursal_caja)]; cuerpo.id_caja_medio_pago = [Number(b.caja)]; }
      if (conCuenta) cuerpo.cuenta_medio_pago = [Number(b.cuenta_banco)];
      const p = await effi.post('ingreso', cuerpo);
      res.ok = p.status >= 200 && p.status < 300 && p.j?.ok === true;
      res.valor = pdte;
      res.comprobante = p.j?.data?.id_transaccion ?? p.j?.data?.id ?? null;
      res.mensaje = res.ok ? 'Comprobante creado' : p.status === 409 ? 'Ya se había creado un comprobante para este saldo' : String(p.j?.mensaje ?? `HTTP ${p.status}`).slice(0, 300);
      await rpc('conc_registrar', { p_cuenta: cuenta, p_usuario: usuario, p_t: t, p_sucursal: sucursal, p_id: id, p_valor: pdte, p_ok: res.ok, p_mensaje: res.mensaje, p_respuesta: { status: p.status, cuerpo: p.j } }).catch(() => {});
    } catch (e) {
      // Sin respuesta no se sabe si Effi lo creó: la idempotency_key evita duplicarlo al reintentar.
      res.mensaje = `Effi no respondió (${String(e).slice(0, 120)}). Puedes reintentar: no se duplica.`;
    }
  }
  return { ok: true, resultados, omitidas: Math.max(0, (Array.isArray(b.ventas) ? b.ventas.length : 0) - lista.length) };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { ok: false, mensaje: 'Solo POST' });
  try {
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    // Llave pública del proyecto: la que manda el navegador (sirve con llaves nuevas y antiguas) o la del entorno.
    const ANON_KEY = req.headers.get('apikey') || ANON_ENV;
    // Con la sesión de quien llama: solo el dueño pasa (la función corre con su usuario, no con el del servidor).
    const dueno = token ? await rpc('app_es_owner', {}, token, ANON_KEY).catch(() => false) : false;
    if (dueno !== true) return json(403, { ok: false, mensaje: 'Solo el dueño del panel puede usar la conciliación.' });

    const b: Json = await req.json().catch(() => ({}));
    const cuenta = String(b.cuenta ?? '');
    const keys: { slug: string; api_key: string }[] = await rpc('effi_get_api_keys', {});
    const key = keys.find((k) => k.slug === cuenta)?.api_key;
    if (!key) return json(400, { ok: false, mensaje: 'Esa cuenta de Effi no está conectada o está pausada.' });
    const effi = new Effi(key);

    if (b.accion === 'catalogos') return json(200, await catalogos(effi));
    if (b.accion === 'consultar') {
      if (!FECHA.test(String(b.desde)) || !FECHA.test(String(b.hasta))) return json(400, { ok: false, mensaje: 'Fechas no válidas.' });
      return json(200, await consultar(effi, b.desde, b.hasta));
    }
    if (b.accion === 'crear') {
      const usuario = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` } })
        .then((r) => r.json()).then((u) => u?.email ?? null).catch(() => null);
      return json(200, await crear(effi, cuenta, usuario, b));
    }
    return json(400, { ok: false, mensaje: 'Acción no válida.' });
  } catch (e) {
    console.error('conciliacion', e);
    return json(500, { ok: false, mensaje: String(e instanceof Error ? e.message : e).slice(0, 300) });
  }
});
