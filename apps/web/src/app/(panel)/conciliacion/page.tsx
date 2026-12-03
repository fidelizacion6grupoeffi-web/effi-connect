import { redirect } from "next/navigation";
import { createClient, getUsuario } from "@/lib/supabase/server";
import { Conciliacion } from "@/components/conciliacion";

// 🏦 Conciliación por medio de pago: cruza ventas, guías y comprobantes de ingreso de Effi, y crea los comprobantes
// de las ventas contra entrega. Solo el dueño: escribe documentos contables en Effi.
export default async function ConciliacionPage() {
  const u = await getUsuario();
  if (u?.rol !== "owner" || u.fide === "solo") redirect("/");
  const supabase = await createClient();
  const { data } = await supabase.from("effi_accounts").select("slug,nombre,activa").order("slug");
  const cuentas = (data ?? []).filter((c) => c.activa).map((c) => ({ slug: c.slug as string, nombre: (c.nombre as string) || (c.slug as string) }));
  return <Conciliacion cuentas={cuentas} />;
}
