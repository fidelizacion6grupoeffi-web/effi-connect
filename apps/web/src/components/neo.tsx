"use client";

import { useEffect, useRef, useState } from "react";
import { Sparkles, ZapOff } from "lucide-react";
import { Meteors, Particles } from "./magicui";

// Piezas del estilo "neo" (panel en modo solo fidelización). Los estilos están al final de globals.css.

const quieto = () => document.documentElement.dataset.quieto === "1" || matchMedia("(prefers-reduced-motion: reduce)").matches;

// Fondo con auroras y una luz suave que sigue al cursor (se mueve con variables CSS, sin volver a pintar React).
export function NeoFondo() {
  const ref = useRef<HTMLDivElement>(null);
  // Partículas y estrellas fugaces (Magic UI): solo con las animaciones encendidas.
  const [vivo, setVivo] = useState(false);
  useEffect(() => {
    const leer = () => setVivo(!quieto());
    leer();
    window.addEventListener("movimiento", leer);
    return () => window.removeEventListener("movimiento", leer);
  }, []);
  useEffect(() => {
    let cuadro = 0;
    const mover = (e: PointerEvent) => {
      if (cuadro || quieto()) return;
      cuadro = requestAnimationFrame(() => {
        cuadro = 0;
        ref.current?.style.setProperty("--mx", `${e.clientX}px`);
        ref.current?.style.setProperty("--my", `${e.clientY}px`);
      });
    };
    window.addEventListener("pointermove", mover, { passive: true });
    return () => { window.removeEventListener("pointermove", mover); cancelAnimationFrame(cuadro); };
  }, []);
  return (
    <div ref={ref} className="neo-fondo" aria-hidden>
      <i /><i /><i />
      {vivo && <Particles className="absolute inset-0" quantity={90} staticity={40} color="#9fd8ff" />}
      {vivo && <Meteors number={9} minDuration={5} maxDuration={14} maxDelay={9} />}
    </div>
  );
}

// Enciende o apaga las animaciones y el vidrio (para computadores lentos). Queda guardado en este navegador.
export function CambiarMovimiento() {
  const [apagado, setApagado] = useState<boolean | null>(null);
  useEffect(() => setApagado(document.documentElement.dataset.quieto === "1"), []);
  function cambiar() {
    const nuevo = document.documentElement.dataset.quieto !== "1";
    if (nuevo) document.documentElement.dataset.quieto = "1"; else delete document.documentElement.dataset.quieto;
    try { localStorage.setItem("movimiento", nuevo ? "no" : "si"); } catch {}
    setApagado(nuevo);
    window.dispatchEvent(new Event("movimiento"));
  }
  const texto = apagado ? "Encender las animaciones" : "Apagar las animaciones";
  return (
    <button type="button" onClick={cambiar} title={texto} aria-label={texto}
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-line text-muted hover:text-text hover:bg-tint/[0.06]">
      {apagado === null ? <span className="size-4" /> : apagado ? <ZapOff size={16} /> : <Sparkles size={16} />}
    </button>
  );
}

// Cifra que cuenta desde cero hasta su valor. Sin animaciones muestra el valor de una vez.
export function Contador({ n }: { n: number }) {
  const [v, setV] = useState(n);
  useEffect(() => {
    if (!document.querySelector(".neo") || quieto() || n <= 0) { setV(n); return; }
    const inicio = performance.now(), dura = 900;
    let cuadro = requestAnimationFrame(function paso(t: number) {
      const p = Math.min(1, (t - inicio) / dura);
      setV(Math.round(n * (1 - Math.pow(1 - p, 3))));
      if (p < 1) cuadro = requestAnimationFrame(paso);
    });
    return () => cancelAnimationFrame(cuadro);
  }, [n]);
  return <>{v}</>;
}
