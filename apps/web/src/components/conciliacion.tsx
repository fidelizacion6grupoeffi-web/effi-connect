"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { descargarXlsx } from "@/lib/xlsx";
import { POR_COBRAR, SIN_ESTADO, SIN_FILTROS, SIN_TRANSPORTADORA, filasExcel, TEXTO_CONC, conMarcas, esConciliada, agrupar, conciliar, dinero, enGrupo, filtrar, filtrosActivos, opciones, ordenar, textoWallet, tipoVenta, type Fila, type Filtros, type Ingreso, type Orden, type Venta } from "@/lib/conciliacion";

// 🏦 Conciliación por medio de pago. Todo sale de Effi en vivo (función `conciliacion`): ventas con su guía, con qué
// medio se pagaron y qué comprobante de ingreso las abona. En "Contra entrega / por cobrar" se crean los comprobantes.

type Catalogos = { medios: { id: string; nombre: string; efectivo: boolean; banco: boolean }[]; cajas: { sucursal: string; id: string; nombre: string }[]; cuentas: { id: string; nombre: string }[]; avisos: string[] };
type Resultado = { t: number; sucursal: string; id: string; ok: boolean; mensaje: string; comprobante?: string | null; valor?: number };
type Datos = { ventas: Venta[]; ingresos: Ingreso[]; avisos: string[] };

const CAMPO = "rounded-lg border border-line bg-panel px-2.5 py-1.5 text-sm outline-none focus:border-blue min-w-0";
const BOTON = "inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-semibold hover:border-blue disabled:opacity-50";
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function llamar<T>(cuerpo: Record<string, unknown>): Promise<T & { ok: boolean; mensaje?: string }> {
  const { data } = await createClient().auth.getSession();
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/conciliacion`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, Authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: JSON.stringify(cuerpo),
  });
  const j = await res.json().catch(() => ({ ok: false, mensaje: `El servidor respondió ${res.status}` }));
  return res.ok ? j : { ...j, ok: false, mensaje: j.mensaje ?? `El servidor respondió ${res.status}` };
}

export function Conciliacion({ cuentas }: { cuentas: { slug: string; nombre: string }[] }) {
  const [cuenta, setCuenta] = useState(cuentas[0]?.slug ?? "");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [datos, setDatos] = useState<Datos | null>(null);
  const [cat, setCat] = useState<Catalogos | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [grupo, setGrupo] = useState("");
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [resultados, setResultados] = useState<Record<string, Resultado>>({});
  // Fechas del navegador de quien mira: últimos 30 días.
  useEffect(() => { const h = new Date(); setHasta(iso(h)); setDesde(iso(new Date(h.getTime() - 30 * 864e5))); }, []);

  const [filtros, setFiltros] = useState<Filtros>(SIN_FILTROS);
  const [orden, setOrden] = useState<Orden>("fecha");
  // Todo lo consultado → lo que pasa los filtros → totales por medio de pago → el medio elegido ("" = todos).
  // Ventas que el usuario ya pasó a conciliados (se guardan en la base del panel, por cuenta).
  const [conciliadas, setConciliadas] = useState<Set<string>>(new Set());
  const [moviendo, setMoviendo] = useState(false);
  const filas = useMemo(() => conMarcas(conciliar(datos?.ventas ?? [], datos?.ingresos ?? []).filas, conciliadas), [datos, conciliadas]);

  async function mover(ventas: Fila[], si: boolean) {
    if (!ventas.length) return;
    setMoviendo(true); setError(null);
    const { error } = await createClient().rpc("conc_marcar", { p_cuenta: cuenta, p_ventas: ventas.map((f) => ({ t: f.t, sucursal: Number(f.sucursal), id: Number(f.id) })), p_conciliada: si });
    setMoviendo(false);
    if (error) { setError(`No se pudo guardar: ${error.message}`); return; }
    setConciliadas((antes) => { const n = new Set(antes); for (const f of ventas) { if (si) n.add(f.clave); else n.delete(f.clave); } return n; });
    setMarcadas((m) => { const n = new Set(m); for (const f of ventas) n.delete(f.clave); return n; });
  }
  const filtradas = useMemo(() => filtrar(filas, filtros), [filas, filtros]);
  const grupos = useMemo(() => agrupar(filtradas), [filtradas]);
  const lista = useMemo(() => ordenar(grupo ? filtradas.filter((f) => enGrupo(f, grupo)) : filtradas, orden), [filtradas, grupo, orden]);
  const divisa = filas[0]?.divisa ?? "COP";

  async function consultar() {
    if (!cuenta) return;
    setCargando(true); setError(null); setResultados({});
    const [r, c, m] = await Promise.all([
      llamar<Datos>({ accion: "consultar", cuenta, desde, hasta }),
      cat ? Promise.resolve(null) : llamar<Catalogos>({ accion: "catalogos", cuenta }),
      createClient().from("conc_conciliadas").select("t_trans,sucursal,id_trans").eq("cuenta", cuenta),
    ]);
    setCargando(false);
    if (!r.ok) { setError(r.mensaje ?? "No se pudo consultar Effi."); return; }
    if (c?.ok) setCat(c);
    setConciliadas(new Set((m.data ?? []).map((x) => `${x.t_trans}-${x.sucursal}-${x.id_trans}`)));
    setDatos(r);
    setFiltros((f) => ({ ...SIN_FILTROS, conc: f.conc }));
    setMarcadas(new Set());
    setGrupo(""); // todas las ventas; las tarjetas de abajo acotan por medio de pago
  }

  if (!cuentas.length) {
    return (<><Cabecera /><p className="card p-4 text-sm">No hay ninguna cuenta de Effi conectada y activa. Conéctala en Configuración.</p></>);
  }
  return (
    <>
      <Cabecera />
      <section className="card mb-4 flex flex-wrap items-end gap-3 p-4">
        <label className="grid gap-1 text-xs text-muted">Cuenta de Effi
          <select value={cuenta} onChange={(e) => { setCuenta(e.target.value); setDatos(null); setCat(null); }} className={CAMPO}>
            {cuentas.map((c) => <option key={c.slug} value={c.slug}>{c.nombre}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted">Ventas desde<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className={CAMPO} /></label>
        <label className="grid gap-1 text-xs text-muted">hasta<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className={CAMPO} /></label>
        <button onClick={consultar} disabled={cargando || !desde || !hasta} className="btn-primary px-4 py-1.5 text-sm disabled:opacity-50">{cargando ? "Consultando Effi…" : "Consultar"}</button>
        {cargando && <span className="text-xs text-muted">Puede tardar hasta un minuto si hay muchas ventas.</span>}
      </section>
      {error && <p className="card mb-4 border-l-4 border-l-red p-3 text-sm">{error}</p>}
      {[...(datos?.avisos ?? []), ...(cat?.avisos ?? [])].map((a) => <p key={a} className="card mb-4 border-l-4 border-l-amber p-3 text-sm">{a}</p>)}

      {datos && !filas.length && <p className="card p-4 text-sm text-muted">No hay ventas en ese periodo.</p>}
      {datos && filas.length > 0 && (
        <>
          <Pestanas filas={filas} valor={filtros.conc} divisa={divisa} onCambio={(conc) => setFiltros({ ...filtros, conc })} />
          <FiltrosVentas filas={filas} filtros={filtros} onCambio={setFiltros} orden={orden} onOrden={setOrden} n={filtradas.length} divisa={divisa}
            descargar={() => descargarXlsx(`conciliacion-${cuenta}-${desde}-a-${hasta}`, filasExcel(lista), "Conciliación")}
            copiar={() => lista.map((f) => [f.fecha, f.marcada ? "Conciliada" : "Sin conciliar", TEXTO_CONC[f.conc], `${tipoVenta(f.t)} ${f.numero}`, f.cliente, f.guia ?? "", f.transportadora ?? "", f.estado_guia ?? "", textoWallet(f), Math.round(f.total), Math.round(f.pdte), f.partes.map((p) => p.nombre).join(" + "), f.comprobantes.map((x) => x.numero).join(" ")].join("\t")).join("\n")} />
          <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {filtradas.length > 0 && (
              <button onClick={() => setGrupo("")} aria-pressed={grupo === ""} className={`card p-4 text-left ${grupo === "" ? "border-blue ring-1 ring-blue" : ""}`}>
                <span className="text-xs text-muted">Todos los medios de pago</span>
                <b className="num mt-1 block font-display text-2xl font-extrabold">{dinero(filtradas.reduce((a, f) => a + f.total, 0), divisa)}</b>
                <span className="mt-1 block text-xs text-muted">{filtradas.length} {filtradas.length === 1 ? "venta" : "ventas"} · {filtradas.filter((f) => f.tiene_guia).length} con guía</span>
                <span className="block text-xs text-muted">{filtradas.filter((f) => f.comprobantes.length).length} con comprobante de ingreso</span>
              </button>
            )}
            {grupos.map((g) => (
              <button key={g.clave} onClick={() => setGrupo(g.clave)} aria-pressed={grupo === g.clave}
                className={`card p-4 text-left ${grupo === g.clave ? "border-blue ring-1 ring-blue" : ""} ${g.clave === POR_COBRAR ? "border-l-4 border-l-amber" : ""}`}>
                <span className="text-xs text-muted">{g.nombre}</span>
                <b className="num mt-1 block font-display text-2xl font-extrabold">{dinero(g.valor, divisa)}</b>
                <span className="mt-1 block text-xs text-muted">{g.ventas} {g.ventas === 1 ? "venta" : "ventas"} · {g.conGuia} con guía, {g.sinGuia} sin guía</span>
                <span className="block text-xs text-muted">{g.conComprobante} con comprobante de ingreso, {g.sinComprobante} sin comprobante</span>
              </button>
            ))}
          </div>
          {grupo === POR_COBRAR && cat && (
            <Crear cuenta={cuenta} cat={cat} divisa={divisa} filas={lista.filter((f) => marcadas.has(f.clave) && !resultados[f.clave]?.ok)}
              onResultados={(rs) => setResultados((antes) => ({ ...antes, ...Object.fromEntries(rs.map((r) => [`${r.t}-${r.sucursal}-${r.id}`, r])) }))} />
          )}
          <BarraConciliar lista={lista} marcadas={marcadas} ocupado={moviendo} onMover={mover}
            onSugeridas={() => setMarcadas(new Set(lista.filter((f) => f.sugerida && !f.marcada).map((f) => f.clave)))} />
          <section className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="tabla w-full num">
                <thead><tr>
                  {<th><input type="checkbox" aria-label="Marcar todas" checked={lista.length > 0 && lista.every((f) => marcadas.has(f.clave))}
                    onChange={(e) => setMarcadas(e.target.checked ? new Set(lista.map((f) => f.clave)) : new Set())} /></th>}
                  <th></th><th>Fecha</th><th>Pago en Effi</th><th>Venta</th><th>Cliente</th><th>Guía</th><th>Transportadora</th><th>Estado de la guía</th><th>Liquidada en wallet</th><th className="!text-right">Total</th>
                  <th className="!text-right">{grupo === POR_COBRAR ? "Por cobrar" : grupo ? "Por este medio" : "Medio de pago"}</th><th>Comprobante de ingreso</th>
                </tr>
                <FiltrosColumnas filas={filas} filtros={filtros} onCambio={setFiltros} grupo={grupo} onGrupo={setGrupo} grupos={grupos} />
                </thead>
                <tbody>
                  {!lista.length && <tr><td colSpan={13} className="py-6 text-center text-sm text-muted">Ninguna venta cumple esos filtros.</td></tr>}
                  {lista.map((f) => <FilaVenta key={f.clave} f={f} grupo={grupo} res={resultados[f.clave]} marcada={marcadas.has(f.clave)} ocupado={moviendo} onMover={(si) => mover([f], si)}
                    onMarcar={(si) => setMarcadas((m) => { const n = new Set(m); if (si) n.add(f.clave); else n.delete(f.clave); return n; })} />)}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}

// Acciones sobre las ventas marcadas con la casilla: pasarlas a conciliados o devolverlas.
function BarraConciliar({ lista, marcadas, ocupado, onMover, onSugeridas }: { lista: Fila[]; marcadas: Set<string>; ocupado: boolean; onMover: (v: Fila[], si: boolean) => void; onSugeridas: () => void }) {
  const sel = lista.filter((f) => marcadas.has(f.clave));
  const porConciliar = sel.filter((f) => !f.marcada), porDevolver = sel.filter((f) => f.marcada);
  return (
    <div className="card mb-4 flex flex-wrap items-center gap-2 p-3 text-sm">
      <span className="text-xs text-muted">{sel.length ? `${sel.length} ${sel.length === 1 ? "venta marcada" : "ventas marcadas"}` : "Marca ventas con la casilla, o usa el botón de cada fila."}</span>
      <button disabled={ocupado || !porConciliar.length} onClick={() => onMover(porConciliar, true)} className="btn-primary px-3 py-1.5 text-sm disabled:opacity-50">Conciliar{porConciliar.length ? ` ${porConciliar.length}` : ""}</button>
      <button disabled={ocupado || !porDevolver.length} onClick={() => onMover(porDevolver, false)} className={BOTON}>Devolver a sin conciliar{porDevolver.length ? ` ${porDevolver.length}` : ""}</button>
      <button onClick={onSugeridas} className={BOTON}>Marcar las de guía entregada con saldo</button>
    </div>
  );
}

// Las dos listas de control: lo que falta por conciliar y lo que ya está conciliado.
function Pestanas({ filas, valor, divisa, onCambio }: { filas: Fila[]; valor: Filtros["conc"]; divisa: string; onCambio: (v: Filtros["conc"]) => void }) {
  const si = filas.filter(esConciliada), no = filas.filter((f) => !esConciliada(f));
  const suma = (xs: Fila[]) => xs.reduce((a, f) => a + f.total, 0);
  const parciales = no.filter((f) => f.conc === "parcial").length;
  const boton = (id: Filtros["conc"], titulo: string, xs: Fila[], detalle: string, borde: string) => (
    <button onClick={() => onCambio(id)} aria-pressed={valor === id} className={`card border-l-4 p-4 text-left ${borde} ${valor === id ? "ring-2 ring-blue" : ""}`}>
      <span className="font-display text-base font-semibold">{titulo}</span>
      <b className="num mt-1 block font-display text-2xl font-extrabold">{xs.length} {xs.length === 1 ? "venta" : "ventas"} · {dinero(suma(xs), divisa)}</b>
      <span className="mt-1 block text-xs text-muted">{detalle}</span>
    </button>
  );
  return (
    <div className="mb-4 grid gap-3 lg:grid-cols-3">
      {boton("no", "Sin conciliar", no, `Lo que te falta revisar. ${no.filter((f) => f.conc === "conciliada").length} ya tienen el pago identificado en Effi${parciales ? `, ${parciales} con abono parcial` : ""}. Por cobrar: ${dinero(no.reduce((a, f) => a + f.pdte, 0), divisa)}`, "border-l-red")}
      {boton("si", "Conciliados", si, "Las ventas que pasaste con el botón Conciliar. Puedes devolverlas.", "border-l-green")}
      {boton("", "Todo", filas, "Las dos listas juntas", "border-l-blue")}
    </div>
  );
}

function FiltrosVentas({ filas, filtros, onCambio, orden, onOrden, n, divisa, copiar, descargar }: {
  filas: Fila[]; filtros: Filtros; onCambio: (f: Filtros) => void; orden: Orden; onOrden: (o: Orden) => void; n: number; divisa: string; copiar: () => string; descargar: () => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const activos = filtrosActivos(filtros);
  const poner = <K extends keyof Filtros>(k: K, v: Filtros[K]) => onCambio({ ...filtros, [k]: v });
  const estados = useMemo(() => [...opciones(filas, (f) => f.estado_guia), ...(filas.some((f) => !f.estado_guia) ? [SIN_ESTADO] : [])], [filas]);
  const listas = useMemo(() => ({
    forma: opciones(filas, (f) => f.forma), sucursal: opciones(filas, (f) => f.sucursal_nombre), ciudad: opciones(filas, (f) => f.ciudad), vendedor: opciones(filas, (f) => f.vendedor),
  }), [filas]);
  const campo = "grid gap-1 text-xs text-muted";
  const lista = (t: string, k: "forma" | "sucursal" | "ciudad" | "vendedor") => listas[k].length > 1 && (
    <label className={campo}>{t}
      <select value={filtros[k]} onChange={(e) => poner(k, e.target.value)} className={CAMPO}>
        <option value="">Todas</option>
        {listas[k].map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
  return (
    <section className="card mb-4">
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button onClick={() => setAbierto(!abierto)} aria-expanded={abierto} className="font-display text-base font-semibold">
          Más filtros{activos ? ` · ${activos} ${activos === 1 ? "activo" : "activos"}` : ""} <span className="text-xs font-normal text-muted">{abierto ? "ocultar" : "mostrar"}</span>
        </button>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>{n} de {filas.length} ventas</span>
          <label className="flex items-center gap-1.5">Ordenar por
            <select value={orden} onChange={(e) => onOrden(e.target.value as Orden)} className={CAMPO}>
              <option value="fecha">Fecha</option><option value="total">Total</option><option value="pdte">Saldo por cobrar</option><option value="cliente">Cliente</option><option value="estado">Estado de la guía</option>
            </select>
          </label>
          <button className={BOTON} onClick={descargar}>Descargar Excel</button>
          <button className={BOTON} onClick={() => navigator.clipboard.writeText(copiar()).then(() => { setCopiado(true); setTimeout(() => setCopiado(false), 2000); }, () => {})}>{copiado ? "Copiada" : "Copiar la lista"}</button>
          {activos > 0 && <button className={BOTON} onClick={() => onCambio({ ...SIN_FILTROS, conc: filtros.conc })}>Limpiar filtros</button>}
        </div>
      </header>
      {abierto && (
        <div className="space-y-3 border-t border-line p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
            <label className={`${campo} sm:col-span-2`}>Buscar
              <input type="search" value={filtros.q} onChange={(e) => poner("q", e.target.value)} placeholder="Cliente, número de venta, guía o comprobante" className={CAMPO} />
            </label>
            <label className={campo}>Tipo de venta
              <select value={filtros.tipo} onChange={(e) => poner("tipo", e.target.value as Filtros["tipo"])} className={CAMPO}>
                <option value="">Todas</option><option value="4">Remisiones</option><option value="1">Facturas</option>
              </select>
            </label>
            <label className={campo}>Guía
              <select value={filtros.guia} onChange={(e) => poner("guia", e.target.value as Filtros["guia"])} className={CAMPO}>
                <option value="">Con y sin guía</option><option value="con">Con guía</option><option value="sin">Sin guía</option>
              </select>
            </label>
            <label className={campo}>Comprobante de ingreso
              <select value={filtros.comprobante} onChange={(e) => poner("comprobante", e.target.value as Filtros["comprobante"])} className={CAMPO}>
                <option value="">Todos</option><option value="con">Con comprobante</option><option value="sin">Sin comprobante</option><option value="individual">Comprobante individual</option><option value="agrupado">Comprobante agrupado</option>
              </select>
            </label>
            <label className={campo}>Pago en Effi
              <select value={filtros.pago} onChange={(e) => poner("pago", e.target.value as Filtros["pago"])} className={CAMPO}>
                <option value="">Todos</option><option value="conciliada">Pago identificado</option><option value="parcial">Abono parcial</option><option value="pendiente">Sin pago</option>
              </select>
            </label>
            <label className={campo}>Saldo
              <select value={filtros.saldo} onChange={(e) => poner("saldo", e.target.value as Filtros["saldo"])} className={CAMPO}>
                <option value="">Todos</option><option value="con">Con saldo por cobrar</option><option value="sin">Pagadas (sin saldo)</option>
              </select>
            </label>
            <label className={campo}>Liquidación en wallet
              <select value={filtros.wallet} onChange={(e) => poner("wallet", e.target.value as Filtros["wallet"])} className={CAMPO}>
                <option value="">Todas</option><option value="si">Liquidada en wallet</option><option value="no">Sin liquidar</option><option value="na">No pasa por la wallet</option>
              </select>
            </label>
            {lista("Forma de pago", "forma")}
            {lista("Sucursal", "sucursal")}
            {lista("Ciudad del cliente", "ciudad")}
            {lista("Vendedor", "vendedor")}
            <label className={campo}>Fecha desde<input type="date" value={filtros.desde} onChange={(e) => poner("desde", e.target.value)} className={CAMPO} /></label>
            <label className={campo}>Fecha hasta<input type="date" value={filtros.hasta} onChange={(e) => poner("hasta", e.target.value)} className={CAMPO} /></label>
            <label className={campo}>Total desde ({divisa})<input type="number" min={0} value={filtros.min} onChange={(e) => poner("min", e.target.value)} className={CAMPO} /></label>
            <label className={campo}>Total hasta ({divisa})<input type="number" min={0} value={filtros.max} onChange={(e) => poner("max", e.target.value)} className={CAMPO} /></label>
          </div>
          {estados.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs text-muted">Estado de la guía (puedes marcar varios)</div>
              <div className="flex flex-wrap gap-1.5">
                {estados.map((e) => {
                  const on = filtros.estados.includes(e);
                  return (
                    <button key={e} aria-pressed={on} onClick={() => poner("estados", on ? filtros.estados.filter((x) => x !== e) : [...filtros.estados, e])}
                      className={`rounded-full border px-3 py-1 text-xs font-medium ${on ? "border-blue bg-blue text-white" : "border-line bg-panel text-muted hover:text-text"}`}>
                      {e} · {filas.filter((f) => (f.estado_guia ?? SIN_ESTADO) === e).length}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// Filtros en el encabezado de la tabla: uno debajo del título de cada columna.
const MINI = "block w-full min-w-[7rem] rounded-md border border-line bg-panel px-1.5 py-1 text-xs font-normal normal-case tracking-normal text-text outline-none focus:border-blue";
function FiltrosColumnas({ filas, filtros, onCambio, grupo, onGrupo, grupos }: {
  filas: Fila[]; filtros: Filtros; onCambio: (f: Filtros) => void; grupo: string; onGrupo: (g: string) => void; grupos: { clave: string; nombre: string }[];
}) {
  const poner = <K extends keyof Filtros>(k: K, v: Filtros[K]) => onCambio({ ...filtros, [k]: v });
  const estados = useMemo(() => [...opciones(filas, (f) => f.estado_guia), ...(filas.some((f) => !f.estado_guia) ? [SIN_ESTADO] : [])], [filas]);
  const transp = useMemo(() => [...opciones(filas, (f) => f.transportadora), ...(filas.some((f) => !f.transportadora) ? [SIN_TRANSPORTADORA] : [])], [filas]);
  const activos = filtrosActivos(filtros) + (grupo ? 1 : 0);
  return (
    <tr className="align-top">
      <th></th>
      <th>{activos > 0 && <button className="rounded-md border border-line px-1.5 py-1 text-xs font-semibold normal-case tracking-normal text-muted hover:text-text" onClick={() => { onCambio({ ...SIN_FILTROS, conc: filtros.conc }); onGrupo(""); }}>Limpiar</button>}</th>
      <th><div className="grid gap-1">
        <input type="date" aria-label="Fecha desde" title="Fecha desde" value={filtros.desde} onChange={(e) => poner("desde", e.target.value)} className={MINI} />
        <input type="date" aria-label="Fecha hasta" title="Fecha hasta" value={filtros.hasta} onChange={(e) => poner("hasta", e.target.value)} className={`${MINI}`} />
      </div></th>
      <th><div className="grid gap-1">
        <select aria-label="Filtrar por pago en Effi" value={filtros.pago} onChange={(e) => poner("pago", e.target.value as Filtros["pago"])} className={MINI}>
          <option value="">Todos</option><option value="conciliada">Pago identificado</option><option value="parcial">Abono parcial</option><option value="pendiente">Sin pago</option>
        </select>
      </div></th>
      <th><div className="grid gap-1">
        <select aria-label="Filtrar por tipo de venta" value={filtros.tipo} onChange={(e) => poner("tipo", e.target.value as Filtros["tipo"])} className={MINI}>
          <option value="">Todas</option><option value="4">Remisiones</option><option value="1">Facturas</option>
        </select>
        <input type="search" aria-label="Buscar número de venta" placeholder="Número" value={filtros.venta} onChange={(e) => poner("venta", e.target.value)} className={`${MINI}`} />
      </div></th>
      <th><input type="search" aria-label="Buscar cliente" placeholder="Buscar cliente" value={filtros.cliente} onChange={(e) => poner("cliente", e.target.value)} className={`${MINI} min-w-[8rem]`} /></th>
      <th><div className="grid gap-1">
        <select aria-label="Filtrar con o sin guía" value={filtros.guia} onChange={(e) => poner("guia", e.target.value as Filtros["guia"])} className={MINI}>
          <option value="">Todas</option><option value="con">Con guía</option><option value="sin">Sin guía</option>
        </select>
        <input type="search" aria-label="Buscar número de guía" placeholder="Número" value={filtros.guiaq} onChange={(e) => poner("guiaq", e.target.value)} className={`${MINI}`} />
      </div></th>
      <th><div className="grid gap-1">
        <select aria-label="Filtrar por transportadora" value={filtros.transportadora} onChange={(e) => poner("transportadora", e.target.value)} className={MINI}>
          <option value="">Todas</option>{transp.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </div></th>
      <th><div className="grid gap-1">
        <select aria-label="Filtrar por estado de la guía" value={filtros.estados.length === 1 ? filtros.estados[0] : ""} onChange={(e) => poner("estados", e.target.value ? [e.target.value] : [])} className={MINI}>
          <option value="">{filtros.estados.length > 1 ? `${filtros.estados.length} estados` : "Todos"}</option>{estados.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </div></th>
      <th><div className="grid gap-1">
        <select aria-label="Filtrar por liquidación en wallet" value={filtros.wallet} onChange={(e) => poner("wallet", e.target.value as Filtros["wallet"])} className={MINI}>
          <option value="">Todas</option><option value="si">Liquidada</option><option value="no">Sin liquidar</option><option value="na">No pasa por la wallet</option>
        </select>
      </div></th>
      <th><div className="grid gap-1">
        <input type="number" min={0} aria-label="Total desde" placeholder="Desde" value={filtros.min} onChange={(e) => poner("min", e.target.value)} className={MINI} />
        <input type="number" min={0} aria-label="Total hasta" placeholder="Hasta" value={filtros.max} onChange={(e) => poner("max", e.target.value)} className={`${MINI}`} />
      </div></th>
      <th><div className="grid gap-1">
        <select aria-label="Filtrar por medio de pago" value={grupo} onChange={(e) => onGrupo(e.target.value)} className={MINI}>
          <option value="">Todos</option>{grupos.map((g) => <option key={g.clave} value={g.clave}>{g.nombre}</option>)}
        </select>
      </div></th>
      <th><div className="grid gap-1">
        <select aria-label="Filtrar por comprobante de ingreso" value={filtros.comprobante} onChange={(e) => poner("comprobante", e.target.value as Filtros["comprobante"])} className={MINI}>
          <option value="">Todos</option><option value="con">Con comprobante</option><option value="sin">Sin comprobante</option><option value="individual">Individual</option><option value="agrupado">Agrupado</option>
        </select>
      </div></th>
    </tr>
  );
}

function Cabecera() {
  return (
    <div className="pt-8 mb-5">
      <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight">🏦 Conciliación</h1>
      <p className="text-sm text-muted mt-1.5 max-w-[80ch]">Las ventas de Effi por medio de pago, cruzadas con su guía y con el comprobante de ingreso que las abona. En “Contra entrega / por cobrar” puedes crear el comprobante de ingreso de cada venta.</p>
    </div>
  );
}

function FilaVenta({ f, grupo, res, marcada, ocupado, onMarcar, onMover }: { f: Fila; grupo: string; res?: Resultado; marcada: boolean; ocupado: boolean; onMarcar: (si: boolean) => void; onMover: (si: boolean) => void }) {
  const parte = grupo ? enGrupo(f, grupo) : undefined;
  return (
    <tr>
      <td><input type="checkbox" aria-label={`Marcar ${tipoVenta(f.t)} ${f.numero}`} checked={marcada} onChange={(e) => onMarcar(e.target.checked)} /></td>
      <td>
        <button disabled={ocupado} onClick={() => onMover(!f.marcada)}
          className={f.marcada ? "rounded-lg border border-line px-2.5 py-1 text-xs font-semibold text-muted hover:text-text disabled:opacity-50" : "btn-primary px-2.5 py-1 text-xs disabled:opacity-50"}>
          {f.marcada ? "Devolver" : "Conciliar"}
        </button>
      </td>
      <td className="text-xs text-muted">{f.fecha}</td>
      <td><span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${f.conc === "conciliada" ? "bg-green/15 text-green" : f.conc === "parcial" ? "bg-amber/15 text-amber" : "bg-tint/[0.07] text-muted"}`}>{TEXTO_CONC[f.conc]}</span></td>
      <td className="font-semibold">{tipoVenta(f.t)} {f.numero}</td>
      <td>{f.cliente}</td>
      <td>{f.guia ?? <span className="text-muted">{f.tiene_guia ? "sin número" : "sin guía"}</span>}</td>
      <td className="text-xs">{f.transportadora || <span className="text-muted">—</span>}</td>
      <td className="text-xs text-muted">{f.estado_guia ?? "—"}</td>
      <td className="text-xs"><span className={f.liquidada === true ? "font-semibold text-green" : f.liquidada === false ? "font-semibold text-amber" : "text-muted"}>{textoWallet(f)}</span></td>
      <td className="text-right">{dinero(f.total, f.divisa)}</td>
      <td className="text-right font-semibold">{parte ? dinero(parte.valor, f.divisa) : <span className="text-xs font-normal text-muted">{f.partes.map((p) => p.nombre).join(" + ")}</span>}</td>
      <td className="text-xs">
        {res ? <span className={res.ok ? "font-semibold text-green" : "font-semibold text-red"}>{res.mensaje}{res.comprobante ? ` (${res.comprobante})` : ""}</span>
          : f.comprobantes.length ? f.comprobantes.map((c) => (
            <span key={c.numero} className="mr-2 inline-block">{c.numero} · {c.individual ? "individual" : `agrupado con ${c.ventas - 1} más`}</span>
          )) : <span className="text-muted">Sin comprobante</span>}
      </td>
    </tr>
  );
}

function Crear({ cuenta, cat, divisa, filas, onResultados }: { cuenta: string; cat: Catalogos; divisa: string; filas: Fila[]; onResultados: (r: Resultado[]) => void }) {
  const [medio, setMedio] = useState("");
  const [destino, setDestino] = useState(""); // "c-<sucursal>-<id>" caja · "b-<id>" cuenta bancaria
  const [confirmar, setConfirmar] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const m = cat.medios.find((x) => x.id === medio);
  const total = filas.reduce((a, f) => a + f.pdte, 0);
  const listo = filas.length > 0 && !!medio && !!destino;

  async function crear() {
    setConfirmar(false); setError(null);
    const dest = destino.startsWith("c-") ? { sucursal_caja: destino.split("-")[1], caja: destino.split("-")[2] } : { cuenta_banco: destino.slice(2) };
    // De a 20 por llamada: cada comprobante son dos peticiones a Effi y la función tiene tiempo limitado.
    for (let i = 0; i < filas.length; i += 20) {
      setOcupado(`Creando ${Math.min(i + 20, filas.length)} de ${filas.length}…`);
      const r = await llamar<{ resultados: Resultado[] }>({ accion: "crear", cuenta, medio_pago: Number(medio), ...dest, ventas: filas.slice(i, i + 20).map((f) => ({ t: f.t, sucursal: f.sucursal, id: f.id })) });
      if (!r.ok) { setError(r.mensaje ?? "No se pudieron crear los comprobantes."); break; }
      onResultados(r.resultados);
    }
    setOcupado(null);
  }

  return (
    <section className="card mb-4 border-l-4 border-l-amber p-4">
      <h2 className="font-display text-base font-semibold">Comprobante de ingreso automático</h2>
      <p className="mt-1 text-xs text-muted">Crea en Effi un comprobante de ingreso por cada venta marcada con la casilla, por su saldo pendiente. Los comprobantes son reales: quedan en la contabilidad de la cuenta de Effi elegida.</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-muted">Medio de pago con el que entró el dinero
          <select value={medio} onChange={(e) => { setMedio(e.target.value); setDestino(""); }} className={CAMPO}>
            <option value="">Elegir…</option>
            {cat.medios.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted">{m?.banco ? "Cuenta bancaria" : "Caja"}
          <select value={destino} onChange={(e) => setDestino(e.target.value)} disabled={!medio} className={CAMPO}>
            <option value="">Elegir…</option>
            {m?.banco ? cat.cuentas.map((x) => <option key={x.id} value={`b-${x.id}`}>{x.nombre}</option>)
              : cat.cajas.map((x) => <option key={`${x.sucursal}-${x.id}`} value={`c-${x.sucursal}-${x.id}`}>{x.nombre}</option>)}
          </select>
        </label>
        <button disabled={!listo || !!ocupado} onClick={() => setConfirmar(true)} className="btn-primary px-4 py-1.5 text-sm disabled:opacity-50">
          {ocupado ?? `Crear ${filas.length} ${filas.length === 1 ? "comprobante" : "comprobantes"} · ${dinero(total, divisa)}`}
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-red">{error}</p>}
      {confirmar && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3" onClick={() => setConfirmar(false)}>
          <div role="dialog" aria-modal="true" aria-label="Confirmar comprobantes" onClick={(e) => e.stopPropagation()} className="card w-full max-w-md space-y-3 p-5">
            <h3 className="font-display text-lg font-semibold">¿Crear {filas.length} {filas.length === 1 ? "comprobante" : "comprobantes"} de ingreso?</h3>
            <p className="text-sm">Se crearán en Effi por un total de <b>{dinero(total, divisa)}</b>, con medio de pago <b>{m?.nombre}</b>. Cada uno descuenta el saldo pendiente de su venta. Para deshacerlos hay que anularlos en Effi, uno por uno.</p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmar(false)} className={BOTON}>Cancelar</button>
              <button onClick={crear} className="btn-primary px-4 py-1.5 text-sm">Sí, crearlos</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
