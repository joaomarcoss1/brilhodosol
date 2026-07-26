"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(JSON.stringify({
      level: "error",
      event: "app_render_failure",
      digest: error.digest || null,
      message: error.message
    }));
  }, [error]);

  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 p-6">
      <section className="w-full max-w-lg rounded-3xl border border-red-200 bg-white p-7 text-center shadow-sm" role="alert">
        <p className="text-xs font-black uppercase tracking-widest text-red-700">Falha temporária</p>
        <h1 className="mt-2 text-2xl font-black text-slate-950">Não foi possível abrir esta tela</h1>
        <p className="mt-2 text-sm font-semibold text-slate-600">
          Seus dados não foram apagados. Tente carregar novamente; se o problema continuar, informe o código ao suporte.
        </p>
        {error.digest ? <p className="mt-3 rounded-xl bg-slate-100 p-2 font-mono text-xs text-slate-600">Código: {error.digest}</p> : null}
        <button
          type="button"
          onClick={reset}
          className="mt-5 min-h-11 rounded-xl bg-emerald-700 px-5 font-black text-white hover:bg-emerald-800 focus:outline-none focus:ring-4 focus:ring-emerald-200"
        >
          Tentar novamente
        </button>
      </section>
    </main>
  );
}
