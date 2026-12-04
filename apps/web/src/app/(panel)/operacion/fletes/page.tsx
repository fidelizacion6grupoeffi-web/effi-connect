import { exigirModulo } from "@/lib/supabase/server";
import { leerFiltros } from "@/lib/filtros";
import { dinero, entero, pct } from "@/lib/formato";
import { infoCuenta } from "@/lib/paises";
import { Encabezado } from "@/components/encabezado";
import { Kpi, Panel, TablaScroll, Vacio } from "@/components/ui";
import { informesOperacion, PestanasOperacion } from "@/components/operacion";

const div = (a: number, b: number) => (b ? a / b : null);

export default async function OperacionFletes({ searchParams }: PageProps<"/operacion/fletes">) {
  await exigirModulo("resumen");
  const f = leerFiltros(await searchParams);
  const cuenta = f.cuentas?.[0] ?? "";
  const pais = infoCuenta(cuenta);
  const { data, error } = await informesOperacion(cuenta, f.desde, f.hasta);
  const filas = (data?.fletes ?? []).map((x) => ({
    ...x, guias: Number(x.guias), devoluciones: Number(x.devoluciones), flete: Number(x.flete), n_flete: Number(x.n_flete),
    flete_dev: Number(x.flete_dev), n_flete_dev: Number(x.n_flete_dev), fulfillment: Number(x.fulfillment), recaudo: Number(x.recaudo),
  }));
  const t = filas.reduce((s, x) => ({
    guias: s.guias + x.guias, devoluciones: s.devoluciones + x.devoluciones, flete: s.flete + x.flete, n_flete: s.n_flete + x.n_flete,
    flete_dev: s.flete_dev + x.flete_dev, n_flete_dev: s.n_flete_dev + x.n_flete_dev, fulfillment: s.fulfillment + x.fulfillment, recaudo: s.recaudo + x.recaudo,
  }), { guias: 0, devoluciones: 0, flete: 0, n_flete: 0, flete_dev: 0, n_flete_dev: 0, fulfillment: 0, recaudo: 0 });
  const logistica = t.flete + t.flete_dev + t.fulfillment;
  const d = (v: unknown) => dinero(v, cuenta);

  return (
    <>
      <Encabezado titulo="🧭 Panel de operación" subtitulo={`${pais.bandera} ${pais.nombre} · montos en ${pais.divisa}. Lo que el wallet de Effi ya cobró por enviar, devolver y alistar las guías del periodo.`} f={f} />
      <PestanasOperacion activa="/operacion/fletes" f={f} />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <Kpi etiqueta="Fletes de envío" valor={d(t.flete)} nota={`${entero(t.n_flete)} guías cobradas · promedio ${d(div(t.flete, t.n_flete))}`} acento />
        <Kpi etiqueta="Fletes de devolución" valor={d(t.flete_dev)} nota={`${entero(t.n_flete_dev)} guías cobradas · promedio ${d(div(t.flete_dev, t.n_flete_dev))}`} semaforo={t.flete_dev ? "naranja" : "verde"} />
        <Kpi etiqueta="Fulfillment" valor={d(t.fulfillment)} nota="Alistamiento en bodega" />
        <Kpi etiqueta="Costo logístico total" valor={d(logistica)} nota={t.recaudo ? `${pct(div(logistica, t.recaudo))} del recaudo pagado` : "Aún sin recaudo pagado en el wallet"} />
      </div>
      <Panel titulo="Por transportadora" detalle="Flete de la guía = promedio del flete con que se creó la guía · lo demás es lo cobrado en el wallet" className="mt-3">
        {error ? <Vacio>No se pudo calcular: {error}</Vacio> : filas.length ? (
          <TablaScroll>
            <thead>
              <tr>
                <th>Transportadora</th><th className="text-right">Guías</th><th className="text-right">Devueltas</th><th className="text-right">Flete de la guía</th>
                <th className="text-right">Fletes de envío</th><th className="text-right">Promedio</th><th className="text-right">Fletes de devolución</th>
                <th className="text-right">Promedio</th><th className="text-right">Fulfillment</th><th className="text-right">Costo logístico</th><th className="text-right">% del recaudo</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((x) => {
                const total = x.flete + x.flete_dev + x.fulfillment;
                return (
                  <tr key={x.transp}>
                    <td className="font-medium">{x.transp}</td>
                    <td className="text-right num">{entero(x.guias)}</td>
                    <td className="text-right num">{entero(x.devoluciones)}</td>
                    <td className="text-right num text-muted">{d(x.flete_guia_prom)}</td>
                    <td className="text-right num">{d(x.flete)}</td>
                    <td className="text-right num text-muted">{d(div(x.flete, x.n_flete))}</td>
                    <td className={`text-right num ${x.flete_dev ? "text-amber" : ""}`}>{d(x.flete_dev)}</td>
                    <td className="text-right num text-muted">{d(div(x.flete_dev, x.n_flete_dev))}</td>
                    <td className="text-right num">{d(x.fulfillment)}</td>
                    <td className="text-right num font-medium">{d(total)}</td>
                    <td className="text-right num">{pct(div(total, x.recaudo))}</td>
                  </tr>
                );
              })}
            </tbody>
          </TablaScroll>
        ) : <Vacio>Sin guías en este periodo.</Vacio>}
      </Panel>
    </>
  );
}
