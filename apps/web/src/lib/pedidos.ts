// Pedidos (funciones puras, con pruebas en apps/web/test/pedidos.test.ts). Fuente de verdad: docs/reglas-negocio.md,
// sección 10. Los datos llegan de la función `pedidos` (Effi en vivo). La cotización sale del historial de guías de la misma cuenta.

export type Producto = { nombre: string; cantidad: number };
export type Pedido = {
  tipo: "orden" | "remision"; sucursal: string; id: string; numero: string; fecha: string;
  cliente: string; telefono: string; ciudad: string; depto: string; direccion: string;
  total: number; pdte: number; divisa: string; forma: string; pago_tienda: string; canal: string; vendedor: string; observacion: string;
  ciudad_id?: string; dir_completa?: boolean;
  productos: Producto[]; tiene_guia: boolean; guia: string | null; transportadora: string; estado_guia: string | null; recaudo: number;
};

export type Etapa = "remisionar" | "guia" | "generada" | "transito" | "novedad" | "finalizada";
export const ETAPAS: { id: Etapa; nombre: string; detalle: string }[] = [
  { id: "remisionar", nombre: "Por remisionar", detalle: "Órdenes de venta sin remisión" },
  { id: "guia", nombre: "Por guía", detalle: "Remisiones sin guía" },
  { id: "generada", nombre: "Guía generada", detalle: "Con guía, aún sin salir" },
  { id: "transito", nombre: "En tránsito", detalle: "En camino, en reparto o en oficina" },
  { id: "novedad", nombre: "Novedad", detalle: "La transportadora reportó un problema" },
  { id: "finalizada", nombre: "Finalizadas", detalle: "Entregadas, devueltas o indemnizadas" },
];
export const POR_ENVIAR: Etapa[] = ["remisionar", "guia"];

const plano = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Lleva el nombre del estado de la guía (el de Effi o el de la transportadora) a una etapa. Sin estado = guía generada. */
export function etapaDeEstado(estado: string | null): Etapa {
  const e = plano(estado ?? "");
  if (/anulad|indemniz|devol|devuel|retorn/.test(e)) return "finalizada";
  if (/novedad|no entregad|rechaz|incidencia/.test(e)) return "novedad";
  if (/entregad|entrega exitosa/.test(e)) return "finalizada";
  if (/oficina|reparto|distribuc|transito|camino|despachad|enviad|recogid|ruta/.test(e)) return "transito";
  return "generada";
}
export const etapa = (p: Pedido): Etapa => (p.tipo === "orden" ? "remisionar" : !p.tiene_guia ? "guia" : etapaDeEstado(p.estado_guia));

// Cómo paga: lo que diga la tienda en línea manda; después, el saldo de la remisión.
export type Pago = "Paga al recibir" | "Ya pagó" | "Pago pendiente en la tienda" | "Por definir";
export function pago(p: Pedido): Pago {
  const t = p.pago_tienda.toLowerCase();
  if (t === "success") return "Ya pagó";
  if (t === "pending") return p.tipo === "orden" ? "Pago pendiente en la tienda" : p.pdte > 0.005 ? "Paga al recibir" : "Ya pagó";
  if (p.tipo === "remision") return p.pdte > 0.005 ? "Paga al recibir" : "Ya pagó";
  return /contra|credito|crédito/i.test(p.forma) ? "Paga al recibir" : /contado/i.test(p.forma) ? "Ya pagó" : "Por definir";
}

export type Fila = Pedido & { clave: string; etapa: Etapa; pago: Pago; documento: string; contenido: string };
export const SIN_TRANSPORTADORA = "Sin transportadora";
export function preparar(pedidos: Pedido[]): Fila[] {
  return pedidos.map((p) => ({
    ...p, telefono: [...new Set(p.telefono.split(/[|,;/]/).map((t) => t.trim()).filter(Boolean))].join(" · "), clave: `${p.tipo}-${p.sucursal}-${p.id}`, etapa: etapa(p), pago: pago(p),
    documento: `${p.tipo === "orden" ? "Orden" : "Remisión"} ${p.numero}`,
    contenido: p.productos.map((x) => `${x.cantidad} × ${x.nombre}`).join(", "),
  })).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.numero.localeCompare(a.numero, "es", { numeric: true }));
}

export type Filtros = {
  etapa: "" | "enviar" | Etapa; // "" = todos · "enviar" = por remisionar + por guía
  q: string; documento: string; producto: string; cliente: string; ciudad: string; estado: string; pago: "" | Pago; transportadora: string; canal: string;
  desde: string; hasta: string; min: string; max: string;
};
export const SIN_FILTROS: Filtros = { etapa: "enviar", q: "", documento: "", producto: "", cliente: "", ciudad: "", estado: "", pago: "", transportadora: "", canal: "", desde: "", hasta: "", min: "", max: "" };
export const SIN_ESTADO = "Sin estado";

export function filtrar(filas: Fila[], x: Filtros): Fila[] {
  const t = (s: string) => plano(s.trim());
  const q = t(x.q), doc = t(x.documento), prod = t(x.producto), cli = t(x.cliente), ciu = t(x.ciudad);
  const min = x.min === "" ? null : Number(x.min), max = x.max === "" ? null : Number(x.max);
  return filas.filter((f) => {
    if (x.etapa === "enviar" ? !POR_ENVIAR.includes(f.etapa) : x.etapa && f.etapa !== x.etapa) return false;
    if (q && !plano(`${f.documento} ${f.cliente} ${f.telefono} ${f.guia ?? ""} ${f.ciudad} ${f.depto} ${f.contenido} ${f.transportadora}`).includes(q)) return false;
    if (doc && !plano(f.documento).includes(doc)) return false;
    if (prod && !plano(f.contenido).includes(prod)) return false;
    if (cli && !plano(`${f.cliente} ${f.telefono}`).includes(cli)) return false;
    if (ciu && !plano(`${f.ciudad} ${f.depto} ${f.direccion}`).includes(ciu)) return false;
    if (x.estado && (f.estado_guia ?? SIN_ESTADO) !== x.estado) return false;
    if (x.pago && f.pago !== x.pago) return false;
    if (x.transportadora && (f.transportadora || SIN_TRANSPORTADORA) !== x.transportadora) return false;
    if (x.canal && f.canal !== x.canal) return false;
    if (x.desde && f.fecha.slice(0, 10) < x.desde) return false;
    if (x.hasta && f.fecha.slice(0, 10) > x.hasta) return false;
    if (min !== null && !Number.isNaN(min) && f.total < min) return false;
    if (max !== null && !Number.isNaN(max) && f.total > max) return false;
    return true;
  });
}
export const filtrosActivos = (x: Filtros) => (Object.keys(SIN_FILTROS) as (keyof Filtros)[]).filter((k) => k !== "etapa" && x[k] !== "").length;
export const opciones = (filas: Fila[], de: (f: Fila) => string | null | undefined) => [...new Set(filas.map((f) => de(f) ?? "").filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));
export const contar = (filas: Fila[]) => {
  const n = Object.fromEntries(ETAPAS.map((e) => [e.id, 0])) as Record<Etapa, number>;
  for (const f of filas) n[f.etapa]++;
  return n;
};
export const nombreEtapa = (e: Etapa) => ETAPAS.find((x) => x.id === e)!.nombre;

export function filasExcel(lista: Fila[]): (string | number)[][] {
  return [
    ["Fecha", "Documento", "Etapa", "Producto", "Unidades", "Cliente", "Teléfono", "Departamento", "Ciudad", "Dirección", "Pago", "Forma de pago", "Total", "Saldo por cobrar", "Guía", "Transportadora", "Estado de la guía", "Canal", "Vendedor", "Observación", "Divisa"],
    ...lista.map((f) => [
      f.fecha, f.documento, nombreEtapa(f.etapa), f.contenido, f.productos.reduce((a, p) => a + p.cantidad, 0), f.cliente, f.telefono, f.depto, f.ciudad, f.direccion, f.pago, f.forma,
      Math.round(f.total * 100) / 100, Math.round(f.pdte * 100) / 100, f.guia ?? "", f.transportadora, f.estado_guia ?? "", f.canal, f.vendedor, f.observacion, f.divisa,
    ]),
  ];
}

export function dinero(n: number, divisa: string): string {
  try { return new Intl.NumberFormat("es-CO", { style: "currency", currency: divisa || "COP", maximumFractionDigits: 0 }).format(n); }
  catch { return `${Math.round(n).toLocaleString("es-CO")} ${divisa}`; }
}

/* ---------- cotizador: lo que la cuenta ya ha pagado con cada transportadora ---------- */
export type Transp = {
  id: number; nombre: string; t_servicio: number | null; t_forma_pago: number; remitente: number; alto?: number; ancho?: number; largo?: number;
  guias: number; flete: number | null; entregadas: number; devueltas: number;
};
type Ruta = { n: number; flete: number | null; entregadas: number; devueltas: number };
export type Cotizador = { transportadoras: Transp[]; rutas: Record<string, Ruta> };
// base: de dónde sale el valor. "ciudad" = guías de la cuenta a esa misma ciudad · "general" = todas las guías de la
// cuenta con esa transportadora (no hay historial a esa ciudad) · "sin" = la transportadora no trae flete en sus guías.
export type Opcion = { t: Transp; flete: number | null; base: "ciudad" | "general" | "sin"; n: number; efectividad: number | null };
const efect = (e: number, d: number) => (e + d ? e / (e + d) : null);

/** Opciones de envío para una ciudad, de la más barata a la más cara; las que no tienen valor van al final. */
export function cotizar(c: Cotizador | null | undefined, ciudadId: string | undefined): Opcion[] {
  if (!c) return [];
  return c.transportadoras.map((t): Opcion => {
    const r = ciudadId ? c.rutas[`${t.id}|${ciudadId}`] : undefined;
    if (r && r.flete != null) return { t, flete: r.flete, base: "ciudad", n: r.n, efectividad: efect(r.entregadas, r.devueltas) };
    if (t.flete != null) return { t, flete: t.flete, base: "general", n: t.guias, efectividad: efect(t.entregadas, t.devueltas) };
    return { t, flete: null, base: "sin", n: r?.n ?? t.guias, efectividad: efect(r?.entregadas ?? t.entregadas, r?.devueltas ?? t.devueltas) };
  }).sort((a, b) => (a.flete == null ? 1 : 0) - (b.flete == null ? 1 : 0) || (a.flete ?? 0) - (b.flete ?? 0) || (a.base === "ciudad" ? 0 : 1) - (b.base === "ciudad" ? 0 : 1) || b.n - a.n);
}
export const detalleOpcion = (o: Opcion) =>
  o.base === "ciudad" ? `Valor del medio de ${o.n} ${o.n === 1 ? "guía tuya" : "guías tuyas"} a esta ciudad`
  : o.base === "general" ? `Aproximado: valor del medio de tus ${o.n} guías con esta transportadora (no tienes guías a esta ciudad)`
  : "Tus guías con esta transportadora no traen el valor del flete: Effi lo define al crear la guía";
