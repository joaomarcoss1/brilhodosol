"use client";

import { AlertTriangle, CheckCircle2, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { ToastMessage } from "@/components/ui/feedback";
import { adminFetch } from "@/lib/client/admin-api";
import { dateKeyInTimezone } from "@/lib/calculations";

type Branch = { id: string; name: string };
type Coverage = {
  id: string;
  department: string;
  start_time: string;
  end_time: string;
  minimum_employees: number;
  ideal_employees: number;
  scheduled_employees: number;
  deficit: number;
  excess: number;
  status: "deficit" | "excess" | "ok";
};

export function CoverageOverview() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [date, setDate] = useState(dateKeyInTimezone());
  const [coverage, setCoverage] = useState<Coverage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    adminFetch<{ branches: Branch[] }>("/api/admin/branches?status=active")
      .then((response) => {
        setBranches(response.branches || []);
        setBranchId((current) => current || response.branches?.[0]?.id || "");
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Erro ao carregar filiais."));
  }, []);

  async function analyze() {
    if (!branchId) return;
    setLoading(true);
    setError("");
    try {
      const response = await adminFetch<{ coverage: Coverage[] }>(`/api/admin/schedule-planning/coverage?branchId=${branchId}&date=${date}`);
      setCoverage(response.coverage || []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Erro ao analisar cobertura.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (branchId) analyze();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId]);

  return (
    <Card>
      <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-end">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.16em] text-brand-700">Cobertura operacional</p>
          <h2 className="text-xl font-black text-slate-950">Equipe disponível por faixa de horário</h2>
          <p className="mt-1 text-sm font-medium text-slate-600">O cálculo considera escala, setor e intervalos simultâneos.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-[220px_170px_auto]">
          <Field label="Filial"><Select value={branchId} onChange={(event) => setBranchId(event.target.value)}>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</Select></Field>
          <Field label="Data"><Input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></Field>
          <Button className="self-end" onClick={analyze} loading={loading}>Analisar cobertura</Button>
        </div>
      </div>
      {error ? <div className="mt-4"><ToastMessage type="error">{error}</ToastMessage></div> : null}
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {coverage.map((item) => (
          <article key={item.id} className={`rounded-3xl border p-4 ${item.status === "deficit" ? "border-red-200 bg-red-50" : item.status === "excess" ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50"}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-black text-slate-950">{item.department}</h3>
                <p className="text-sm font-semibold text-slate-600">{String(item.start_time).slice(0, 5)}–{String(item.end_time).slice(0, 5)}</p>
              </div>
              <Badge tone={item.status === "deficit" ? "red" : item.status === "excess" ? "yellow" : "green"}>
                {item.status === "deficit" ? <AlertTriangle className="mr-1 inline h-3 w-3" /> : item.status === "ok" ? <CheckCircle2 className="mr-1 inline h-3 w-3" /> : <UsersRound className="mr-1 inline h-3 w-3" />}
                {item.status === "deficit" ? `Déficit ${item.deficit}` : item.status === "excess" ? `Excesso ${item.excess}` : "Cobertura adequada"}
              </Badge>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
              <div className="rounded-2xl bg-white/80 p-2"><strong className="block text-lg text-slate-950">{item.minimum_employees}</strong><span className="text-xs font-bold text-slate-500">Mínimo</span></div>
              <div className="rounded-2xl bg-white/80 p-2"><strong className="block text-lg text-slate-950">{item.scheduled_employees}</strong><span className="text-xs font-bold text-slate-500">Escalados</span></div>
              <div className="rounded-2xl bg-white/80 p-2"><strong className="block text-lg text-slate-950">{item.ideal_employees}</strong><span className="text-xs font-bold text-slate-500">Ideal</span></div>
            </div>
          </article>
        ))}
        {!coverage.length && !loading ? <div className="rounded-3xl bg-slate-50 p-5 text-sm font-semibold text-slate-500 md:col-span-2 xl:col-span-3">Nenhuma regra de cobertura encontrada para a filial e o dia selecionados.</div> : null}
      </div>
    </Card>
  );
}
