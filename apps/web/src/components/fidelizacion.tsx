"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import readXlsxFile from "read-excel-file/browser";
import { createClient } from "@/lib/supabase/client";
import { Contador } from "./neo";
import { ShineBorder } from "./magicui";
import {
  MESES, NIVELES, REGLAS_BASE, claveCumple, evaluar, fmt, leerExcel, mesesAtrasados, nomMes, nomMesLargo, pct, siguienteMes, tendencia, tramosDe, waLink,
  type Cliente, type Clientes, type Cumple, type Cumples, type DatosFide, type Evaluacion, type Felicitados, type Hoja, type Reglas, type Tendencia, type Tono,
} from "@/lib/fidelizacion";

// 🎯 Fidelización. Seis vistas sobre los mismos datos: resumen, bonificación, cumpleaños, volumen de envíos, clientes y
// guías, y reglas y datos. Todo se calcula en el navegador con lib/fidelizacion; aquí solo se pinta y se guarda.

export type Vista = "resumen" | "bonificacion" | "cumpleanos" | "volumen" | "clientes" | "reglas";
type Fila = { c: Cliente; ev: Evaluacion; te: Tendencia };
type Ctx = DatosFide & {
  hoy: Date;
  filas: Fila[];
  guardar: <K extends keyof DatosFide>(clave: K, valor: DatosFide[K]) => Promise<boolean>;
  avisar: (t: string) => void;
  abrir: (c: Cliente) => void;
};
const Contexto = createContext<Ctx | null>(null);
const useFide = () => { const c = useContext(Contexto); if (!c) throw new Error("Fuera de Fidelización"); return c; };

const BOTON = "inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-semibold hover:border-blue disabled:opacity-50";
const CAMPO = "rounded-lg border border-line bg-panel px-2.5 py-1.5 text-sm outline-none focus:border-blue min-w-0";
const TONO: Record<Tono, string> = { ok: "bg-green/15 text-green", bad: "bg-red/15 text-red", warn: "bg-amber/15 text-amber", info: "bg-blue-2/15 text-blue-2", mut: "bg-tint/[0.07] text-muted" };

export function FidelizacionDatos({ inicial, error, children }: { inicial: Partial<DatosFide>; error: string | null; children: ReactNode }) {
  const [clientes, setClientes] = useState<Clientes>(inicial.clientes ?? { meses: [], filas: [] });
  const [cumples, setCumples] = useState<Cumples>(inicial.cumples ?? { filas: [] });
  const [reglas, setReglas] = useState<Reglas>({ ...REGLAS_BASE, ...(inicial.reglas ?? {}) });
  const [felicitados, setFelicitados] = useState<Felicitados>(inicial.felicitados ?? {});
  // La fecha es la del navegador de quien mira (no la del servidor): se fija al montar.
  const [hoy, setHoy] = useState<Date | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [ficha, setFicha] = useState<string | null>(null);
  const reloj = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setHoy(new Date()), []);

  const avisar = (t: string) => {
    setToast(t);
    if (reloj.current) clearTimeout(reloj.current);
    reloj.current = setTimeout(() => setToast(null), 2800);
  };
  const guardar: Ctx["guardar"] = async (clave, valor) => {
    const { error } = await createClient().from("fide_datos").upsert({ clave, valor });
    if (error) { avisar(`No se pudo guardar: ${error.message}`); return false; }
    if (clave === "clientes") setClientes(valor as Clientes);
    else if (clave === "cumples") setCumples(valor as Cumples);
    else if (clave === "reglas") setReglas(valor as Reglas);
    else setFelicitados(valor as Felicitados);
    return true;
  };
  const filas = useMemo(() => clientes.filas.map((c) => ({ c, ev: evaluar(c, clientes.meses, reglas), te: tendencia(c, clientes.meses, reglas) })), [clientes, reglas]);

  if (error) return <div className="pt-8"><p className="card border-l-4 border-l-red p-4 text-sm">No se pudieron leer los datos de fidelización: {error}</p></div>;
  if (!hoy) return <div className="pt-8 text-sm text-muted">Cargando tus clientes…</div>;
  const abierto = ficha ? clientes.filas.find((c) => c.id === ficha) : undefined;
  return (
    <Contexto.Provider value={{ clientes, cumples, reglas, felicitados, hoy, filas, guardar, avisar, abrir: (c) => setFicha(c.id) }}>
      {children}
      {abierto && <Ficha c={abierto} onCerrar={() => setFicha(null)} />}
      {toast && <div role="status" className="fixed bottom-4 right-4 z-50 rounded-lg bg-blue px-4 py-2.5 text-sm text-white shadow-lg">{toast}</div>}
    </Contexto.Provider>
  );
}

export function VistaFidelizacion({ vista }: { vista: Vista }) {
  const { clientes } = useFide();
  if (!clientes.filas.length && vista !== "reglas") {
    return (
      <>
        <Cabecera titulo="🎯 Fidelización" sub="Lleva el control de tus clientes: bonificación, cumpleaños y volumen de envíos." />
        <Tarjeta titulo="Aún no hay clientes cargados">
          <div className="p-4 space-y-3 text-sm">
            <p>Sube tu Excel de fidelizados para empezar. Los datos quedan guardados en la base de datos de este panel.</p>
            <SubirExcel />
          </div>
        </Tarjeta>
      </>
    );
  }
  return { resumen: <Resumen />, bonificacion: <Bonificacion />, cumpleanos: <Cumpleanos />, volumen: <Volumen />, clientes: <ClientesGuias />, reglas: <ReglasDatos /> }[vista];
}

/* ---------- piezas ---------- */
function Cabecera({ titulo, sub, extra }: { titulo: string; sub: string; extra?: ReactNode }) {
  return (
    <div className="pt-8 mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight">{titulo}</h1>
        <p className="text-sm text-muted mt-1.5 max-w-[75ch]">{sub}</p>
      </div>
      {extra}
    </div>
  );
}
function Tarjeta({ titulo, cabecera, children }: { titulo?: string; cabecera?: ReactNode; children: ReactNode }) {
  return (
    <section className="card mb-4 min-w-0 overflow-hidden">
      {(titulo || cabecera) && (
        <header className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line px-4 py-3">
          {titulo && <h2 className="font-display text-base font-semibold tracking-tight">{titulo}</h2>}
          {cabecera}
        </header>
      )}
      {children}
    </section>
  );
}
function AvisoAtraso() {
  const { clientes, hoy } = useFide();
  const n = mesesAtrasados(clientes.meses, hoy);
  if (!n) return null;
  return (
    <div className="card mb-4 border-l-4 border-l-amber p-3 text-sm">
      Tus guías llegan hasta {nomMesLargo(clientes.meses.at(-1)!)}. {n === 1 ? "Falta 1 mes cerrado" : `Faltan ${n} meses cerrados`} por cargar: la bonificación y la tendencia se calculan con lo que hay.{" "}
      <Link href="/fidelizacion/clientes" className="font-semibold text-blue-2 underline">Cargar guías</Link>
    </div>
  );
}
const Pill = ({ ev }: { ev: Evaluacion }) => <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONO[ev.tono]}`}>{ev.texto}</span>;
function Nombre({ c }: { c: Cliente }) {
  const { abrir } = useFide();
  return <button onClick={() => abrir(c)} className="text-left font-semibold hover:text-blue-2 hover:underline">{c.cliente || "(sin nombre)"}</button>;
}
type Col<T> = { t: string; n?: boolean; v: (f: T) => ReactNode };
function Tabla<T>({ cols, filas, clave }: { cols: Col<T>[]; filas: T[]; clave: (f: T, i: number) => string }) {
  return (
    <div className="overflow-x-auto">
      <table className="tabla w-full num">
        <thead><tr>{cols.map((c) => <th key={c.t} className={c.n ? "!text-right" : ""}>{c.t}</th>)}</tr></thead>
        <tbody>
          {filas.length ? filas.map((f, i) => (
            <tr key={clave(f, i)}>{cols.map((c) => <td key={c.t} className={c.n ? "text-right" : ""}>{c.v(f)}</td>)}</tr>
          )) : <tr><td colSpan={cols.length} className="text-muted">Nada para mostrar con este filtro.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
function Chips<T extends string | number>({ valor, opciones, onCambio }: { valor: T; opciones: [T, string, number?][]; onCambio: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {opciones.map(([id, t, n]) => (
        <button key={id} aria-pressed={valor === id} onClick={() => onCambio(id)}
          className={`rounded-full border px-3 py-1 text-xs font-medium ${valor === id ? "border-blue bg-blue text-white" : "border-line bg-panel text-muted hover:text-text"}`}>
          {t}{n !== undefined ? ` · ${n}` : ""}
        </button>
      ))}
    </div>
  );
}
function Cambio({ v }: { v: number | null }) {
  const { reglas } = useFide();
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  if (v === Infinity) return <span className="font-semibold text-green">▲ nuevo</span>;
  const u = reglas.umbralTendencia;
  return <span className={v >= u ? "font-semibold text-green" : v <= -u ? "font-semibold text-red" : "text-muted"}>{v > 0 ? "▲ +" : v < 0 ? "▼ " : ""}{v.toFixed(0)}%</span>;
}
function Copiar({ texto, children }: { texto: () => string; children: ReactNode }) {
  const { avisar } = useFide();
  return <button className={BOTON} onClick={() => navigator.clipboard.writeText(texto()).then(() => avisar("Lista copiada"), () => avisar("No se pudo copiar"))}>{children}</button>;
}
const idFila = (f: Fila) => f.c.id;
const POR_REVISAR = ["bajar", "subir", "sin-asignar", "sin-regla"];

/* ---------- resumen ---------- */
function Resumen() {
  const { filas, cumples, hoy } = useFide();
  const revisar = filas.filter((x) => POR_REVISAR.includes(x.ev.estado));
  const caen = filas.filter((x) => x.te.clase === "cae"), crecen = filas.filter((x) => x.te.clase === "crece");
  const mes = hoy.getMonth() + 1, delMes = cumples.filas.filter((x) => x.mes === mes), hoyC = delMes.filter((x) => x.dia === hoy.getDate()).length;
  const base = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()).getTime();
  const prox = cumples.filas.map((x) => {
    let d = new Date(hoy.getFullYear(), x.mes - 1, x.dia).getTime();
    if (d < base) d = new Date(hoy.getFullYear() + 1, x.mes - 1, x.dia).getTime();
    return { x, dias: Math.round((d - base) / 864e5) };
  }).filter((y) => y.dias <= 14).sort((a, b) => a.dias - b.dias).slice(0, 8);
  const tile = (href: string, n: number, t: string, color: "red" | "green" | "amber" | "blue-2") => (
    <Link href={href} className="card tile-fide relative block border-l-4 p-4" style={{ borderLeftColor: `var(--${color})`, "--brillo": `var(--${color})` } as CSSProperties}>
      <b className="num block font-display text-3xl font-extrabold"><Contador n={n} /></b>
      <span className="text-xs text-muted">{t}</span>
      <ShineBorder className="solo-neo" borderWidth={1.5} duration={10} shineColor={[`var(--${color})`, "#a855f7", "#2ee6ff"]} />
    </Link>
  );
  const colsVol: Col<Fila>[] = [{ t: "Cliente", v: (f) => <Nombre c={f.c} /> }, { t: "Último mes", n: true, v: (f) => fmt(f.te.ult) }, { t: "Cambio", n: true, v: (f) => <Cambio v={f.te.base} /> }];
  const ver = (href: string, t: string) => <Link href={href} className="text-xs font-semibold text-blue-2 hover:underline">{t}</Link>;
  return (
    <>
      <Cabecera titulo="🎯 Resumen" sub={`Lo que necesita tu atención hoy, ${hoy.toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric" })}. ${filas.length} clientes fidelizados.`} />
      <AvisoAtraso />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tile("/fidelizacion/bonificacion", revisar.length, "bonificaciones por revisar", revisar.length ? "red" : "green")}
        {tile("/fidelizacion/cumpleanos", delMes.length, `cumpleaños en ${MESES[mes - 1]}${hoyC ? ` · ${hoyC} hoy` : ""}`, "blue-2")}
        {tile("/fidelizacion/volumen", caen.length, "clientes con caída de envíos", caen.length ? "amber" : "green")}
        {tile("/fidelizacion/volumen", crecen.length, "clientes creciendo", "green")}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Tarjeta titulo="Bonificación por revisar" cabecera={ver("/fidelizacion/bonificacion", "Ver todas")}>
          <Tabla clave={idFila} filas={revisar.slice(0, 8)} cols={[{ t: "Cliente", v: (f) => <Nombre c={f.c} /> }, { t: "Asignada", n: true, v: (f) => pct(f.c.asignada) }, { t: "Qué hacer", v: (f) => <Pill ev={f.ev} /> }]} />
        </Tarjeta>
        <Tarjeta titulo="Cumpleaños en los próximos 14 días" cabecera={ver("/fidelizacion/cumpleanos", "Ver el mes")}>
          {prox.length ? prox.map((y) => <FilaCumple key={claveCumple(y.x)} x={y.x} estado={y.dias === 0 ? "hoy" : ""} />) : <p className="p-4 text-sm text-muted">Ninguno en los próximos 14 días.</p>}
        </Tarjeta>
        <Tarjeta titulo="Mayores caídas de envíos" cabecera={ver("/fidelizacion/volumen", "Ver todos")}>
          <Tabla clave={idFila} cols={colsVol} filas={[...caen].sort((a, b) => a.te.base! - b.te.base!).slice(0, 8)} />
        </Tarjeta>
        <Tarjeta titulo="Mayores crecimientos" cabecera={ver("/fidelizacion/volumen", "Ver todos")}>
          <Tabla clave={idFila} cols={colsVol} filas={[...crecen].sort((a, b) => b.te.base! - a.te.base!).slice(0, 8)} />
        </Tarjeta>
      </div>
    </>
  );
}

/* ---------- bonificación ---------- */
const GRUPOS: Record<string, string[] | null> = { revisar: POR_REVISAR, bajar: ["bajar"], subir: ["subir"], cerca: ["cerca"], vital: ["vitalicio"], nuevo: ["nuevo"], ok: ["correcta", "cerca"], todos: null };
function Bonificacion() {
  const { filas, clientes, reglas } = useFide();
  const [act, setAct] = useState("revisar");
  const n = (g: string) => filas.filter((x) => !GRUPOS[g] || GRUPOS[g]!.includes(x.ev.estado)).length;
  const lista = filas.filter((x) => !GRUPOS[act] || GRUPOS[act]!.includes(x.ev.estado)).sort((a, b) => (b.ev.prom || 0) - (a.ev.prom || 0));
  const vent = clientes.meses.slice(-reglas.ventana);
  return (
    <>
      <Cabecera titulo="🎁 Bonificación"
        sub={`Compara la bonificación asignada en Effi con la que corresponde por el promedio mensual de guías de los últimos ${vent.length} meses${vent.length ? ` (${nomMes(vent[0]!)} a ${nomMes(vent.at(-1)!)})` : ""}. Mínima para fidelizados: ${pct(reglas.minima)}.`}
        extra={<Copiar texto={() => lista.map((f) => [f.c.id, f.c.cliente, `asignada ${pct(f.c.asignada)}`, `corresponde ${pct(f.ev.corresponde)}`, f.ev.texto].join("\t")).join("\n")}>Copiar esta lista</Copiar>} />
      <AvisoAtraso />
      <Tarjeta cabecera={<Chips valor={act} onCambio={setAct} opciones={[["revisar", "Por revisar", n("revisar")], ["bajar", "Bajar", n("bajar")], ["subir", "Subir", n("subir")], ["cerca", "Cerca de subir", n("cerca")], ["vital", "Vitalicios", n("vital")], ["nuevo", "Nuevos", n("nuevo")], ["ok", "Correctas", n("ok")], ["todos", "Todos", filas.length]]} />}>
        <Tabla clave={idFila} filas={lista} cols={[
          { t: "ID", v: (f) => <span className="text-xs text-muted">{f.c.id}</span> }, { t: "Cliente", v: (f) => <Nombre c={f.c} /> }, { t: "País", v: (f) => f.c.pais },
          { t: "Promedio guías/mes", n: true, v: (f) => fmt(f.ev.prom) }, { t: "Corresponde", n: true, v: (f) => pct(f.ev.corresponde) }, { t: "Asignada", n: true, v: (f) => pct(f.c.asignada) },
          { t: "Vitalicio", v: (f) => f.c.vitalicio ? "Sí" : "" }, { t: "Estado", v: (f) => <Pill ev={f.ev} /> },
          { t: "Para el siguiente nivel", v: (f) => {
            const tr = tramosDe(reglas, f.c.pais), i = f.ev.corresponde === null ? -1 : NIVELES.indexOf(f.ev.corresponde);
            if (!tr || f.ev.prom === null || i < 0 || i >= NIVELES.length - 1) return <span className="text-xs text-muted">{i === NIVELES.length - 1 ? "Nivel máximo" : "—"}</span>;
            return <span className="text-xs text-muted">Faltan {fmt(Math.max(0, tr[i + 1]! - f.ev.prom))} guías/mes para {pct(NIVELES[i + 1])}</span>;
          } },
        ]} />
      </Tarjeta>
    </>
  );
}

/* ---------- cumpleaños ---------- */
function FilaCumple({ x, estado }: { x: Cumple; estado: "" | "hoy" | "pasado" }) {
  const { felicitados, guardar, hoy } = useFide();
  const k = claveCumple(x), anio = String(hoy.getFullYear()), hecho = !!felicitados[anio]?.[k];
  const wa = waLink(x.telefono, x.pais);
  async function marcar(si: boolean) {
    const delAnio = { ...(felicitados[anio] ?? {}) };
    if (si) delAnio[k] = true; else delete delAnio[k];
    await guardar("felicitados", { ...felicitados, [anio]: delAnio });
  }
  return (
    <div className={`grid grid-cols-[3.25rem_1fr_auto] items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0 ${estado === "pasado" ? "opacity-60" : ""}`}>
      <div className={`rounded-lg py-1.5 text-center font-display text-xl font-extrabold leading-none ${estado === "hoy" ? "cumple-hoy bg-blue text-white" : "bg-blue-2/15 text-blue-2"}`} title={`${x.dia} de ${MESES[x.mes - 1]}`}>
        {x.dia}<div className="mt-1 text-[10px] font-semibold uppercase">{MESES[x.mes - 1]!.slice(0, 3)}</div>
      </div>
      <div className="min-w-0">
        <div className="font-semibold">{x.nombre || "(sin nombre)"}</div>
        <div className="text-xs text-muted">{[x.tienda, x.ciudad].filter(Boolean).join(" · ")}</div>
        {x.direccion && <div className="text-xs text-muted">{x.direccion}</div>}
        {x.telefono && <div className="text-xs text-muted">{x.telefono}{wa && <> · <a href={wa} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-2 hover:underline">Abrir WhatsApp</a></>}</div>}
      </div>
      <label className="flex items-center gap-1.5 whitespace-nowrap text-xs text-muted">
        <input type="checkbox" checked={hecho} onChange={(e) => marcar(e.target.checked)} /> Felicitado
      </label>
    </div>
  );
}
function Cumpleanos() {
  const { cumples, felicitados, hoy } = useFide();
  const [mes, setMes] = useState(hoy.getMonth() + 1);
  const lista = cumples.filas.filter((x) => x.mes === mes).sort((a, b) => a.dia - b.dia);
  const anio = String(hoy.getFullYear()), hechos = lista.filter((x) => felicitados[anio]?.[claveCumple(x)]).length;
  return (
    <>
      <Cabecera titulo="🎂 Cumpleaños" sub={`Contactos de tus clientes que cumplen años cada mes. Marca a quién ya felicitaste en ${anio}.`}
        extra={<Copiar texto={() => lista.map((x) => [`${x.dia} ${MESES[mes - 1]}`, x.nombre, x.tienda, x.telefono, x.ciudad, x.direccion].join("\t")).join("\n")}>Copiar el mes</Copiar>} />
      <Tarjeta cabecera={<>
        <Chips valor={mes} onCambio={setMes} opciones={MESES.map((n, i) => [i + 1, n.slice(0, 3), cumples.filas.filter((x) => x.mes === i + 1).length])} />
        <span className="text-xs text-muted">{hechos} de {lista.length} felicitados</span>
      </>}>
        {lista.length ? lista.map((x) => <FilaCumple key={claveCumple(x)} x={x} estado={mes === hoy.getMonth() + 1 ? (x.dia === hoy.getDate() ? "hoy" : x.dia < hoy.getDate() ? "pasado" : "") : ""} />)
          : <p className="p-4 text-sm text-muted">No hay cumpleaños registrados en {MESES[mes - 1]}.</p>}
      </Tarjeta>
    </>
  );
}

/* ---------- volumen ---------- */
function Chispa({ serie }: { serie: (number | null)[] }) {
  const w = 120, h = 30, vals = serie.map((v) => v ?? 0), max = Math.max(1, ...vals);
  if (vals.length < 2) return null;
  const pts = vals.map((v, i) => [i * (w - 6) / (vals.length - 1) + 3, h - 4 - (v / max) * (h - 8)] as const);
  const linea = pts.map((p) => p.join(",")).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-label={`Guías por mes: ${vals.join(", ")}`}>
      <polygon className="chispa-area" points={`3,${h - 2} ${linea} ${w - 3},${h - 2}`} fill="var(--blue-2)" opacity={0.15} />
      <polyline className="chispa-linea" pathLength={1} points={linea} fill="none" stroke="var(--blue-2)" strokeWidth={1.6} />
      <circle cx={pts.at(-1)![0]} cy={pts.at(-1)![1]} r={2.6} fill="var(--blue-2)" className="chispa-punto" />
    </svg>
  );
}
function Volumen() {
  const { filas, clientes, reglas } = useFide();
  const [act, setAct] = useState<"cae" | "crece" | "estable" | "todos">("cae");
  const ms = clientes.meses, n = (c: string) => filas.filter((x) => x.te.clase === c).length;
  const lista = filas.filter((x) => act === "todos" ? x.te.clase !== "sin-datos" : x.te.clase === act)
    .sort(act === "cae" ? (a, b) => a.te.base! - b.te.base! : act === "crece" ? (a, b) => b.te.base! - a.te.base! : (a, b) => (b.te.ult || 0) - (a.te.ult || 0));
  return (
    <>
      <Cabecera titulo="📈 Volumen de envíos"
        sub={`Quién crece y quién cae. Se clasifica con ${ms.length >= 6 ? "el promedio de los últimos 3 meses contra los 3 anteriores" : "el último mes contra el anterior"}; cambia de categoría a partir de ±${reglas.umbralTendencia}%.`}
        extra={<Copiar texto={() => lista.map((f) => [f.c.id, f.c.cliente, fmt(f.te.ant), fmt(f.te.ult), f.te.base === Infinity ? "nuevo" : `${(f.te.base || 0).toFixed(0)}%`].join("\t")).join("\n")}>Copiar esta lista</Copiar>} />
      <AvisoAtraso />
      <Tarjeta cabecera={<Chips valor={act} onCambio={setAct} opciones={[["cae", "Disminuyen", n("cae")], ["crece", "Crecen", n("crece")], ["estable", "Estables", n("estable")], ["todos", "Todos"]]} />}>
        <Tabla clave={idFila} filas={lista} cols={[
          { t: "Cliente", v: (f) => <Nombre c={f.c} /> }, { t: "Ciudad", v: (f) => <span className="text-xs text-muted">{f.c.ciudad}</span> },
          { t: ms.length ? `${nomMes(ms[0]!)} → ${nomMes(ms.at(-1)!)}` : "Meses", v: (f) => <Chispa serie={f.te.serie} /> },
          { t: ms.length > 1 ? nomMes(ms.at(-2)!) : "Anterior", n: true, v: (f) => fmt(f.te.ant) }, { t: ms.length ? nomMes(ms.at(-1)!) : "Último", n: true, v: (f) => fmt(f.te.ult) },
          { t: "Mes contra mes", n: true, v: (f) => <Cambio v={f.te.varMes} /> }, { t: "3 meses contra 3", n: true, v: (f) => <Cambio v={f.te.varTrim} /> },
          { t: "Bonificación", v: (f) => <Pill ev={f.ev} /> },
        ]} />
      </Tarjeta>
    </>
  );
}

/* ---------- clientes y guías ---------- */
const aNumero = (t: string) => { const v = Number(t.trim().replace(/[.\s]/g, "").replace(",", ".")); return t.trim() === "" || Number.isNaN(v) || v < 0 ? null : Math.round(v); };
function ClientesGuias() {
  const { filas, clientes, guardar, avisar, hoy } = useFide();
  const [q, setQ] = useState("");
  const [captura, setCaptura] = useState<string | null>(null); // mes que se está cargando ("2026-09")
  const [cifras, setCifras] = useState<Record<string, string>>({});
  const [ocupado, setOcupado] = useState(false);
  const ms = clientes.meses, ult = ms.slice(-6), b = q.toLowerCase();
  const lista = filas.filter((x) => !b || `${x.c.cliente} ${x.c.id} ${x.c.ciudad}`.toLowerCase().includes(b)).sort((a, z) => a.c.cliente.localeCompare(z.c.cliente, "es"));

  async function guardarMes() {
    const mes = (captura ?? "").trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) { avisar("Escribe el mes así: 2026-09"); return; }
    let n = 0;
    const nuevas = clientes.filas.map((c) => {
      const v = aNumero(cifras[c.id] ?? "");
      if (v === null) return c;
      n++;
      return { ...c, guias: { ...c.guias, [mes]: v } };
    });
    if (!n) { avisar("No escribiste ninguna cifra"); return; }
    setOcupado(true);
    const ok = await guardar("clientes", { meses: ms.includes(mes) ? ms : [...ms, mes].sort(), filas: nuevas });
    setOcupado(false);
    if (ok) { setCaptura(null); setCifras({}); avisar(`Guardadas ${n} cifras de ${nomMesLargo(mes)}`); }
  }

  return (
    <>
      <Cabecera titulo="👥 Clientes y guías" sub="Tu base completa. Haz clic en un cliente para editarlo. Para cargar un mes nuevo, usa “Cargar guías de un mes”."
        extra={<div className="flex flex-wrap gap-2">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente, ID o ciudad" aria-label="Buscar cliente" className={CAMPO} />
          <button className={captura === null ? "btn-primary px-3 py-1.5 text-sm" : BOTON} onClick={() => { setCifras({}); setCaptura(captura === null ? siguienteMes(ms, hoy) : null); }}>
            {captura === null ? "Cargar guías de un mes" : "Cancelar carga"}
          </button>
        </div>} />
      {captura !== null ? (
        <Tarjeta titulo="Guías por cliente" cabecera={<div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted">Mes (año-mes): <input value={captura} onChange={(e) => setCaptura(e.target.value)} size={8} className={CAMPO} /></label>
          <button disabled={ocupado} onClick={guardarMes} className="btn-primary px-3 py-1.5 text-sm disabled:opacity-50">Guardar el mes</button>
        </div>}>
          <p className="px-4 pt-3 text-xs text-muted">Escribe las guías de cada cliente en ese mes y guarda. Puedes dejar en blanco los que no tengas; si el mes ya existía, solo se cambian los que escribas.</p>
          <Tabla clave={idFila} filas={lista} cols={[
            { t: "ID", v: (f) => <span className="text-xs text-muted">{f.c.id}</span> }, { t: "Cliente", v: (f) => f.c.cliente },
            { t: ms.length ? nomMes(ms.at(-1)!) : "Último", n: true, v: (f) => fmt(ms.length ? f.c.guias[ms.at(-1)!] : null) },
            { t: "Guías del mes", n: true, v: (f) => <input inputMode="numeric" aria-label={`Guías de ${f.c.cliente}`} value={cifras[f.c.id] ?? ""} onChange={(e) => setCifras({ ...cifras, [f.c.id]: e.target.value })} className={`${CAMPO} w-24 text-right`} /> },
          ]} />
        </Tarjeta>
      ) : (
        <Tarjeta>
          <Tabla clave={idFila} filas={lista} cols={[
            { t: "ID", v: (f) => <span className="text-xs text-muted">{f.c.id}</span> }, { t: "Cliente", v: (f) => <Nombre c={f.c} /> }, { t: "Plan", v: (f) => <span className="text-xs text-muted">{f.c.plan}</span> },
            { t: "País · ciudad", v: (f) => <span className="text-xs text-muted">{[f.c.pais, f.c.ciudad].filter(Boolean).join(" · ")}</span> }, { t: "Contacto", v: (f) => <span className="text-xs text-muted">{f.c.contacto}</span> },
            ...ult.map((me): Col<Fila> => ({ t: nomMes(me), n: true, v: (f) => fmt(f.c.guias[me]) })),
            { t: "Asignada", n: true, v: (f) => pct(f.c.asignada) }, { t: "Estado", v: (f) => <Pill ev={f.ev} /> },
          ]} />
        </Tarjeta>
      )}
    </>
  );
}

function Ficha({ c, onCerrar }: { c: Cliente; onCerrar: () => void }) {
  const { clientes, reglas, guardar, avisar } = useFide();
  const ms = clientes.meses, ev = evaluar(c, ms, reglas);
  const [asignada, setAsignada] = useState(c.asignada === null || c.asignada === undefined ? "" : String(c.asignada));
  const [vitalicio, setVitalicio] = useState(c.vitalicio);
  const [nuevo, setNuevo] = useState(c.nuevo);
  const [contacto, setContacto] = useState(c.contacto || "");
  const [nota, setNota] = useState(c.nota || "");
  const [guias, setGuias] = useState<Record<string, string>>(Object.fromEntries(ms.map((m) => [m, typeof c.guias[m] === "number" ? String(c.guias[m]) : ""])));
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onCerrar(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onCerrar]);

  async function guardarFicha() {
    const g: Record<string, number> = {};
    for (const m of ms) { const v = aNumero(guias[m] ?? ""); if (v !== null) g[m] = v; }
    const nueva: Cliente = { ...c, asignada: asignada === "" ? null : Number(asignada), vitalicio, nuevo, contacto: contacto.trim(), nota: nota.trim(), guias: g };
    setOcupado(true);
    const ok = await guardar("clientes", { meses: ms, filas: clientes.filas.map((x) => x.id === c.id ? nueva : x) });
    setOcupado(false);
    if (ok) { avisar("Cliente guardado"); onCerrar(); }
  }
  const campo = "grid gap-1 text-xs text-muted";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3" onClick={onCerrar}>
      <div role="dialog" aria-modal="true" aria-label={c.cliente} onClick={(e) => e.stopPropagation()} className="card max-h-[90vh] w-full max-w-2xl space-y-3 overflow-y-auto p-5">
        <div>
          <h2 className="font-display text-lg font-semibold">{c.cliente}</h2>
          <div className="text-xs text-muted">{[`ID ${c.id}`, c.plan, c.pais, c.ciudad].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="text-xs text-muted"><Pill ev={ev} /> Promedio {fmt(ev.prom)} guías/mes · corresponde {pct(ev.corresponde)}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={campo}>Bonificación asignada en Effi
            <select value={asignada} onChange={(e) => setAsignada(e.target.value)} className={CAMPO}>
              <option value="">Sin registrar</option>
              {NIVELES.map((n) => <option key={n} value={String(n)}>{pct(n)}</option>)}
            </select>
          </label>
          <label className={campo}>Contacto<input value={contacto} onChange={(e) => setContacto(e.target.value)} className={CAMPO} /></label>
          <label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={vitalicio} onChange={(e) => setVitalicio(e.target.checked)} /> Bonificación vitalicia</label>
          <label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={nuevo} onChange={(e) => setNuevo(e.target.checked)} /> Cliente nuevo (primeros 90 días)</label>
        </div>
        <div>
          <div className="mb-1.5 text-xs text-muted">Guías por mes</div>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {ms.map((m) => <label key={m} className={campo}>{nomMes(m)}<input inputMode="numeric" value={guias[m] ?? ""} onChange={(e) => setGuias({ ...guias, [m]: e.target.value })} className={`${CAMPO} text-right`} /></label>)}
          </div>
        </div>
        <label className={campo}>Nota<textarea rows={2} value={nota} onChange={(e) => setNota(e.target.value)} className={CAMPO} /></label>
        <div className="flex justify-end gap-2">
          <button onClick={onCerrar} className={BOTON}>Cerrar</button>
          <button disabled={ocupado} onClick={guardarFicha} className="btn-primary px-4 py-1.5 text-sm disabled:opacity-50">Guardar</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- reglas y carga del Excel ---------- */
function ReglasDatos() {
  const { reglas, guardar, avisar } = useFide();
  const paises = Object.keys(reglas.tramos);
  const [tramos, setTramos] = useState<Record<string, string[]>>(Object.fromEntries(paises.map((p) => [p, reglas.tramos[p]!.map(String)])));
  const [minima, setMinima] = useState(String(Math.round(reglas.minima * 100)));
  const [ventana, setVentana] = useState(String(reglas.ventana));
  const [umbral, setUmbral] = useState(String(reglas.umbralTendencia));
  const [cerca, setCerca] = useState(String(reglas.cerca));
  const [ocupado, setOcupado] = useState(false);
  async function guardarReglas() {
    const min = Number(minima) / 100;
    const nuevas: Reglas = {
      tramos: Object.fromEntries(paises.map((p) => [p, tramos[p]!.map((v) => Math.max(0, Number(v) || 0))])),
      minima: NIVELES.includes(min) ? min : 0.15,
      ventana: Math.min(12, Math.max(1, Math.round(Number(ventana) || 6))),
      umbralTendencia: Math.max(1, Number(umbral) || 15),
      cerca: Math.min(100, Math.max(50, Number(cerca) || 90)),
    };
    setOcupado(true);
    const ok = await guardar("reglas", nuevas);
    setOcupado(false);
    if (ok) avisar("Reglas guardadas");
  }
  const num = (v: string, on: (v: string) => void, etiqueta: string) => <input type="number" min={0} value={v} aria-label={etiqueta} onChange={(e) => on(e.target.value)} className={`${CAMPO} w-24 text-right`} />;
  const ajuste = (t: string, v: string, on: (v: string) => void) => <label className="grid gap-1 text-xs text-muted">{t}{num(v, on, t)}</label>;
  return (
    <>
      <Cabecera titulo="📐 Reglas y datos" sub="Así se calcula todo. Cambia un valor y guarda; se aplica de inmediato a las demás vistas." />
      <Tarjeta titulo="Guías mínimas por mes para cada bonificación">
        <Tabla clave={(p) => p} filas={paises} cols={[
          { t: "País", v: (p) => p },
          ...NIVELES.map((n, i): Col<string> => ({ t: `Desde ${pct(n)}`, n: true, v: (p) => num(tramos[p]![i]!, (v) => setTramos({ ...tramos, [p]: tramos[p]!.map((x, j) => j === i ? v : x) }), `${p}, desde ${pct(n)}`) })),
        ]} />
        <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-2 lg:grid-cols-4">
          {ajuste("Bonificación mínima (%)", minima, setMinima)}
          {ajuste("Meses para el promedio", ventana, setVentana)}
          {ajuste("Cambio que cuenta como caída o crecimiento (%)", umbral, setUmbral)}
          {ajuste("Avisar “cerca de subir” desde (% del siguiente nivel)", cerca, setCerca)}
        </div>
        <div className="px-4 pb-4"><button disabled={ocupado} onClick={guardarReglas} className="btn-primary px-4 py-1.5 text-sm disabled:opacity-50">Guardar reglas</button></div>
      </Tarjeta>
      <Tarjeta titulo="Reemplazar todo con un Excel nuevo">
        <div className="space-y-3 p-4 text-sm">
          <p className="text-muted">Usa el formato de tu archivo de fidelizados (hoja de clientes con una columna por mes, “CLIENTES ACTUALIZADOS” y la hoja de cumpleaños). Reemplaza clientes, guías y cumpleaños; conserva las reglas y los felicitados.</p>
          <SubirExcel />
        </div>
      </Tarjeta>
    </>
  );
}

function SubirExcel() {
  const { guardar, avisar, hoy } = useFide();
  const [anio, setAnio] = useState(String(hoy.getFullYear()));
  const [leido, setLeido] = useState<{ clientes: Clientes; cumples: Cumples } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function leer(f: File | undefined) {
    setLeido(null); setError(null);
    if (!f) return;
    try {
      const hojas = (await readXlsxFile(f)) as unknown as Hoja[];
      setLeido(leerExcel(hojas, Number(anio) || hoy.getFullYear()));
    } catch (e) { setError(`No pude leer ese archivo: ${e instanceof Error ? e.message : "formato no reconocido"}`); }
  }
  async function reemplazar() {
    if (!leido) return;
    setOcupado(true);
    const ok = (await guardar("clientes", leido.clientes)) && (await guardar("cumples", leido.cumples));
    setOcupado(false);
    if (ok) { setLeido(null); avisar("Datos cargados"); }
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs text-muted">Año de los meses: <input type="number" value={anio} onChange={(e) => setAnio(e.target.value)} className={`${CAMPO} w-24`} /></label>
        <input type="file" accept=".xlsx" aria-label="Archivo de Excel de fidelizados" onChange={(e) => leer(e.target.files?.[0])} className="text-sm" />
      </div>
      {error && <p className="text-sm text-red">{error}</p>}
      {leido && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          Encontré {leido.clientes.filas.length} clientes, {leido.clientes.meses.length} meses de guías y {leido.cumples.filas.length} cumpleaños.
          <button disabled={ocupado} onClick={reemplazar} className="btn-primary px-3 py-1.5 text-sm disabled:opacity-50">Guardar estos datos</button>
        </p>
      )}
    </div>
  );
}
