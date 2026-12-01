"use client";

import { useState } from "react";

/**
 * Estado de "guardando" por renglon: en una lista solo se pone a cargar el boton que se pico
 * (los demas siguen normales). key identifica el renglon y la accion, ej. `${id}:pedir`.
 */
export function useOcupado() {
  const [ocupado, setOcupado] = useState<string | null>(null);
  async function correr(key: string, fn: () => Promise<void>) {
    if (ocupado) return;
    setOcupado(key);
    try {
      await fn();
    } finally {
      setOcupado(null);
    }
  }
  return { ocupado, correr, es: (key: string) => ocupado === key, alguno: ocupado !== null };
}
