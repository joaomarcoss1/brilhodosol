export default function Loading() {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 p-6" aria-live="polite" aria-busy="true">
      <div className="rounded-3xl border border-slate-200 bg-white px-8 py-7 text-center shadow-sm">
        <span className="mx-auto mb-4 block h-10 w-10 animate-spin rounded-full border-4 border-emerald-100 border-t-emerald-600" />
        <p className="font-black text-slate-900">Carregando o sistema…</p>
        <p className="mt-1 text-sm font-semibold text-slate-500">Aguarde um instante.</p>
      </div>
    </main>
  );
}
