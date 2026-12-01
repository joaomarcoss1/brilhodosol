"use client";

import { Copy, Save, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { adminFetch } from "@/lib/client/admin-api";
import { WEEKDAY_LABELS, calculateNetMinutes } from "@/lib/services/professional-schedule";

type Option = { id: string; name?: string; full_name?: string; branch_id?: string | null };
type Rule = {
  weekday: number;
  day_off: boolean;
  start_time: string;
  end_time: string;
  ends_next_day: boolean;
  lunch_start_time: string;
  lunch_end_time: string;
  lunch_minutes: number;
};

function todayKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function initialRules(): Rule[] {
  return WEEKDAY_LABELS.map((_, weekday) => ({
    weekday,
    day_off: weekday === 0,
    start_time: weekday === 6 ? "07:00" : "08:00",
    end_time: weekday === 6 ? "13:00" : "17:00",
    ends_next_day: false,
    lunch_start_time: weekday === 6 ? "" : "12:00",
    lunch_end_time: weekday === 6 ? "" : "13:00",
    lunch_minutes: weekday === 6 ? 0 : 60
  }));
}

export function FlexibleWeekBuilder() {
  const [employees, setEmployees] = useState<Option[]>([]);
  const [branches, setBranches] = useState<Option[]>([]);
  const [employeeId, setEmployeeId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(todayKey());
  const [effectiveUntil, setEffectiveUntil] = useState("");
  const [status, setStatus] = useState<"draft" | "published">("draft");
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [reason, setReason] = useState("Nova organização semanal de horários");
  const [rules, setRules] = useState<Rule[]>(initialRules);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      adminFetch<{ employees: Option[] }>("/api/admin/options/employees"),
      adminFetch<{ branches: Option[] }>("/api/admin/branches?status=active")
    ]).then(([employeeResponse, branchResponse]) => {
      setEmployees(employeeResponse.employees || []);
      setBranches(branchResponse.branches || []);
    }).catch((caught) => setError(caught instanceof Error ? caught.message : "Erro ao carregar opções."));
  }, []);

  const selectedEmployee = useMemo(
    () => employees.find((employee) => employee.id === employeeId),
    [employeeId, employees]
  );

  useEffect(() => {
    if (selectedEmployee?.branch_id) setBranchId(selectedEmployee.branch_id);
  }, [selectedEmployee]);

  function updateRule(weekday: number, patch: Partial<Rule>) {
    setRules((current) => current.map((rule) => rule.weekday === weekday ? { ...rule, ...patch } : rule));
  }

  function copyMonday() {
    const monday = rules.find((rule) => rule.weekday === 1);
    if (!monday) return;
    setRules((current) => current.map((rule) =>
      rule.weekday >= 1 && rule.weekday <= 5 ? { ...monday, weekday: rule.weekday } : rule
    ));
  }

  async function save() {
    if (!employeeId || !branchId) return setError("Selecione o funcionário e a filial.");
    if (reason.trim().length < 5) return setError("Informe o motivo da nova escala.");
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const response = await adminFetch<{ count: number }>("/api/admin/work-schedules/flexible-week", {
        method: "POST",
        body: JSON.stringify({
          employee_id: employeeId,
          branch_id: branchId,
          effective_from: effectiveFrom,
          effective_until: effectiveUntil || null,
          schedule_status: status,
          replace_existing: replaceExisting,
          change_reason: reason,
          rules
        })
      });
      setMessage(`${response.count} regra(s) diária(s) salva(s) de forma transacional. Atualize a lista abaixo para conferir.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível salvar a semana flexível.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="border-brand-200 bg-gradient-to-br from-white to-brand-50/60">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-brand-700">Escala variável por dia</p>
          <h2 className="mt-1 text-xl font-black text-slate-950">Montar semana flexível</h2>
          <p className="mt-1 max-w-3xl text-sm font-semibold text-slate-600">
            Configure entrada, saída, almoço e folga separadamente para cada dia. O conjunto inteiro é salvo ou revertido na mesma transação.
          </p>
        </div>
        <Button variant="ghost" onClick={copyMonday} disabled={loading}>
          <Copy className="h-4 w-4" /> Copiar segunda até sexta
        </Button>
      </div>

      {message ? <p className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800">{message}</p> : null}
      {error ? <p className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</p> : null}

      <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Field label="Funcionário">
          <Select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
            <option value="">Selecione</option>
            {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.full_name}</option>)}
          </Select>
        </Field>
        <Field label="Filial da jornada">
          <Select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
            <option value="">Selecione</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </Select>
        </Field>
        <Field label="Vigente desde"><Input type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} /></Field>
        <Field label="Vigente até (opcional)"><Input type="date" value={effectiveUntil} onChange={(event) => setEffectiveUntil(event.target.value)} /></Field>
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rules.map((rule) => {
          const net = rule.day_off ? 0 : calculateNetMinutes({
            expected_start_time: rule.start_time,
            expected_end_time: rule.end_time,
            ends_next_day: rule.ends_next_day,
            expected_lunch_start_time: rule.lunch_start_time || null,
            expected_lunch_end_time: rule.lunch_end_time || null,
            expected_lunch_minutes: rule.lunch_minutes
          });
          return (
            <div key={rule.weekday} className={`rounded-3xl border p-4 ${rule.day_off ? "border-slate-200 bg-slate-50" : "border-brand-200 bg-white shadow-sm"}`}>
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-black text-slate-950">{WEEKDAY_LABELS[rule.weekday]}</h3>
                <label className="flex items-center gap-2 text-xs font-black text-slate-600">
                  <input type="checkbox" checked={rule.day_off} onChange={(event) => updateRule(rule.weekday, { day_off: event.target.checked })} />
                  Folga
                </label>
              </div>
              {!rule.day_off ? (
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <Field label="Entrada"><Input type="time" value={rule.start_time} onChange={(event) => updateRule(rule.weekday, { start_time: event.target.value })} /></Field>
                  <Field label="Saída"><Input type="time" value={rule.end_time} onChange={(event) => updateRule(rule.weekday, { end_time: event.target.value })} /></Field>
                  <Field label="Início intervalo"><Input type="time" value={rule.lunch_start_time} onChange={(event) => updateRule(rule.weekday, { lunch_start_time: event.target.value })} /></Field>
                  <Field label="Fim intervalo"><Input type="time" value={rule.lunch_end_time} onChange={(event) => updateRule(rule.weekday, { lunch_end_time: event.target.value })} /></Field>
                  <label className="col-span-2 flex items-center gap-2 rounded-xl bg-slate-50 p-2 text-xs font-bold text-slate-700">
                    <input type="checkbox" checked={rule.ends_next_day} onChange={(event) => updateRule(rule.weekday, { ends_next_day: event.target.checked })} />
                    Saída ocorre no dia seguinte
                  </label>
                  <p className="col-span-2 text-xs font-black text-brand-700">
                    Carga líquida: {Number.isFinite(net) ? `${Math.floor(net / 60)}h${String(net % 60).padStart(2, "0")}` : "horário inválido"}
                  </p>
                </div>
              ) : <p className="mt-3 text-sm font-semibold text-slate-500">O dia será publicado como folga e não gerará falta.</p>}
            </div>
          );
        })}
      </div>

      <div className="mt-5 grid gap-3 lg:grid-cols-[1fr_220px]">
        <Field label="Motivo da alteração"><Input value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
        <Field label="Status">
          <Select value={status} onChange={(event) => setStatus(event.target.value as "draft" | "published")}>
            <option value="draft">Salvar como rascunho</option>
            <option value="published">Publicar agora</option>
          </Select>
        </Field>
      </div>
      <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex items-start gap-3 text-sm font-bold text-slate-700">
          <input className="mt-1 h-5 w-5" type="checkbox" checked={replaceExisting} onChange={(event) => setReplaceExisting(event.target.checked)} />
          <span>Encerrar regras futuras conflitantes a partir da nova vigência, preservando todo o histórico anterior.</span>
        </label>
        <Button onClick={save} disabled={loading}>
          {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/50 border-t-white" /> : <Save className="h-4 w-4" />}
          Salvar semana
        </Button>
      </div>
      <p className="mt-3 flex items-center gap-2 text-xs font-bold text-slate-500">
        <ShieldCheck className="h-4 w-4 text-brand-700" /> Folhas fechadas ou pagas continuam protegidas.
      </p>
    </Card>
  );
}
