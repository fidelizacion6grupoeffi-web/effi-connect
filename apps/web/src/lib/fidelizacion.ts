// Reglas de fidelización (funciones puras, con pruebas en apps/web/test/fidelizacion.test.ts).
// Fuente de verdad: docs/reglas-negocio.md, sección 7.

export type Cliente = {
  id: string; cliente: string; plan: string; pais: string; ciudad: string; contacto: string;
  vitalicio: boolean; asignada: number | null; nuevo: boolean; boletas?: string; nota: string;
  guias: Record<string, number>; // "2026-08" → guías de ese mes
};
export type Clientes = { meses: string[]; filas: Cliente[] };
export type Cumple = { id: string; tienda: string; nombre: string; mes: number; dia: number; direccion: string; ciudad: string; telefono: string; pais: string };
export type Cumples = { filas: Cumple[] };
export type Reglas = { tramos: Record<string, number[]>; minima: number; ventana: number; umbralTendencia: number; cerca: number };
export type Felicitados = Record<string, Record<string, true>>; // año → clave del cumpleaños
export type DatosFide = { clientes: Clientes; cumples: Cumples; reglas: Reglas; felicitados: Felicitados };

export const NIVELES = [0.10, 0.15, 0.20, 0.25];
// Guías mínimas por mes para 10 %, 15 %, 20 % y 25 %. Se pueden cambiar en "Reglas y datos".
export const REGLAS_BASE: Reglas = {
  tramos: {
    "Colombia": [100, 300, 1500, 4500], "Guatemala": [0, 600, 1800, 4200], "República Dominicana": [120, 600, 1200, 1800],
    "Ecuador": [120, 600, 1200, 1800], "Costa Rica": [90, 600, 1800, 3000],
  },
  minima: 0.15, ventana: 6, umbralTendencia: 15, cerca: 90,
};

export const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const nomMes = (k: string) => { const [a, m] = k.split("-"); return `${MESES[+m! - 1]!.slice(0, 3)} ${a!.slice(2)}`; };
export const nomMesLargo = (k: string) => { const [a, m] = k.split("-"); return `${MESES[+m! - 1]} de ${a}`; };
export const fmt = (n: number | null | undefined) => (n === null || n === undefined || Number.isNaN(n)) ? "—" : Math.round(n).toLocaleString("es-CO");
export const pct = (b: number | null | undefined) => (b === null || b === undefined) ? "—" : `${Math.round(b * 100)}%`;

const plano = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
export function tramosDe(reglas: Reglas, pais: string): number[] | null {
  const k = Object.keys(reglas.tramos).find((x) => plano(x) === plano(pais || ""));
  return k ? reglas.tramos[k]! : null;
}

export type Tono = "ok" | "bad" | "warn" | "info" | "mut";
export type Estado = "sin-datos" | "sin-regla" | "sin-pedidos" | "sin-asignar" | "nuevo" | "correcta" | "cerca" | "vitalicio" | "bajar" | "subir";
export type Evaluacion = { prom: number | null; corresponde: number | null; estado: Estado; texto: string; tono: Tono; cerca: { nivel: number; min: number } | null };

// Bonificación que corresponde: el promedio mensual de guías de los últimos `ventana` meses cae en un tramo del país;
// nunca por debajo de la mínima de fidelizados. Los vitalicios no bajan y los nuevos (90 días) no se tocan.
export function evaluar(c: Cliente, meses: string[], reglas: Reglas): Evaluacion {
  const vals = meses.slice(-reglas.ventana).map((m) => c.guias[m]).filter((v): v is number => typeof v === "number");
  const prom = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  const r: Evaluacion = { prom, corresponde: null, estado: "sin-datos", texto: "Sin datos de guías", tono: "mut", cerca: null };
  if (prom === null) return r;
  const tr = tramosDe(reglas, c.pais);
  if (!tr) return { ...r, estado: "sin-regla", texto: "País sin tabla de bonificación", tono: "warn" };
  let b = 0;
  tr.forEach((min, i) => { if (prom >= min) b = NIVELES[i]!; });
  r.corresponde = Math.max(b, reglas.minima);
  const idx = NIVELES.indexOf(r.corresponde);
  if (idx >= 0 && idx < NIVELES.length - 1) {
    const sig = { nivel: NIVELES[idx + 1]!, min: tr[idx + 1]! };
    if (prom >= sig.min * reglas.cerca / 100) r.cerca = sig;
  }
  if (prom === 0) return { ...r, estado: "sin-pedidos", texto: "Sin pedidos", tono: "mut" };
  if (c.asignada === null || c.asignada === undefined) return { ...r, estado: "sin-asignar", texto: "Falta registrar la asignada", tono: "warn" };
  if (c.nuevo) return { ...r, estado: "nuevo", texto: "Nuevo (90 días)", tono: "info" };
  if (c.asignada === r.corresponde) {
    return r.cerca ? { ...r, estado: "cerca", texto: `Correcta · cerca de ${pct(r.cerca.nivel)}`, tono: "info" } : { ...r, estado: "correcta", texto: "Correcta", tono: "ok" };
  }
  if (c.asignada > r.corresponde) {
    return c.vitalicio ? { ...r, estado: "vitalicio", texto: "Se mantiene (vitalicio)", tono: "ok" } : { ...r, estado: "bajar", texto: `Bajar a ${pct(r.corresponde)}`, tono: "bad" };
  }
  return { ...r, estado: "subir", texto: `Subir a ${pct(r.corresponde)}`, tono: "warn" };
}

export type Tendencia = { serie: (number | null)[]; ult: number | null; ant: number | null; varMes: number | null; varTrim: number | null; base: number | null; clase: "sin-datos" | "crece" | "cae" | "estable" };

// Tendencia: último mes contra el anterior y, con 6 meses o más, promedio de los últimos 3 contra los 3 anteriores.
// Cambia de categoría a partir de ±umbralTendencia %. Infinity = antes no enviaba y ahora sí.
export function tendencia(c: Cliente, meses: string[], reglas: Reglas): Tendencia {
  const serie = meses.map((m) => (typeof c.guias[m] === "number" ? c.guias[m]! : null));
  const r: Tendencia = { serie, ult: null, ant: null, varMes: null, varTrim: null, base: null, clase: "sin-datos" };
  if (serie.filter((v) => v !== null).length < 2) return r;
  const n = serie.length;
  r.ult = serie[n - 1]!; r.ant = serie[n - 2]!;
  const v = (a: number | null, b: number | null) => (a === null || b === null) ? null : (b === 0 ? (a > 0 ? Infinity : 0) : (a - b) / b * 100);
  const prom = (xs: (number | null)[]) => xs.length && xs.every((x) => x !== null) ? (xs as number[]).reduce((a, b) => a + b, 0) / xs.length : null;
  r.varMes = v(r.ult, r.ant);
  if (n >= 6) r.varTrim = v(prom(serie.slice(-3)), prom(serie.slice(-6, -3)));
  r.base = r.varTrim !== null ? r.varTrim : r.varMes;
  const u = reglas.umbralTendencia;
  r.clase = r.base === null ? "sin-datos" : r.base >= u ? "crece" : r.base <= -u ? "cae" : "estable";
  return r;
}

export const claveCumple = (x: Cumple) => [x.id, x.mes, x.dia, x.nombre].join("|");

const PREFIJO: Record<string, [string, number]> = { "Colombia": ["57", 10], "Guatemala": ["502", 8], "Costa Rica": ["506", 8], "Ecuador": ["593", 9], "República Dominicana": ["1", 10] };
export function waLink(tel: string, pais: string): string | null {
  let d = String(tel || "").replace(/\D/g, "");
  if (!d) return null;
  const pre = PREFIJO[pais] ?? PREFIJO["Colombia"]!;
  if (d.length === pre[1]) d = pre[0] + d;
  return d.length >= 10 ? `https://wa.me/${d}` : null;
}

export function siguienteMes(meses: string[], hoy: Date): string {
  const u = meses.at(-1);
  if (!u) return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}`;
  let [a, me] = u.split("-").map(Number) as [number, number];
  me++;
  if (me > 12) { me = 1; a++; }
  return `${a}-${String(me).padStart(2, "0")}`;
}

// Meses cerrados que faltan por cargar (el mes en curso no cuenta).
export function mesesAtrasados(meses: string[], hoy: Date): number {
  const u = meses.at(-1);
  if (!u) return 0;
  const [a, me] = u.split("-").map(Number) as [number, number];
  return Math.max(0, (hoy.getFullYear() - a) * 12 + (hoy.getMonth() + 1 - me) - 1);
}

/* ---------- lectura del Excel de fidelizados ---------- */
export type Celda = string | number | boolean | Date | null | undefined;
export type Hoja = { sheet: string; data: Celda[][] };

const txt = (x: Celda) => x === null || x === undefined ? "" : String(x).trim();
const num = (x: Celda): number | null => {
  if (x === null || x === undefined || x === "") return null;
  if (typeof x === "number") return x;
  let t = String(x).replace(/[^\d.,-]/g, "");
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const v = Number(t.replace(",", "."));
  return t === "" || Number.isNaN(v) ? null : v;
};
const por = (x: Celda) => { const v = num(x); return v === null ? null : Math.round((v > 1 ? v / 100 : v) * 100) / 100; };
const titulo = (c: string) => c.toLowerCase().replace(/(^|\s)\S/g, (l) => l.toUpperCase());

// Formato del archivo: una hoja de clientes (la que empieza por "ACTUALIZADO", o la primera) con una columna por mes;
// "CLIENTES ACTUALIZADOS" con la bonificación asignada (ID, cliente, %); y una hoja de cumpleaños.
export function leerExcel(hojas: Hoja[], anio: number): { clientes: Clientes; cumples: Cumples } {
  const hoja = (pred: (n: string) => boolean) => hojas.find((h) => pred(h.sheet))?.data ?? null;
  const A = hoja((n) => /^ACTUALIZADO/i.test(n.trim())) ?? hojas[0]?.data;
  if (!A?.length) throw new Error("no encuentro la hoja de clientes");
  const h = A[0]!.map((x) => txt(x));
  const col = (t: string) => h.findIndex((x) => x.toUpperCase() === t.toUpperCase());
  const iId = col("ID empresa"), iCli = col("Cliente");
  if (iId < 0 || iCli < 0) throw new Error("faltan las columnas “ID empresa” y “Cliente”");
  const de = (r: Celda[], t: string) => { const i = col(t); return i < 0 ? null : r[i]; };

  const asig: Record<string, number | null> = {};
  hoja((n) => /CLIENTES ACTUALIZADOS/i.test(n))?.slice(1).forEach((r) => { if (txt(r[0])) asig[txt(r[0])] = por(r[2]); });

  const mesCols = MESES.map((mn, i) => [col(mn), `${anio}-${String(i + 1).padStart(2, "0")}`] as const).filter((x) => x[0] >= 0);
  const filas: Cliente[] = A.slice(1).filter((r) => txt(r[iId])).map((r) => {
    const id = txt(r[iId]), guias: Record<string, number> = {};
    mesCols.forEach(([i, k]) => { const v = num(r[i]); if (v !== null) guias[k] = Math.round(v); });
    return {
      id, cliente: txt(r[iCli]), plan: txt(de(r, "PLAN")), pais: txt(de(r, "PAIS")), ciudad: titulo(txt(de(r, "CIUDAD"))),
      contacto: txt(de(r, "Numero de contacto")), vitalicio: txt(de(r, "VITALICIO")).toUpperCase() === "SI",
      asignada: id in asig ? asig[id]! : por(de(r, "BONIFICACION EFFI")), nuevo: /NUEVO/i.test(txt(de(r, "RESULTADO"))),
      boletas: txt(de(r, "BOLETAS EFFI")), nota: "", guias,
    };
  });
  const meses = [...new Set(filas.flatMap((c) => Object.keys(c.guias)))].sort();

  const paisDe = Object.fromEntries(filas.map((c) => [c.id, c.pais]));
  const cumples: Cumple[] = [];
  hoja((n) => /CUMPLEA/i.test(n))?.slice(1).forEach((r) => {
    if (!txt(r[0]) && !txt(r[1])) return;
    const f = r[3];
    let mes: number, dia: number;
    if (f instanceof Date) { mes = f.getUTCMonth() + 1; dia = f.getUTCDate(); }
    else if (typeof f === "number") { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(f) * 864e5); mes = d.getUTCMonth() + 1; dia = d.getUTCDate(); }
    else { const mm = /^(\d{1,2})\/(\d{1,2})/.exec(txt(f)); if (!mm) return; dia = +mm[1]!; mes = +mm[2]!; }
    if (!(mes >= 1 && mes <= 12 && dia >= 1 && dia <= 31)) return;
    cumples.push({ id: txt(r[0]), tienda: txt(r[1]), nombre: titulo(txt(r[2])), mes, dia, direccion: txt(r[4]), ciudad: titulo(txt(r[5])), telefono: txt(r[6]), pais: txt(r[10]) || paisDe[txt(r[0])] || "" });
  });
  cumples.sort((a, b) => a.mes - b.mes || a.dia - b.dia);
  return { clientes: { meses, filas }, cumples: { filas: cumples } };
}
