"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { descargarXlsx } from "@/lib/xlsx";
import { ETAPAS, POR_ENVIAR, SIN_ESTADO, SIN_FILTROS, SIN_TRANSPORTADORA, contar, dinero, filasExcel, filtrar, filtrosActivos, nombreEtapa, opciones, preparar, type Etapa, type Fila, type Filtros, type Pago, type Pedido } from "@/lib/pedidos";

// 📦 Pedidos: todo sale de Effi en vivo (función `pedidos`). Aquí solo se mira, se filtra y se descarga.

type Datos = { pedidos: Pedido[]; avisos: string[] };
const CAMPO = "rounded-lg border border-line bg-panel px-2.5 py-1.5 text-sm outline-none focus:border-blue min-w-0";
const BOTON = "inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-semibold hover:border-blue disabled:opacity-50";
const MINI = "block w-full min-w-[7rem] rounded-md border border-line bg-panel px-1.5 py-1 text-xs font-normal normal-case tracking-normal text-text outline-none focus:border-blue";
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const COLOR: Record<Etapa, string> = {
  remisionar: "bg-amber/15 text-amber", guia: "bg-amber/15 text-amber", generada: "bg-blue/15 text-blue-2",
  transito: "bg-blue/15 text-blue-2", novedad: "bg-red/15 text-red", finalizada: "bg-green/15 text-green",
};
const PAGOS: Pago[] = ["Paga al recibir", "Ya pagó", "Pago pendiente en la tienda", "Por definir"];

async function llamar<T>(cuerpo: Record<string, unknown>): Promise<T & { ok: boolean; mensaje?: string }> {
  const { data } = await createClient().auth.getSession();
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/pedidos`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, Authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: JSON.stringify(cuerpo),
  });
  const j = await res.json().catch(() => ({ ok: false, mensaje: `El servidor respondió ${res.status}` }));
  return res.ok ? j : { ...j, ok: false, mensaje: j.mensaje ?? `El servidor respondió ${res.status}` };
}

export function Pedidos({ cuentas }: { cuentas: { slug: string; nombre: string }[] }) {
  const [cuenta, setCuenta] = useState(cuentas[0]?.slug ?? "");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [datos, setDatos] = useState<Datos | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filtros, setFiltros] = useState<Filtros>(SIN_FILTROS);
  const [abierta, setAbierta] = useState<string | null>(null);
  // Fechas del navegador de quien mira: últimos 15 días.
  useEffect(() => { const h = new Date(); setHasta(iso(h)); setDesde(iso(new Date(h.getTime() - 15 * 864e5))); }, []);

  const filas = useMemo(() => preparar(datos?.pedidos ?? []), [datos]);
  const lista = useMemo(() => filtrar(filas, filtros), [filas, filtros]);
  const n = useMemo(() => contar(filas), [filas]);
  const divisa = filas[0]?.divisa ?? "COP";
  const poner = <K extends keyof Filtros>(k: K, v: Filtros[K]) => setFiltros((f) => ({ ...f, [k]: v }));
  const activos = filtrosActivos(filtros);
  const listas = useMemo(() => ({
    estados: [...opciones(filas, (f) => f.estado_guia), ...(filas.some((f) => f.tiene_guia && !f.estado_guia) ? [SIN_ESTADO] : [])],
    transp: [...opciones(filas, (f) => f.transportadora), ...(filas.some((f) => !f.transportadora) ? [SIN_TRANSPORTADORA] : [])],
    canales: opciones(filas, (f) => f.canal),
  }), [filas]);

  async function consultar() {
    if (!cuenta) return;
    setCargando(true); setError(null);
    const r = await llamar<Datos>({ accion: "consultar", cuenta, desde, hasta });
    setCargando(false);
    if (!r.ok) { setError(r.mensaje ?? "No se pudo consultar Effi."); return; }
    setDatos(r);
    setFiltros(SIN_FILTROS);
    setAbierta(null);
  }

  const cabecera = (
    <div className="pt-8 mb-5">
      <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight">📦 Pedidos</h1>
      <p className="text-sm text-muted mt-1.5 max-w-[80ch]">Órdenes de venta, remisiones y guías de Effi en una sola lista: qué falta por enviar y cómo va lo enviado. Solo consulta: desde aquí no se crea nada en Effi.</p>
    </div>
  );
  if (!cuentas.length) return (<>{cabecera}<p className="card p-4 text-sm">No hay ninguna cuenta de Effi conectada y activa. Conéctala en Configuración.</p></>);

  const pestana = (id: Filtros["etapa"], nombre: string, cuantos: number, detalle: string) => (
    <button key={id || "todos"} onClick={() => poner("etapa", id)} aria-pressed={filtros.etapa === id} title={detalle}
      className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm ${filtros.etapa === id ? "border-blue bg-blue/15 text-text font-medium" : "border-line text-muted hover:text-text"}`}>
      {nombre} <span className="num">{cuantos}</span>
    </button>
  );

  return (
    <>
      {cabecera}
      <section className="card mb-4 flex flex-wrap items-end gap-3 p-4">
        <label className="grid gap-1 text-xs text-muted">Cuenta de Effi
          <select value={cuenta} onChange={(e) => { setCuenta(e.target.value); setDatos(null); }} className={CAMPO}>
            {cuentas.map((c) => <option key={c.slug} value={c.slug}>{c.nombre}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted">Pedidos desde<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className={CAMPO} /></label>
        <label className="grid gap-1 text-xs text-muted">hasta<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className={CAMPO} /></label>
        <button onClick={consultar} disabled={cargando || !desde || !hasta} className="btn-primary px-4 py-1.5 text-sm disabled:opacity-50">{cargando ? "Consultando Effi…" : "Consultar"}</button>
        {cargando && <span className="text-xs text-muted">Puede tardar hasta un minuto si hay muchos pedidos.</span>}
      </section>
      {error && <p className="card mb-4 border-l-4 border-l-red p-3 text-sm">{error}</p>}
      {(datos?.avisos ?? []).map((a) => <p key={a} className="card mb-4 border-l-4 border-l-amber p-3 text-sm">{a}</p>)}
      {datos && !filas.length && <p className="card p-4 text-sm text-muted">No hay pedidos en ese periodo.</p>}

      {datos && filas.length > 0 && (
        <>
          <nav className="mb-3 flex gap-2 overflow-x-auto" aria-label="Etapas del pedido">
            {pestana("enviar", "Por enviar", POR_ENVIAR.reduce((a, e) => a + n[e], 0), "Órdenes sin remisión y remisiones sin guía")}
            {ETAPAS.map((e) => pestana(e.id, e.nombre, n[e.id], e.detalle))}
            {pestana("", "Todos", filas.length, "Todos los pedidos del periodo")}
          </nav>
          <section className="card mb-4 flex flex-wrap items-center gap-3 p-3">
            <input type="search" value={filtros.q} onChange={(e) => poner("q", e.target.value)} placeholder="Buscar cliente, teléfono, guía, ciudad o producto" aria-label="Buscar" className={`${CAMPO} w-full sm:w-80`} />
            <span className="text-xs text-muted">Mostrando {lista.length} de {filas.length} · {dinero(lista.reduce((a, f) => a + f.total, 0), divisa)}</span>
            <span className="ml-auto flex flex-wrap gap-2">
              {activos > 0 && <button className={BOTON} onClick={() => setFiltros({ ...SIN_FILTROS, etapa: filtros.etapa })}>Limpiar filtros</button>}
              <button className={BOTON} disabled={!lista.length} onClick={() => descargarXlsx(`pedidos-${cuenta}-${desde}-a-${hasta}`, filasExcel(lista), "Pedidos")}>Descargar Excel</button>
            </span>
          </section>
          <section className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="tabla w-full num">
                <thead>
                  <tr><th>Fecha</th><th>Pedido</th><th>Producto</th><th>Comprador</th><th>Ciudad</th><th>Estado</th><th>Pago</th><th className="!text-right">Total</th><th>Transportadora</th><th>Guía</th></tr>
                  <tr className="align-top">
                    <th><div className="grid gap-1">
                      <input type="date" aria-label="Fecha desde" title="Fecha desde" value={filtros.desde} onChange={(e) => poner("desde", e.target.value)} className={MINI} />
                      <input type="date" aria-label="Fecha hasta" title="Fecha hasta" value={filtros.hasta} onChange={(e) => poner("hasta", e.target.value)} className={MINI} />
                    </div></th>
                    <th><div className="grid gap-1">
                      <input type="search" aria-label="Buscar número de pedido" placeholder="Número" value={filtros.documento} onChange={(e) => poner("documento", e.target.value)} className={MINI} />
                      {listas.canales.length > 0 && (
                        <select aria-label="Filtrar por canal" value={filtros.canal} onChange={(e) => poner("canal", e.target.value)} className={MINI}>
                          <option value="">Todos los canales</option>{listas.canales.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                      )}
                    </div></th>
                    <th><input type="search" aria-label="Buscar producto" placeholder="Buscar producto" value={filtros.producto} onChange={(e) => poner("producto", e.target.value)} className={MINI} /></th>
                    <th><input type="search" aria-label="Buscar comprador" placeholder="Nombre o teléfono" value={filtros.cliente} onChange={(e) => poner("cliente", e.target.value)} className={MINI} /></th>
                    <th><input type="search" aria-label="Buscar ciudad" placeholder="Ciudad o depto." value={filtros.ciudad} onChange={(e) => poner("ciudad", e.target.value)} className={MINI} /></th>
                    <th>
                      <select aria-label="Filtrar por estado de la guía" value={filtros.estado} onChange={(e) => poner("estado", e.target.value)} className={MINI}>
                        <option value="">Todos</option>{listas.estados.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </th>
                    <th>
                      <select aria-label="Filtrar por pago" value={filtros.pago} onChange={(e) => poner("pago", e.target.value as Filtros["pago"])} className={MINI}>
                        <option value="">Todos</option>{PAGOS.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </th>
                    <th><div className="grid gap-1">
                      <input type="number" min={0} aria-label="Total desde" placeholder="Desde" value={filtros.min} onChange={(e) => poner("min", e.target.value)} className={MINI} />
                      <input type="number" min={0} aria-label="Total hasta" placeholder="Hasta" value={filtros.max} onChange={(e) => poner("max", e.target.value)} className={MINI} />
                    </div></th>
                    <th>
                      <select aria-label="Filtrar por transportadora" value={filtros.transportadora} onChange={(e) => poner("transportadora", e.target.value)} className={MINI}>
                        <option value="">Todas</option>{listas.transp.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {!lista.length && <tr><td colSpan={10} className="py-6 text-center text-sm text-muted">Ningún pedido cumple esos filtros.</td></tr>}
                  {lista.map((f) => <FilaPedido key={f.clave} f={f} abierta={abierta === f.clave} onAbrir={() => setAbierta(abierta === f.clave ? null : f.clave)} />)}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}

function FilaPedido({ f, abierta, onAbrir }: { f: Fila; abierta: boolean; onAbrir: () => void }) {
  const primero = f.productos[0];
  const mas = f.productos.length - 1;
  return (
    <>
      <tr>
        <td className="text-xs text-muted whitespace-nowrap">{f.fecha}</td>
        <td>
          <button onClick={onAbrir} aria-expanded={abierta} className="font-semibold hover:underline">{f.documento}</button>
          {f.canal && <span className="block text-xs text-muted">{f.canal}</span>}
        </td>
        <td className="max-w-[16rem]">
          {primero ? <span className="block truncate" title={f.contenido}>{primero.cantidad} × {primero.nombre}</span> : <span className="text-muted">—</span>}
          {mas > 0 && <button onClick={onAbrir} className="text-xs text-blue-2 hover:underline">+{mas} más</button>}
        </td>
        <td>{f.cliente || "—"}{f.telefono && <span className="block text-xs text-muted">{f.telefono}</span>}</td>
        <td>{f.ciudad || "—"}{f.depto && <span className="block text-xs text-muted">{f.depto}</span>}</td>
        <td>
          <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${COLOR[f.etapa]}`}>{nombreEtapa(f.etapa)}</span>
          {f.estado_guia && <span className="block text-xs text-muted mt-0.5">{f.estado_guia}</span>}
        </td>
        <td className="text-xs">{f.pago}{f.pdte > 0.005 && <span className="block text-muted">Saldo {dinero(f.pdte, f.divisa)}</span>}</td>
        <td className="text-right font-semibold">{dinero(f.total, f.divisa)}</td>
        <td className="text-xs">{f.transportadora || <span className="text-muted">—</span>}</td>
        <td className="text-xs">{f.guia ?? <span className="text-muted">{f.tiene_guia ? "sin número" : "sin guía"}</span>}</td>
      </tr>
      {abierta && (
        <tr>
          <td colSpan={10} className="!whitespace-normal bg-tint/[0.03]">
            <div className="grid gap-3 py-1 text-sm sm:grid-cols-3">
              <div><div className="text-xs text-muted mb-1">Productos</div>{f.productos.length ? <ul>{f.productos.map((p, i) => <li key={i}>{p.cantidad} × {p.nombre}</li>)}</ul> : "—"}</div>
              <div><div className="text-xs text-muted mb-1">Entrega</div>{f.direccion || "Sin dirección"}<br />{[f.ciudad, f.depto].filter(Boolean).join(", ")}{f.telefono && <><br />Tel. {f.telefono}</>}</div>
              <div><div className="text-xs text-muted mb-1">Venta</div>{f.forma || "Sin forma de pago"}{f.vendedor && <><br />Vendedor: {f.vendedor}</>}{f.observacion && <><br /><span className="text-muted">{f.observacion}</span></>}</div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
