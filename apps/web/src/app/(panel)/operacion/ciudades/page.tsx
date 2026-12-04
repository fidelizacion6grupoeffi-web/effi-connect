import { exigirModulo } from "@/lib/supabase/server";
import { leerFiltros } from "@/lib/filtros";
import { dinero, entero, pct } from "@/lib/formato";
import { infoCuenta, semaforoEfectividad } from "@/lib/paises";
import { Encabezado } from "@/components/encabezado";
import { Chip, Kpi, Panel, TablaScroll, Vacio } from "@/components/ui";
import { efectividad, informesOperacion, PestanasOperacion, type CiudadOp } from "@/components/operacion";

const MIN = 5; // guías cerradas mínimas para entrar a mejores/peores

export default async function OperacionCiudades({ searchParams }: PageProps<"/operacion/ciudades">) {
  await exigirModulo("resumen");
  const f = leerFiltros(await searchParams);
  const cuenta = f.cuentas?.[0] ?? "";
  const pais = infoCuenta(cuenta);
  const { data, error } = await informesOperacion(cuenta, f.desde, f.hasta);
  const ciudades = data?.ciudades ?? [];
  const porCiudad = new Map<string, { transp: string; guias: number; entregadas: number; devoluciones: number }[]>();
  for (const t of data?.ciudad_transp ?? []) {
    const k = `${t.depto}|${t.ciudad}`;
    porCiudad.set(k, [...(porCiudad.get(k) ?? []), t]);
  }
  const deptos = new Map<string, { guias: number; entregadas: number; devoluciones: number; abiertas: number; recaudo: number; ciudades: CiudadOp[] }>();
  for (const c of ciudades) {
    const d = deptos.get(c.depto) ?? { guias: 0, entregadas: 0, devoluciones: 0, abiertas: 0, recaudo: 0, ciudades: [] };
    d.guias += Number(c.guias); d.entregadas += Number(c.entregadas); d.devoluciones += Number(c.devoluciones);
    d.abiertas += Number(c.abiertas); d.recaudo += Number(c.recaudo); d.ciudades.push(c);
    deptos.set(c.depto, d);
  }
  const lista = [...deptos.entries()].sort((a, b) => b[1].guias - a[1].guias);
  const medibles = ciudades
    .filter((c) => Number(c.entregadas) + Number(c.devoluciones) >= MIN)
    .map((c) => ({ ...c, ef: efectividad(c.entregadas, c.devoluciones)! }));
  const mejores = [...medibles].sort((a, b) => b.ef - a.ef || Number(b.guias) - Number(a.guias)).slice(0, 10);
  const peores = [...medibles].sort((a, b) => a.ef - b.ef || Number(b.guias) - Number(a.guias)).slice(0, 10);
  const d = (v: unknown) => dinero(v, cuenta);
  const Ranking = ({ filas }: { filas: typeof medibles }) =>
    filas.length ? (
      <TablaScroll>
        <thead><tr><th>Ciudad</th><th className="text-right">Guías</th><th className="text-right">Entregadas</th><th className="text-right">Devol.</th><th className="text-right">Efectividad</th></tr></thead>
        <tbody>
          {filas.map((c) => (
            <tr key={`${c.depto}|${c.ciudad}`}>
              <td>{c.ciudad}<span className="text-muted text-xs"> · {c.depto}</span></td>
              <td className="text-right num">{entero(c.guias)}</td>
              <td className="text-right num">{entero(c.entregadas)}</td>
              <td className="text-right num">{entero(c.devoluciones)}</td>
              <td className="text-right"><Chip s={semaforoEfectividad(c.ef)}>{pct(c.ef)}</Chip></td>
            </tr>
          ))}
        </tbody>
      </TablaScroll>
    ) : <Vacio>Ninguna ciudad tiene todavía {MIN} guías cerradas.</Vacio>;

  return (
    <>
      <Encabezado titulo="🧭 Panel de operación" subtitulo={`${pais.bandera} ${pais.nombre} · montos en ${pais.divisa}. Ciudades por departamento, con la transportadora que mejor entrega en cada una.`} f={f} />
      <PestanasOperacion activa="/operacion/ciudades" f={f} />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <Kpi etiqueta="Departamentos" valor={entero(lista.length)} />
        <Kpi etiqueta="Ciudades" valor={entero(ciudades.length)} />
        <Kpi etiqueta="Ciudades medibles" valor={entero(medibles.length)} nota={`Con ${MIN} o más guías cerradas`} />
        <Kpi etiqueta="Ciudades por debajo del 50 %" valor={entero(medibles.filter((c) => c.ef < 0.5).length)} semaforo={medibles.some((c) => c.ef < 0.5) ? "rojo" : "verde"} />
      </div>
      <div className="grid xl:grid-cols-2 gap-3 mt-3">
        <Panel titulo="Mejores ciudades" detalle={`Mínimo ${MIN} guías cerradas`}><Ranking filas={mejores} /></Panel>
        <Panel titulo="Peores ciudades" detalle={`Mínimo ${MIN} guías cerradas`}><Ranking filas={peores} /></Panel>
      </div>
      <Panel titulo="Por departamento" detalle="Abre un departamento para ver sus ciudades y cómo le va a cada transportadora" className="mt-3">
        {error ? <Vacio>No se pudo calcular: {error}</Vacio> : lista.length ? (
          <div className="space-y-2">
            {lista.map(([nombre, x]) => {
              const ef = efectividad(x.entregadas, x.devoluciones);
              return (
                <details key={nombre} className="rounded-xl border border-tint/10">
                  <summary className="flex flex-wrap items-center gap-x-5 gap-y-1 px-3 py-2.5 cursor-pointer text-sm">
                    <span className="font-medium min-w-40">{nombre}</span>
                    <span className="num text-muted">{entero(x.guias)} guías</span>
                    <span className="num text-muted">{entero(x.entregadas)} entregadas · {entero(x.devoluciones)} devueltas · {entero(x.abiertas)} abiertas</span>
                    <Chip s={semaforoEfectividad(ef)}>{pct(ef)}</Chip>
                    <span className="num ml-auto">{d(x.recaudo)}</span>
                  </summary>
                  <div className="px-3 pb-3">
                    <TablaScroll>
                      <thead><tr><th>Ciudad</th><th className="text-right">Guías</th><th className="text-right">Entregadas</th><th className="text-right">Devol.</th><th className="text-right">Abiertas</th><th className="text-right">Efectividad</th><th className="text-right">Recaudo</th><th>Transportadoras</th></tr></thead>
                      <tbody>
                        {x.ciudades.map((c) => {
                          const e = efectividad(c.entregadas, c.devoluciones);
                          return (
                            <tr key={c.ciudad}>
                              <td className="font-medium">{c.ciudad}</td>
                              <td className="text-right num">{entero(c.guias)}</td>
                              <td className="text-right num">{entero(c.entregadas)}</td>
                              <td className="text-right num">{entero(c.devoluciones)}</td>
                              <td className="text-right num text-muted">{entero(c.abiertas)}</td>
                              <td className="text-right"><Chip s={semaforoEfectividad(e)}>{pct(e)}</Chip></td>
                              <td className="text-right num">{d(c.recaudo)}</td>
                              <td className="text-xs text-muted">
                                {(porCiudad.get(`${c.depto}|${c.ciudad}`) ?? []).map((t) => `${t.transp}: ${entero(t.guias)} (${pct(efectividad(t.entregadas, t.devoluciones), 0)})`).join(" · ")}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </TablaScroll>
                  </div>
                </details>
              );
            })}
          </div>
        ) : <Vacio>Sin guías en este periodo.</Vacio>}
      </Panel>
    </>
  );
}
