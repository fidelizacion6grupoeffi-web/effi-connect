import { exigirModulo } from "@/lib/supabase/server";
import { leerFiltros } from "@/lib/filtros";
import { entero, pct } from "@/lib/formato";
import { infoCuenta, semaforoEfectividad } from "@/lib/paises";
import { Encabezado } from "@/components/encabezado";
import { Chip, Panel, TablaScroll, Vacio } from "@/components/ui";
import { efectividad, informesOperacion, PestanasOperacion, type ProdCiudad } from "@/components/operacion";

export default async function OperacionProductos({ searchParams }: PageProps<"/operacion/productos">) {
  await exigirModulo("resumen");
  const f = leerFiltros(await searchParams);
  const cuenta = f.cuentas?.[0] ?? "";
  const pais = infoCuenta(cuenta);
  const { data, error } = await informesOperacion(cuenta, f.desde, f.hasta);
  const prods = new Map<string, { guias: number; unidades: number; entregadas: number; devoluciones: number; ciudades: ProdCiudad[] }>();
  for (const c of data?.prod_ciudad ?? []) {
    const p = prods.get(c.producto) ?? { guias: 0, unidades: 0, entregadas: 0, devoluciones: 0, ciudades: [] };
    p.guias += Number(c.guias); p.unidades += Number(c.unidades); p.entregadas += Number(c.entregadas); p.devoluciones += Number(c.devoluciones);
    p.ciudades.push(c);
    prods.set(c.producto, p);
  }
  const lista = [...prods.entries()].sort((a, b) => b[1].guias - a[1].guias);

  return (
    <>
      <Encabezado titulo="🧭 Panel de operación" subtitulo={`${pais.bandera} ${pais.nombre}. En qué ciudades se entrega y se devuelve cada producto.`} f={f} />
      <PestanasOperacion activa="/operacion/productos" f={f} />
      <Panel titulo="Productos por ciudad" detalle="Abre un producto para ver sus ciudades · la utilidad de cada producto está en la pestaña Panel">
        {error ? <Vacio>No se pudo calcular: {error}</Vacio> : lista.length ? (
          <div className="space-y-2">
            {lista.map(([nombre, x]) => {
              const ef = efectividad(x.entregadas, x.devoluciones);
              return (
                <details key={nombre} className="rounded-xl border border-tint/10">
                  <summary className="flex flex-wrap items-center gap-x-5 gap-y-1 px-3 py-2.5 cursor-pointer text-sm">
                    <span className="font-medium min-w-48 max-w-[26rem] truncate" title={nombre}>{nombre}</span>
                    <span className="num text-muted">{entero(x.guias)} guías · {entero(x.unidades)} unidades</span>
                    <span className="num text-muted">{entero(x.entregadas)} entregadas · {entero(x.devoluciones)} devueltas</span>
                    <span className="ml-auto"><Chip s={semaforoEfectividad(ef)}>{pct(ef)}</Chip></span>
                  </summary>
                  <div className="px-3 pb-3">
                    <TablaScroll>
                      <thead><tr><th>Ciudad</th><th className="text-right">Guías</th><th className="text-right">Unidades</th><th className="text-right">Entregadas</th><th className="text-right">Devol.</th><th className="text-right">Efectividad</th></tr></thead>
                      <tbody>
                        {x.ciudades.map((c) => {
                          const e = efectividad(c.entregadas, c.devoluciones);
                          return (
                            <tr key={`${c.depto}|${c.ciudad}`}>
                              <td>{c.ciudad}<span className="text-muted text-xs"> · {c.depto}</span></td>
                              <td className="text-right num">{entero(c.guias)}</td>
                              <td className="text-right num">{entero(c.unidades)}</td>
                              <td className="text-right num">{entero(c.entregadas)}</td>
                              <td className="text-right num">{entero(c.devoluciones)}</td>
                              <td className="text-right"><Chip s={semaforoEfectividad(e)}>{pct(e)}</Chip></td>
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
