import { notFound } from "next/navigation";
import { exigirModulo } from "@/lib/supabase/server";
import { VistaFidelizacion, type Vista } from "@/components/fidelizacion";

const VISTAS: Vista[] = ["bonificacion", "cumpleanos", "volumen", "clientes", "reglas"];

export default async function FidelizacionVistaPage({ params }: PageProps<"/fidelizacion/[vista]">) {
  await exigirModulo("fidelizacion");
  const { vista } = await params;
  if (!VISTAS.includes(vista as Vista)) notFound();
  return <VistaFidelizacion vista={vista as Vista} />;
}
