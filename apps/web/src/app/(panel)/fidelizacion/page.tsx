import { exigirModulo } from "@/lib/supabase/server";
import { VistaFidelizacion } from "@/components/fidelizacion";

export default async function FidelizacionPage() {
  await exigirModulo("fidelizacion");
  return <VistaFidelizacion vista="resumen" />;
}
