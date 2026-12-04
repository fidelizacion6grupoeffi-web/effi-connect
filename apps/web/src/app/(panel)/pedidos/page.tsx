import { redirect } from "next/navigation";
import { createClient, getUsuario } from "@/lib/supabase/server";
import { Pedidos } from "@/components/pedidos";

// 📦 Pedidos: órdenes de venta, remisiones y guías de Effi en una sola lista. Solo consulta. Solo el dueño: la lista
// trae teléfono y dirección de los clientes.
export default async function PedidosPage() {
  const u = await getUsuario();
  if (u?.rol !== "owner" || u.fide === "solo") redirect("/");
  const supabase = await createClient();
  const { data } = await supabase.from("effi_accounts").select("slug,nombre,activa").order("slug");
  const cuentas = (data ?? []).filter((c) => c.activa).map((c) => ({ slug: c.slug as string, nombre: (c.nombre as string) || (c.slug as string) }));
  return <Pedidos cuentas={cuentas} />;
}
