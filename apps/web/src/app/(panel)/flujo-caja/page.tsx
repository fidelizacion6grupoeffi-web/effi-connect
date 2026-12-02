import { Proximamente } from "@/components/proximamente";
import { fueraDeSoloFidelizacion } from "@/lib/supabase/server";

export default async function Page() {
  await fueraDeSoloFidelizacion();
  return <Proximamente titulo="Flujo de Caja" emoji="💵" fuentes={["manual", "effi"]} secciones={["Movimientos en pesos colombianos (COP)", "Resumen por concepto", "Retiros pendientes por confirmar", "Pagos a tarjetas de otras sociedades · por cruzar", "Depósitos sin identificar"]} />;
}
