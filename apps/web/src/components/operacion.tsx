import Link from "next/link";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { Filtros } from "@/lib/filtros";

export type CiudadOp = { depto: string; ciudad: string; guias: number; entregadas: number; devoluciones: number; abiertas: number; recaudo: number; flete: number; flete_dev: number };
export type CiudadTransp = { depto: string; ciudad: string; transp: string; guias: number; entregadas: number; devoluciones: number };
export type FleteOp = {
  transp: string; guias: number; entregadas: number; devoluciones: number; flete_guia_prom: number | null;
  flete: number; n_flete: number; flete_dev: number; n_flete_dev: number; fulfillment: number; recaudo: number;
};
export type ProdCiudad = { producto: string; depto: string; ciudad: string; guias: number; unidades: number; entregadas: number; devoluciones: number };
export type Informes = { ciudades: CiudadOp[]; ciudad_transp: CiudadTransp[]; fletes: FleteOp[]; prod_ciudad: ProdCiudad[] };

export const informesOperacion = cache(async (cuenta: string, desde: string, hasta: string) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("operacion_informes", { p_cuenta: cuenta, p_desde: desde, p_hasta: hasta });
  return { data: (data ?? null) as Informes | null, error: error?.message ?? null };
});

// Efectividad = entregadas / (entregadas + devueltas); null si aún no hay guías cerradas.
export const efectividad = (entregadas: number, devoluciones: number) => {
  const c = Number(entregadas) + Number(devoluciones);
  return c ? Number(entregadas) / c : null;
};

const PESTANAS = [
  { href: "/operacion", label: "Panel" },
  { href: "/operacion/ciudades", label: "Ciudades" },
  { href: "/operacion/fletes", label: "Fletes y devoluciones" },
  { href: "/operacion/productos", label: "Productos por ciudad" },
];

export function PestanasOperacion({ activa, f }: { activa: string; f: Filtros }) {
  const q = new URLSearchParams({ c: f.cuentas?.[0] ?? "", d: f.desde, h: f.hasta }).toString();
  return (
    <nav className="flex gap-2 overflow-x-auto mb-3" aria-label="Informes de operación">
      {PESTANAS.map((p) => (
        <Link
          key={p.href}
          href={`${p.href}?${q}`}
          aria-current={p.href === activa ? "page" : undefined}
          className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm ${p.href === activa ? "border-blue bg-blue/15 text-text font-medium" : "border-tint/10 text-muted hover:text-text"}`}
        >
          {p.label}
        </Link>
      ))}
    </nav>
  );
}
