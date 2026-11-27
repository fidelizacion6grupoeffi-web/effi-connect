import { CambiarTema } from "@/components/tema";
import { Logo } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { RegistroForm } from "./registro-form";

export const dynamic = "force-dynamic";

// Link público para pedir acceso a Effi Connect: socios, empleados y proveeduría se registran aquí y el dueño los aprueba.
// Si el panel está recién instalado y todavía no tiene dueño, la primera persona que se registra queda como dueña:
// la página se lo dice con claridad para que no espere una aprobación que nadie puede darle.
export default async function RegistroPage() {
  let primero = false;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("app_hay_dueno");
    primero = !error && data === false;
  } catch {
    primero = false;
  }
  return (
    <main className="min-h-dvh flex items-center justify-center px-4 py-12">
      <CambiarTema className="fixed right-4 top-4" />
      <div className="w-full max-w-sm">
        <div className="flex items-center gap-2.5 justify-center mb-6">
          <Logo />
          <span className="font-display text-lg font-semibold tracking-tight">Effi Connect</span>
        </div>
        <div className="card border-t-4 border-t-blue p-6 sm:p-7">
          <h1 className="font-display text-2xl font-semibold tracking-tight">{primero ? "Crear la cuenta del dueño" : "Solicitar acceso"}</h1>
          <p className="text-sm text-muted mt-1">
            {primero
              ? "Este panel es nuevo y todavía no tiene dueño. La primera persona que se registra queda como dueña: hazlo tú antes de compartir esta dirección."
              : "El administrador revisa tu registro y te da acceso a tu tienda o sociedad."}
          </p>
          <RegistroForm primero={primero} />
        </div>
      </div>
    </main>
  );
}
