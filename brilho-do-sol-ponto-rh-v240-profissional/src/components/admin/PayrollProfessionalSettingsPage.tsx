"use client";

import { Calculator, CheckCircle2, FileCheck2, RefreshCw, Save, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminShell } from "@/components/admin/AdminShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, SectionTitle } from "@/components/ui/card";
import { ToastMessage } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { adminFetch } from "@/lib/client/admin-api";

const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Fortaleza",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
}).format(new Date());

const emptyRule = {
  name: "",
  branch_id: "",
  collective_agreement_id: "",
  effective_from: today,
  effective_until: "",
  regular_overtime_multiplier: 1.5,
  holiday_overtime_multiplier: 2,
  sunday_overtime_multiplier: 2,
  night_additional_rate: 20,
  night_start_time: "22:00",
  night_end_time: "05:00",
  night_hour_minutes: 52.5,
  salary_proration_method: "fixed_30",
  absence_day_divisor: 30,
  fgts_rate: 8,
  status: "draft",
  version: 1
};

export function PayrollProfessionalSettingsPage() {
  const [legalTables, setLegalTables] = useState<any[]>([]);
  const [ruleSets, setRuleSets] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [profile, setProfile] = useState<any>(null);
  const [selectedEmployee, setSelectedEmployee] = useState("");
  const [contract, setContract] = useState({
    salary_hour_divisor: "",
    salary_day_divisor: "30",
    weekly_hours: "",
    monthly_hours: "",
    fgts_rate: "",
    payroll_rule_set_id: "",
    effective_from: today,
    change_reason: ""
  });
  const [ruleForm, setRuleForm] = useState<any>(emptyRule);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const isMaster = profile?.role === "master_admin" || profile?.is_master;

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [legal, rules, employeeOptions, branchOptions, me] = await Promise.all([
        adminFetch<any>("/api/admin/payroll-legal-tables"),
        adminFetch<any>("/api/admin/payroll-rule-sets"),
        adminFetch<any>("/api/admin/options/employees"),
        adminFetch<any>("/api/admin/options/branches?status=all"),
        adminFetch<any>("/api/admin/me")
      ]);
      setLegalTables(legal.legalTables || []);
      setRuleSets(rules.ruleSets || []);
      setEmployees(employeeOptions.employees || []);
      setBranches(branchOptions.branches || []);
      setProfile(me.admin || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar parâmetros da folha.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const selectedEmployeeData = useMemo(
    () => employees.find((employee) => employee.id === selectedEmployee),
    [employees, selectedEmployee]
  );

  function chooseEmployee(employeeId: string) {
    setSelectedEmployee(employeeId);
    const employee = employees.find((item) => item.id === employeeId);
    if (!employee) return;
    setContract({
      salary_hour_divisor: String(employee.salary_hour_divisor || employee.monthly_hours || ""),
      salary_day_divisor: String(employee.salary_day_divisor || 30),
      weekly_hours: String(employee.weekly_hours || ""),
      monthly_hours: String(employee.monthly_hours || employee.salary_hour_divisor || ""),
      fgts_rate: String(employee.fgts_rate ?? ""),
      payroll_rule_set_id: employee.payroll_rule_set_id || "",
      effective_from: today,
      change_reason: ""
    });
  }

  async function homologateTable(table: any) {
    if (!isMaster) return setError("Somente o administrador master pode homologar parâmetros legais.");
    if (!window.confirm(`Confirma que a contabilidade conferiu a tabela "${table.name}" e autorizou seu uso?`)) return;
    setLoading(true);
    try {
      await adminFetch("/api/admin/payroll-legal-tables", {
        method: "PATCH",
        body: JSON.stringify({
          id: table.id,
          status: table.status === "homologated" ? "draft" : "homologated",
          confirmation: "CONFIRMO A VALIDAÇÃO CONTÁBIL"
        })
      });
      setMessage("Status da tabela legal atualizado com auditoria.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao homologar tabela.");
    } finally {
      setLoading(false);
    }
  }

  async function saveContract() {
    if (!selectedEmployee) return setError("Selecione um funcionário.");
    setLoading(true);
    setError("");
    try {
      await adminFetch("/api/admin/employee-contract-rules", {
        method: "POST",
        body: JSON.stringify({
          employee_id: selectedEmployee,
          salary_hour_divisor: Number(contract.salary_hour_divisor),
          salary_day_divisor: Number(contract.salary_day_divisor),
          weekly_hours: contract.weekly_hours ? Number(contract.weekly_hours) : null,
          monthly_hours: contract.monthly_hours ? Number(contract.monthly_hours) : null,
          fgts_rate: contract.fgts_rate ? Number(contract.fgts_rate) : null,
          payroll_rule_set_id: contract.payroll_rule_set_id || null,
          effective_from: contract.effective_from,
          effective_until: null,
          status: isMaster ? "homologated" : "draft",
          change_reason: contract.change_reason
        })
      });
      setMessage(isMaster
        ? "Regra contratual homologada e versionada."
        : "Regra contratual salva como rascunho para homologação do master.");
      setContract((current) => ({ ...current, change_reason: "" }));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar regra contratual.");
    } finally {
      setLoading(false);
    }
  }

  async function saveRuleSet() {
    setLoading(true);
    setError("");
    try {
      await adminFetch("/api/admin/payroll-rule-sets", {
        method: "POST",
        body: JSON.stringify({
          ...ruleForm,
          branch_id: ruleForm.branch_id || null,
          collective_agreement_id: null,
          effective_until: ruleForm.effective_until || null,
          status: isMaster ? ruleForm.status : "draft"
        })
      });
      setMessage("Conjunto de regras criado e versionado.");
      setRuleForm(emptyRule);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao criar conjunto de regras.");
    } finally {
      setLoading(false);
    }
  }

  async function homologateRuleSet(rule: any) {
    if (!isMaster) return setError("Somente o administrador master pode homologar regras.");
    if (!window.confirm(`Homologar "${rule.name}" após conferência da vigência e dos multiplicadores?`)) return;
    setLoading(true);
    setError("");
    try {
      await adminFetch("/api/admin/payroll-rule-sets", {
        method: "PUT",
        body: JSON.stringify({
          id: rule.id,
          name: rule.name,
          branch_id: rule.branch_id,
          collective_agreement_id: rule.collective_agreement_id,
          effective_from: rule.effective_from,
          effective_until: rule.effective_until,
          regular_overtime_multiplier: rule.regular_overtime_multiplier,
          holiday_overtime_multiplier: rule.holiday_overtime_multiplier,
          sunday_overtime_multiplier: rule.sunday_overtime_multiplier,
          night_additional_rate: rule.night_additional_rate,
          night_start_time: String(rule.night_start_time).slice(0, 8),
          night_end_time: String(rule.night_end_time).slice(0, 8),
          night_hour_minutes: rule.night_hour_minutes,
          salary_proration_method: rule.salary_proration_method,
          absence_day_divisor: rule.absence_day_divisor,
          fgts_rate: rule.fgts_rate,
          status: "homologated",
          version: rule.version
        })
      });
      setMessage("Regra homologada com auditoria.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao homologar regra.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AdminShell>
      <SectionTitle
        title="Regras profissionais da folha"
        description="Homologue tabelas legais, defina divisores contratuais e versione regras de horas extras, domingos, feriados e trabalho noturno."
      />
      {message ? <ToastMessage>{message}</ToastMessage> : null}
      {error ? <ToastMessage type="error">{error}</ToastMessage> : null}

      <Card className="mb-4 border-amber-200 bg-amber-50">
        <div className="flex gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <h2 className="font-black text-amber-950">Homologação contábil obrigatória</h2>
            <p className="mt-1 text-sm font-semibold leading-6 text-amber-900">
              Parâmetros em rascunho não entram no cálculo legal. A folha continua bloqueada até INSS, IRRF, FGTS e divisores serem conferidos para a competência.
            </p>
          </div>
        </div>
      </Card>

      <section className="mb-4 grid gap-4 xl:grid-cols-3">
        {legalTables.map((table) => (
          <Card key={table.id} className="flex h-full flex-col">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.14em] text-brand-700">{table.table_type}</p>
                <h2 className="mt-1 text-lg font-black text-slate-950">{table.name}</h2>
              </div>
              <Badge tone={table.status === "homologated" ? "green" : table.status === "inactive" ? "neutral" : "yellow"}>
                {table.status === "homologated" ? "Homologada" : table.status === "inactive" ? "Inativa" : "Rascunho"}
              </Badge>
            </div>
            <div className="mt-3 grid gap-2 text-sm font-semibold text-slate-600">
              <p>Vigência: {table.competence_start}{table.competence_end ? ` a ${table.competence_end}` : " em diante"}</p>
              <p>Versão: {table.version}</p>
              <p>{table.payroll_legal_brackets?.length || 0} faixa(s) cadastrada(s)</p>
              {table.payroll_legal_brackets?.map((bracket: any) => <p key={bracket.id} className="rounded-xl bg-slate-50 px-3 py-2 text-xs">Faixa {bracket.sequence}: {Number(bracket.minimum_value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} a {bracket.maximum_value === null ? "sem teto" : Number(bracket.maximum_value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} • {Number(bracket.rate)}%</p>)}
              {table.source_url ? <a className="font-black text-brand-700 underline decoration-brand-200 underline-offset-4" href={table.source_url} target="_blank" rel="noreferrer">Abrir fonte oficial</a> : null}
            </div>
            <div className="mt-auto pt-4">
              <Button
                className="w-full"
                size="sm"
                variant={table.status === "homologated" ? "ghost" : "secondary"}
                disabled={!isMaster || loading}
                onClick={() => homologateTable(table)}
              >
                <FileCheck2 className="h-4 w-4" />
                {table.status === "homologated" ? "Retornar a rascunho" : "Homologar após conferência"}
              </Button>
            </div>
          </Card>
        ))}
      </section>

      <div className="grid gap-4 2xl:grid-cols-[0.95fr_1.05fr]">
        <Card>
          <div className="mb-4 flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-brand-700 text-white"><Calculator className="h-5 w-5" /></span>
            <div>
              <h2 className="text-xl font-black text-slate-950">Regra contratual do funcionário</h2>
              <p className="text-sm font-semibold text-slate-500">O divisor substitui o cálculo legado baseado apenas na carga diária.</p>
            </div>
          </div>
          <div className="grid gap-3">
            <Field label="Funcionário">
              <Select value={selectedEmployee} onChange={(event) => chooseEmployee(event.target.value)}>
                <option value="">Selecione</option>
                {employees.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.full_name} — {employee.branch_name}
                  </option>
                ))}
              </Select>
            </Field>
            {selectedEmployeeData ? (
              <div className="rounded-2xl bg-brand-50 p-3 text-sm font-bold text-brand-900">
                {selectedEmployeeData.role} • {selectedEmployeeData.employment_type} • divisor atual: {selectedEmployeeData.salary_hour_divisor || "não homologado"}
              </div>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Divisor da hora"><Input type="number" step="0.01" value={contract.salary_hour_divisor} onChange={(event) => setContract({ ...contract, salary_hour_divisor: event.target.value })} /></Field>
              <Field label="Divisor diário"><Input type="number" step="0.01" value={contract.salary_day_divisor} onChange={(event) => setContract({ ...contract, salary_day_divisor: event.target.value })} /></Field>
              <Field label="Horas semanais"><Input type="number" step="0.01" value={contract.weekly_hours} onChange={(event) => setContract({ ...contract, weekly_hours: event.target.value })} /></Field>
              <Field label="Horas mensais"><Input type="number" step="0.01" value={contract.monthly_hours} onChange={(event) => setContract({ ...contract, monthly_hours: event.target.value })} /></Field>
              <Field label="FGTS individual (%)"><Input type="number" step="0.01" value={contract.fgts_rate} placeholder="Vazio usa a regra da filial" onChange={(event) => setContract({ ...contract, fgts_rate: event.target.value })} /></Field>
            </div>
            <Field label="Conjunto de regras">
              <Select value={contract.payroll_rule_set_id} onChange={(event) => setContract({ ...contract, payroll_rule_set_id: event.target.value })}>
                <option value="">Sem conjunto homologado</option>
                {ruleSets.filter((rule) => rule.status === "homologated").map((rule) => <option key={rule.id} value={rule.id}>{rule.name}</option>)}
              </Select>
            </Field>
            <Field label="Início da vigência"><Input type="date" value={contract.effective_from} onChange={(event) => setContract({ ...contract, effective_from: event.target.value })} /></Field>
            <Field label="Motivo obrigatório"><Textarea value={contract.change_reason} onChange={(event) => setContract({ ...contract, change_reason: event.target.value })} placeholder="Ex.: divisor e jornada conferidos pela contabilidade." /></Field>
            <Button onClick={saveContract} loading={loading} disabled={!selectedEmployee || contract.change_reason.trim().length < 8}>
              <Save className="h-4 w-4" />Salvar regra versionada
            </Button>
          </div>
        </Card>

        <Card>
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black text-slate-950">Novo conjunto de regras</h2>
              <p className="text-sm font-semibold text-slate-500">Regras globais ou específicas por filial.</p>
            </div>
            <Button size="sm" variant="ghost" onClick={load} loading={loading}><RefreshCw className="h-4 w-4" /></Button>
          </div>
          <div className="grid gap-3">
            <Field label="Nome"><Input value={ruleForm.name} onChange={(event) => setRuleForm({ ...ruleForm, name: event.target.value })} placeholder="Ex.: Convenção supermercados 2026" /></Field>
            <Field label="Filial">
              <Select value={ruleForm.branch_id} onChange={(event) => setRuleForm({ ...ruleForm, branch_id: event.target.value })}>
                <option value="">Todas as unidades</option>
                {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
              </Select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <Field label="Extra normal"><Input type="number" step="0.01" value={ruleForm.regular_overtime_multiplier} onChange={(event) => setRuleForm({ ...ruleForm, regular_overtime_multiplier: event.target.value })} /></Field>
              <Field label="Extra em feriado"><Input type="number" step="0.01" value={ruleForm.holiday_overtime_multiplier} onChange={(event) => setRuleForm({ ...ruleForm, holiday_overtime_multiplier: event.target.value })} /></Field>
              <Field label="Extra no domingo"><Input type="number" step="0.01" value={ruleForm.sunday_overtime_multiplier} onChange={(event) => setRuleForm({ ...ruleForm, sunday_overtime_multiplier: event.target.value })} /></Field>
              <Field label="Adicional noturno (%)"><Input type="number" step="0.01" value={ruleForm.night_additional_rate} onChange={(event) => setRuleForm({ ...ruleForm, night_additional_rate: event.target.value })} /></Field>
              <Field label="Início noturno"><Input type="time" value={ruleForm.night_start_time} onChange={(event) => setRuleForm({ ...ruleForm, night_start_time: event.target.value })} /></Field>
              <Field label="Fim noturno"><Input type="time" value={ruleForm.night_end_time} onChange={(event) => setRuleForm({ ...ruleForm, night_end_time: event.target.value })} /></Field>
              <Field label="Minutos da hora noturna"><Input type="number" step="0.1" value={ruleForm.night_hour_minutes} onChange={(event) => setRuleForm({ ...ruleForm, night_hour_minutes: event.target.value })} /></Field>
              <Field label="Divisor da falta"><Input type="number" step="0.01" value={ruleForm.absence_day_divisor} onChange={(event) => setRuleForm({ ...ruleForm, absence_day_divisor: event.target.value })} /></Field>
              <Field label="FGTS padrão (%)"><Input type="number" step="0.01" value={ruleForm.fgts_rate} onChange={(event) => setRuleForm({ ...ruleForm, fgts_rate: event.target.value })} /></Field>
              <Field label="Proporcionalidade">
                <Select value={ruleForm.salary_proration_method} onChange={(event) => setRuleForm({ ...ruleForm, salary_proration_method: event.target.value })}>
                  <option value="fixed_30">Salário / 30</option>
                  <option value="calendar_period">Dias do período</option>
                  <option value="eligible_days">Dias elegíveis</option>
                </Select>
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Vigência inicial"><Input type="date" value={ruleForm.effective_from} onChange={(event) => setRuleForm({ ...ruleForm, effective_from: event.target.value })} /></Field>
              <Field label="Vigência final"><Input type="date" value={ruleForm.effective_until} onChange={(event) => setRuleForm({ ...ruleForm, effective_until: event.target.value })} /></Field>
            </div>
            {isMaster ? (
              <label className="flex min-h-11 items-center gap-3 rounded-xl border border-slate-200 px-3 text-sm font-bold">
                <input type="checkbox" checked={ruleForm.status === "homologated"} onChange={(event) => setRuleForm({ ...ruleForm, status: event.target.checked ? "homologated" : "draft" })} />
                Homologar após conferência contábil
              </label>
            ) : null}
            <Button onClick={saveRuleSet} loading={loading} disabled={ruleForm.name.trim().length < 3}>
              <CheckCircle2 className="h-4 w-4" />Criar conjunto versionado
            </Button>
          </div>
        </Card>
      </div>

      <Card className="mt-4">
        <h2 className="mb-3 text-xl font-black text-slate-950">Regras cadastradas</h2>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {ruleSets.map((rule) => (
            <div key={rule.id} className="rounded-2xl border border-slate-200 p-4">
              <div className="flex items-start justify-between gap-3">
                <strong className="text-slate-950">{rule.name}</strong>
                <Badge tone={rule.status === "homologated" ? "green" : "yellow"}>{rule.status}</Badge>
              </div>
              <p className="mt-2 text-sm font-semibold text-slate-600">{rule.branches?.name || "Todas as unidades"} • versão {rule.version}</p>
              <p className="mt-1 text-xs font-bold text-slate-500">Extra {rule.regular_overtime_multiplier}× • feriado {rule.holiday_overtime_multiplier}× • noturno {rule.night_additional_rate}%</p>
              {rule.status === "draft" && isMaster ? <Button className="mt-3 w-full" size="sm" variant="secondary" disabled={loading} onClick={() => homologateRuleSet(rule)}><FileCheck2 className="h-4 w-4" />Homologar rascunho</Button> : null}
            </div>
          ))}
          {!ruleSets.length ? <p className="text-sm font-semibold text-slate-500">Nenhuma regra cadastrada.</p> : null}
        </div>
      </Card>
    </AdminShell>
  );
}
