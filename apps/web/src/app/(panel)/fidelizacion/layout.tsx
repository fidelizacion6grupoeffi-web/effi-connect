import { createClient, exigirModulo } from "@/lib/supabase/server";
import { FidelizacionDatos } from "@/components/fidelizacion";
import type { DatosFide } from "@/lib/fidelizacion";

// 🎯 Fidelización: los datos (clientes, guías por mes, cumpleaños y reglas) se leen una vez aquí y las seis vistas
// los comparten; lo que se edita se guarda en la base y se ve en todas sin recargar.
export default async function FidelizacionLayout({ children }: LayoutProps<"/fidelizacion">) {
  await exigirModulo("fidelizacion");
  const supabase = await createClient();
  const { data, error } = await supabase.from("fide_datos").select("clave,valor");
  const inicial = Object.fromEntries((data ?? []).map((d) => [d.clave as string, d.valor])) as Partial<DatosFide>;
  return <FidelizacionDatos inicial={inicial} error={error?.message ?? null}>{children}</FidelizacionDatos>;
}
