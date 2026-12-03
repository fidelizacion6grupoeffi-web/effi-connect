"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { POR_COBRAR, conciliar, dinero, enGrupo, tipoVenta, type Fila, type Ingreso, type Venta } from "@/lib/conciliacion";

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
  const [grupo, setGrupo] = useState(POR_COBRAR);
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [resultados, setResultados] = useState<Record<string, Resultado>>({});
  // Fechas del navegador de quien mira: últimos 30 días.
  useEffect(() => { const h = new Date(); setHasta(iso(h)); setDesde(iso(new Date(h.getTime() - 30 * 864e5))); }, []);

  const { filas, grupos } = useMemo(() => conciliar(datos?.ventas ?? [], datos?.ingresos ?? []), [datos]);
  const lista = filas.filter((f) => enGrupo(f, grupo));
  const divisa = filas[0]?.divisa ?? "COP";

  async function consultar() {
    if (!cuenta) return;
    setCargando(true); setError(null); setResultados({});
    const [r, c] = await Promise.all([
      llamar<Datos>({ accion: "consultar", cuenta, desde, hasta }),
      cat ? Promise.resolve(null) : llamar<Catalogos>({ accion: "catalogos", cuenta }),
    ]);
    setCargando(false);
    if (!r.ok) { setError(r.mensaje ?? "No se pudo consultar Effi."); return; }
    if (c?.ok) setCat(c);
    setDatos(r);
    const nuevo = conciliar(r.ventas, r.ingresos);
    setMarcadas(new Set(nuevo.filas.filter((f) => f.sugerida).map((f) => f.clave)));
    setGrupo(nuevo.grupos.some((g) => g.clave === POR_COBRAR) ? POR_COBRAR : nuevo.grupos[0]?.clave ?? POR_COBRAR);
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
          <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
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
          <section className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="tabla w-full num">
                <thead><tr>
                  {grupo === POR_COBRAR && <th><input type="checkbox" aria-label="Marcar todas" checked={lista.length > 0 && lista.every((f) => marcadas.has(f.clave))}
                    onChange={(e) => setMarcadas(e.target.checked ? new Set(lista.map((f) => f.clave)) : new Set())} /></th>}
                  <th>Fecha</th><th>Venta</th><th>Cliente</th><th>Guía</th><th>Estado de la guía</th><th className="!text-right">Total</th>
                  <th className="!text-right">{grupo === POR_COBRAR ? "Por cobrar" : "Por este medio"}</th><th>Comprobante de ingreso</th>
                </tr></thead>
                <tbody>
                  {lista.map((f) => <FilaVenta key={f.clave} f={f} grupo={grupo} res={resultados[f.clave]} marcada={marcadas.has(f.clave)}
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

function Cabecera() {
  return (
    <div className="pt-8 mb-5">
      <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight">🏦 Conciliación</h1>
      <p className="text-sm text-muted mt-1.5 max-w-[80ch]">Las ventas de Effi por medio de pago, cruzadas con su guía y con el comprobante de ingreso que las abona. En “Contra entrega / por cobrar” puedes crear el comprobante de ingreso de cada venta.</p>
    </div>
  );
}

function FilaVenta({ f, grupo, res, marcada, onMarcar }: { f: Fila; grupo: string; res?: Resultado; marcada: boolean; onMarcar: (si: boolean) => void }) {
  const parte = enGrupo(f, grupo)!;
  return (
    <tr>
      {grupo === POR_COBRAR && <td><input type="checkbox" aria-label={`Marcar ${tipoVenta(f.t)} ${f.numero}`} checked={marcada} disabled={res?.ok} onChange={(e) => onMarcar(e.target.checked)} /></td>}
      <td className="text-xs text-muted">{f.fecha}</td>
      <td className="font-semibold">{tipoVenta(f.t)} {f.numero}</td>
      <td>{f.cliente}</td>
      <td>{f.guia ?? <span className="text-muted">{f.tiene_guia ? "sin número" : "sin guía"}</span>}</td>
      <td className="text-xs text-muted">{f.estado_guia ?? "—"}</td>
      <td className="text-right">{dinero(f.total, f.divisa)}</td>
      <td className="text-right font-semibold">{dinero(parte.valor, f.divisa)}</td>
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
      <p className="mt-1 text-xs text-muted">Crea en Effi un comprobante de ingreso por cada venta marcada, por su saldo pendiente. Vienen marcadas las que tienen la guía entregada. Los comprobantes son reales: quedan en la contabilidad de la cuenta de Effi elegida.</p>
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
