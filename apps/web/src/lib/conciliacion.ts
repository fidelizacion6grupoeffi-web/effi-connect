// Conciliación por medio de pago (funciones puras, con pruebas en apps/web/test/conciliacion.test.ts).
// Fuente de verdad: docs/reglas-negocio.md, sección 8. Los datos llegan de la función `conciliacion` (Effi en vivo).

export type Medio = { id: string; nombre: string; valor: number };
export type Venta = {
  t: number; sucursal: string; id: string; numero: string; fecha: string; cliente: string; total: number; pdte: number; divisa: string;
  sucursal_nombre?: string; ciudad?: string; vendedor?: string; transportadora?: string;
  liquidada?: boolean | null; liquidacion?: string; recaudo?: number; // guía liquidada en la wallet de Effi (null = no aplica o no se sabe)
  facturada: boolean; guia: string | null; tiene_guia: boolean; estado_guia: string | null; forma: string; medios: Medio[];
};
export type Ingreso = { sucursal: string; id: string; numero: string; fecha: string; total: number; medios: Medio[]; abonos: { t: number; sucursal: string; id: string; valor: number }[] };

export type Comprobante = { numero: string; fecha: string; valor: number; individual: boolean; ventas: number };
export type Parte = { grupo: string; nombre: string; valor: number };
// Estado del pago según Effi. Pagada: sin saldo y con el pago identificado (medio de pago en la venta o comprobante de
// ingreso). Parcial: tiene abonos pero aún queda saldo. Pendiente: todo lo demás.
export type EstadoConc = "conciliada" | "parcial" | "pendiente";
// `marcada`: el usuario la pasó a conciliados con el botón "Conciliar" (tabla conc_conciliadas). Es lo que separa las
// dos listas; el estado del pago es solo una ayuda para decidir.
export type Fila = Venta & { clave: string; comprobantes: Comprobante[]; partes: Parte[]; sugerida: boolean; conc: EstadoConc; marcada?: boolean };
export const TEXTO_CONC: Record<EstadoConc, string> = { conciliada: "Pago identificado", parcial: "Abono parcial", pendiente: "Sin pago" };
export const esConciliada = (f: Fila) => f.marcada === true;
export const conMarcas = (filas: Fila[], conciliadas: Set<string>): Fila[] => filas.map((f) => ({ ...f, marcada: conciliadas.has(f.clave) }));
export type Grupo = { clave: string; nombre: string; ventas: number; valor: number; conGuia: number; sinGuia: number; conComprobante: number; sinComprobante: number };

export const POR_COBRAR = "por-cobrar"; // contra entrega o crédito: la venta tiene saldo y nadie ha registrado el pago
export const SIN_MEDIO = "sin-medio"; // sin saldo y sin medio de pago a la vista (devolución, anticipo…)
export const claveVenta = (v: { t: number; sucursal: string; id: string }) => `${v.t}-${v.sucursal}-${v.id}`;
export const tipoVenta = (t: number) => (t === 1 ? "Factura" : "Remisión");
const entregada = (estado: string | null) => /entregad/i.test(estado ?? "");

// Cada venta cae en el grupo de cada medio de pago con el que se pagó (en la venta misma o en un comprobante de
// ingreso que la abona) y, si aún tiene saldo, también en "Contra entrega / por cobrar" por ese saldo.
export function conciliar(ventas: Venta[], ingresos: Ingreso[]): { filas: Fila[]; grupos: Grupo[] } {
  // Una remisión ya facturada pasa su cuenta por cobrar a la factura: si las facturas se ven, cuenta la factura.
  const hayFacturas = ventas.some((v) => v.t === 1);
  const abonos = new Map<string, { ing: Ingreso; valor: number }[]>();
  for (const ing of ingresos) for (const a of ing.abonos) {
    const k = claveVenta(a);
    abonos.set(k, [...(abonos.get(k) ?? []), { ing, valor: a.valor }]);
  }

  const filas: Fila[] = ventas.filter((v) => !(v.facturada && hayFacturas)).map((v) => {
    const clave = claveVenta(v);
    const partes = new Map<string, Parte>();
    const sumar = (grupo: string, nombre: string, valor: number) => {
      const p = partes.get(grupo) ?? { grupo, nombre, valor: 0 };
      p.valor += valor;
      partes.set(grupo, p);
    };
    for (const m of v.medios) sumar(`m-${m.id}`, m.nombre, m.valor);
    const comprobantes: Comprobante[] = [];
    for (const { ing, valor } of abonos.get(clave) ?? []) {
      comprobantes.push({ numero: ing.numero, fecha: ing.fecha, valor, individual: ing.abonos.length === 1, ventas: ing.abonos.length });
      // El abono se reparte entre los medios de pago del comprobante en la proporción de cada uno.
      const base = ing.medios.reduce((a, m) => a + m.valor, 0);
      if (!ing.medios.length || base <= 0) sumar(SIN_MEDIO, "Sin medio de pago visible", valor);
      else for (const m of ing.medios) sumar(`m-${m.id}`, m.nombre, valor * m.valor / base);
    }
    if (v.pdte > 0.005) sumar(POR_COBRAR, "Contra entrega / por cobrar", v.pdte);
    if (!partes.size) sumar(SIN_MEDIO, "Sin medio de pago visible", v.total);
    const pagado = [...partes.values()].some((p) => p.grupo !== POR_COBRAR && p.grupo !== SIN_MEDIO);
    const conc: EstadoConc = v.pdte > 0.005 ? (pagado ? "parcial" : "pendiente") : pagado ? "conciliada" : "pendiente";
    return { ...v, clave, comprobantes, partes: [...partes.values()], conc, sugerida: v.pdte > 0.005 && v.tiene_guia && (entregada(v.estado_guia) || (v.liquidada === true && v.liquidacion === "con recaudo")) };
  }).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.numero.localeCompare(a.numero, "es", { numeric: true }));

  return { filas, grupos: agrupar(filas) };
}

/** Totales por medio de pago de las ventas que se le pasen (todas, o las que quedan tras filtrar). */
export function agrupar(filas: Fila[]): Grupo[] {
  const grupos = new Map<string, Grupo>();
  for (const f of filas) for (const p of f.partes) {
    const g = grupos.get(p.grupo) ?? { clave: p.grupo, nombre: p.nombre, ventas: 0, valor: 0, conGuia: 0, sinGuia: 0, conComprobante: 0, sinComprobante: 0 };
    g.ventas++;
    g.valor += p.valor;
    if (f.tiene_guia) g.conGuia++; else g.sinGuia++;
    if (f.comprobantes.length) g.conComprobante++; else g.sinComprobante++;
    grupos.set(p.grupo, g);
  }
  // Primero lo que falta por cobrar; después los medios de pago por valor.
  const orden = (g: Grupo) => (g.clave === POR_COBRAR ? 0 : g.clave === SIN_MEDIO ? 2 : 1);
  return [...grupos.values()].sort((a, b) => orden(a) - orden(b) || b.valor - a.valor);
}

/* ---------- filtros ---------- */
export type Filtros = {
  conc: "" | "si" | "no"; // conciliado (marcado por el usuario) · sin conciliar
  pago: "" | EstadoConc; // estado del pago según Effi
  q: string; // cliente, número de venta, guía o número de comprobante
  tipo: "" | "1" | "4"; // factura · remisión
  guia: "" | "con" | "sin";
  estados: string[]; // estados de la guía (vacío = todos)
  comprobante: "" | "con" | "sin" | "individual" | "agrupado";
  saldo: "" | "con" | "sin";
  wallet: "" | "si" | "no" | "na"; // liquidada en la wallet · sin liquidar · no pasa por la wallet
  forma: string; sucursal: string; ciudad: string; vendedor: string;
  cliente: string; venta: string; guiaq: string; // texto en la columna Cliente, Venta y Guía
  transportadora: string; // nombre exacto, o SIN_TRANSPORTADORA
  desde: string; hasta: string; // fecha de la venta, dentro de lo consultado
  min: string; max: string; // total de la venta
};
export const SIN_FILTROS: Filtros = { conc: "", pago: "", q: "", tipo: "", guia: "", estados: [], comprobante: "", saldo: "", wallet: "", forma: "", sucursal: "", ciudad: "", vendedor: "", cliente: "", venta: "", guiaq: "", transportadora: "", desde: "", hasta: "", min: "", max: "" };
export const SIN_ESTADO = "Sin estado";
export const SIN_TRANSPORTADORA = "Sin transportadora";
export const textoWallet = (f: Pick<Venta, "liquidada" | "liquidacion">) => f.liquidada === true ? `Liquidada${f.liquidacion ? ` · ${f.liquidacion}` : ""}` : f.liquidada === false ? "Sin liquidar" : "—";
const plano = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function filtrar(filas: Fila[], x: Filtros): Fila[] {
  const cli = plano(x.cliente.trim()), ven = plano(x.venta.trim()), gq = plano(x.guiaq.trim());
  const q = plano(x.q.trim()), min = x.min === "" ? null : Number(x.min), max = x.max === "" ? null : Number(x.max);
  return filas.filter((f) => {
    if (x.conc && (x.conc === "si") !== esConciliada(f)) return false;
    if (x.pago && f.conc !== x.pago) return false;
    if (q && !plano(`${f.cliente} ${tipoVenta(f.t)} ${f.numero} ${f.guia ?? ""} ${f.transportadora ?? ""} ${f.comprobantes.map((c) => c.numero).join(" ")}`).includes(q)) return false;
    if (cli && !plano(f.cliente).includes(cli)) return false;
    if (ven && !plano(`${tipoVenta(f.t)} ${f.numero}`).includes(ven)) return false;
    if (gq && !plano(f.guia ?? "").includes(gq)) return false;
    if (x.transportadora && (f.transportadora || SIN_TRANSPORTADORA) !== x.transportadora) return false;
    if (x.tipo && String(f.t) !== x.tipo) return false;
    if (x.guia && (x.guia === "con") !== f.tiene_guia) return false;
    if (x.estados.length && !x.estados.includes(f.estado_guia ?? SIN_ESTADO)) return false;
    if (x.comprobante === "con" && !f.comprobantes.length) return false;
    if (x.comprobante === "sin" && f.comprobantes.length) return false;
    if (x.comprobante === "individual" && !f.comprobantes.some((c) => c.individual)) return false;
    if (x.comprobante === "agrupado" && !f.comprobantes.some((c) => !c.individual)) return false;
    if (x.saldo && (x.saldo === "con") !== f.pdte > 0.005) return false;
    if (x.wallet === "si" && f.liquidada !== true) return false;
    if (x.wallet === "no" && f.liquidada !== false) return false;
    if (x.wallet === "na" && f.liquidada != null) return false;
    if (x.forma && f.forma !== x.forma) return false;
    if (x.sucursal && (f.sucursal_nombre ?? "") !== x.sucursal) return false;
    if (x.ciudad && (f.ciudad ?? "") !== x.ciudad) return false;
    if (x.vendedor && (f.vendedor ?? "") !== x.vendedor) return false;
    if (x.desde && f.fecha < x.desde) return false;
    if (x.hasta && f.fecha > x.hasta) return false;
    if (min !== null && !Number.isNaN(min) && f.total < min) return false;
    if (max !== null && !Number.isNaN(max) && f.total > max) return false;
    return true;
  });
}
export const filtrosActivos = (x: Filtros) => (Object.keys(SIN_FILTROS) as (keyof Filtros)[]).filter((k) => k !== "conc" && (Array.isArray(x[k]) ? (x[k] as string[]).length > 0 : x[k] !== "")).length;

/** Valores distintos de un campo, para llenar las listas de los filtros. */
export const opciones = (filas: Fila[], de: (f: Fila) => string | null | undefined) => [...new Set(filas.map((f) => de(f) ?? "").filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));

export type Orden = "fecha" | "total" | "pdte" | "cliente" | "estado";
export function ordenar(filas: Fila[], por: Orden): Fila[] {
  const c = [...filas];
  if (por === "total") return c.sort((a, b) => b.total - a.total);
  if (por === "pdte") return c.sort((a, b) => b.pdte - a.pdte);
  if (por === "cliente") return c.sort((a, b) => a.cliente.localeCompare(b.cliente, "es"));
  if (por === "estado") return c.sort((a, b) => (a.estado_guia ?? "~").localeCompare(b.estado_guia ?? "~", "es"));
  return c; // ya vienen por fecha, la más reciente primero
}

export const enGrupo = (f: Fila, grupo: string) => f.partes.find((p) => p.grupo === grupo);

export function dinero(n: number, divisa: string): string {
  try { return new Intl.NumberFormat("es-CO", { style: "currency", currency: divisa || "COP", maximumFractionDigits: 0 }).format(n); }
  catch { return `${Math.round(n).toLocaleString("es-CO")} ${divisa}`; }
}

/** La lista tal como se ve, lista para Excel: la primera fila son los títulos. */
export function filasExcel(lista: Fila[]): (string | number)[][] {
  return [
    ["Fecha", "Conciliación", "Pago en Effi", "Tipo", "Número", "Cliente", "Guía", "Transportadora", "Estado de la guía", "Liquidada en wallet", "Total", "Saldo por cobrar", "Medio de pago", "Comprobante de ingreso", "Forma de pago", "Sucursal", "Ciudad", "Vendedor", "Divisa"],
    ...lista.map((f) => [
      f.fecha, f.marcada ? "Conciliada" : "Sin conciliar", TEXTO_CONC[f.conc], tipoVenta(f.t), f.numero, f.cliente, f.guia ?? "", f.transportadora ?? "", f.estado_guia ?? "", textoWallet(f),
      Math.round(f.total * 100) / 100, Math.round(f.pdte * 100) / 100, f.partes.map((p) => p.nombre).join(" + "),
      f.comprobantes.map((c) => `${c.numero} (${c.individual ? "individual" : "agrupado"})`).join(", "), f.forma, f.sucursal_nombre ?? "", f.ciudad ?? "", f.vendedor ?? "", f.divisa,
    ]),
  ];
}
