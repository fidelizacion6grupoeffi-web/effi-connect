"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

// Entrada sin login: pide a la función `entrada` una sesión compartida y entra de inmediato. No hay correo ni clave.
// Solo funciona mientras el dueño tenga encendida la entrada libre en Configuración.
export function EntradaLibre() {
  const [error, setError] = useState<string | null>(null);
  const empezado = useRef(false);

  async function entrar() {
    setError(null);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/entrada`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
        body: "{}",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.token_hash) { setError(j.mensaje ?? "No se pudo abrir el panel. Intenta de nuevo."); return; }
      const supabase = createClient();
      let { error } = await supabase.auth.verifyOtp({ token_hash: j.token_hash, type: "magiclink" });
      if (error) ({ error } = await supabase.auth.verifyOtp({ token_hash: j.token_hash, type: "email" }));
      if (error) { setError("No se pudo abrir el panel. Intenta de nuevo."); return; }
      window.location.replace("/");
    } catch {
      setError("Sin conexión. Revisa tu internet e intenta de nuevo.");
    }
  }

  useEffect(() => {
    if (empezado.current) return;
    empezado.current = true;
    void entrar();
  }, []);

  return (
    <div className="mt-6 space-y-4 text-sm" role="status">
      {error ? (
        <>
          <p className="text-red">{error}</p>
          <button onClick={entrar} className="btn-primary w-full rounded-full py-2.5 text-sm font-medium text-white">Reintentar</button>
        </>
      ) : (
        <p className="text-muted">Abriendo tu panel…</p>
      )}
    </div>
  );
}
