"use client";

import { CalendarRange, CheckCheck, Copy, UsersRound } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { ToastMessage } from "@/components/ui/feedback";
import { adminFetch } from "@/lib/client/admin-api";
import { WEEKDAY_LABELS } from "@/lib/services/professional-schedule";
import { dateKeyInTimezone } from "@/lib/calculations";

type Option = { id: string; name?: string; full_name?: string; branch_id?: string | null };

function currentDate() {
  return dateKeyInTimezone();
}

export function ScheduleActionCenter() {
  const [branches, setBranches] = useState<Option[]>([]);
  const [employees, setEmployees] = useState<Option[]>([]);
  const [templates, setTemplates] = useState<Option[]>([]);
  const [selectedEmployees, setSelectedEmployees] = useState<string[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [startDate, setStartDate] = useState(currentDate());
  const [endDate, setEndDate] = useState("");
  const [workDays, setWorkDays] = useState([1, 2, 3, 4, 5, 6]);
  const [sourceWeek, setSourceWeek] = useState(currentDate());
  const [targetWeek, setTargetWeek] = useState(currentDate());
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      adminFetch<{ branches: Option[] }>("/api/admin/branches?status=active"),
      adminFetch<{ employees: Option[] }>("/api/admin/options/employees"),
      adminFetch<{ shiftTemplates: Option[] }>("/api/admin/shift-templates?status=active")
    ])
      .then(([branchResponse, employeeResponse, templateResponse]) => {
        setBranches(branchResponse.branches || []);
        setEmployees(employeeResponse.employees || []);
        setTemplates(templateResponse.shiftTemplates || []);
        setBranchId((current) => current || branchResponse.branches?.[0]?.id || "");
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Erro ao carregar ações em lote."));
  }, []);

  const visibleEmployees = useMemo(
    () => employees.filter((employee) => !branchId || employee.branch_id === branchId),
    [branchId, employees]
  );

  useEffect(() => {
    setSelectedEmployees((current) => current.filter((id) => visibleEmployees.some((employee) => employee.id === id)));
  }, [visibleEmployees]);

  function toggleEmployee(id: string) {
    setSelectedEmployees((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  async function applyTemplate() {
    if (!templateId || !selectedEmployees.length) {
      setError("Selecione o modelo de turno e ao menos um funcionário.");
      return;
    }
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const response = await adminFetch<{ count: number }>("/api/admin/schedule-planning/actions", {
        method: "POST",
        body: JSON.stringify({
          action: "apply_template",
          template_id: templateId,
          employee_ids: selectedEmployees,
          effective_from: startDate,
          effective_until: endDate || null,
          work_days: workDays,
          schedule_status: "draft"
        })
      });
      setMessage(`${response.count} escala(s) criada(s) como rascunho. Revise e publique na lista abaixo.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Erro ao aplicar o modelo.");
    } finally {
      setLoading(false);
    }
  }

  async function copyWeek() {
    if (!branchId) {
      setError("Selecione a filial.");
      return;
    }
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const response = await adminFetch<{ count: number }>("/api/admin/schedule-planning/actions", {
        method: "POST",
        body: JSON.stringify({
          action: "copy_week",
          branch_id: branchId,
          source_start: sourceWeek,
          target_start: targetWeek,
          employee_ids: selectedEmployees.length ? selectedEmployees : undefined
        })
      });
      setMessage(`${response.count} escala(s) copiadas como rascunho para a semana de destino.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Erro ao copiar a semana.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="overflow-hidden border-brand-100 bg-gradient-to-br from-white via-white to-brand-50/70">
      <div className="mb-5 flex items-start gap-3">
        <div className="rounded-2xl bg-brand-700 p-3 text-white"><UsersRound className="h-5 w-5" /></div>
        <div>
          <p className="text-xs font-black uppercase tracking-[0.16em] text-brand-700">Planejamento em lote</p>
          <h2 className="text-xl font-black text-slate-950">Aplicar turnos e copiar semanas</h2>
          <p className="mt-1 text-sm font-medium text-slate-600">As novas escalas são criadas como rascunho para conferência antes da publicação.</p>
        </div>
      </div>
      {message ? <ToastMessage>{message}</ToastMessage> : null}
      {error ? <ToastMessage type="error">{error}</ToastMessage> : null}
      <div className="mt-4 grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
        <div className="grid content-start gap-3 rounded-3xl border border-slate-200 bg-white p-4">
          <Field label="Filial de planejamento">
            <Select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
              <option value="">Selecione</option>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </Select>
          </Field>
          <Field label="Modelo de turno">
            <Select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
              <option value="">Selecione</option>
              {templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Vigente desde"><Input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></Field>
            <Field label="Vigente até" hint="Deixe vazio para escala recorrente."><Input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></Field>
          </div>
          <fieldset className="rounded-2xl bg-slate-50 p-3">
            <legend className="px-1 text-sm font-black text-slate-800">Dias trabalhados</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {WEEKDAY_LABELS.map((label, day) => (
                <label key={label} className="flex min-h-10 items-center gap-2 rounded-xl bg-white px-3 text-sm font-bold">
                  <input
                    type="checkbox"
                    checked={workDays.includes(day)}
                    onChange={(event) => setWorkDays((current) => event.target.checked ? [...current, day].sort() : current.filter((item) => item !== day))}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="grid content-start gap-3 rounded-3xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-black text-slate-950">Funcionários da filial</p>
              <p className="text-xs font-semibold text-slate-500">{selectedEmployees.length} selecionado(s)</p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelectedEmployees(selectedEmployees.length === visibleEmployees.length ? [] : visibleEmployees.map((employee) => employee.id))}
            >
              <CheckCheck className="h-4 w-4" />
              {selectedEmployees.length === visibleEmployees.length ? "Limpar" : "Selecionar todos"}
            </Button>
          </div>
          <div className="max-h-72 overflow-y-auto rounded-2xl bg-slate-50 p-2">
            {visibleEmployees.length ? visibleEmployees.map((employee) => (
              <label key={employee.id} className="mb-1 flex min-h-11 items-center gap-3 rounded-xl bg-white px-3 text-sm font-bold last:mb-0">
                <input type="checkbox" checked={selectedEmployees.includes(employee.id)} onChange={() => toggleEmployee(employee.id)} />
                <span className="min-w-0 truncate">{employee.full_name}</span>
              </label>
            )) : <p className="p-4 text-sm font-semibold text-slate-500">Nenhum funcionário ativo nesta filial.</p>}
          </div>
          <Button onClick={applyTemplate} loading={loading}>
            <CalendarRange className="h-4 w-4" />
            Aplicar turno aos selecionados
          </Button>
          <div className="my-1 border-t border-slate-200" />
          <p className="font-black text-slate-950">Copiar semana</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Semana de origem"><Input type="date" value={sourceWeek} onChange={(event) => setSourceWeek(event.target.value)} /></Field>
            <Field label="Semana de destino"><Input type="date" value={targetWeek} onChange={(event) => setTargetWeek(event.target.value)} /></Field>
          </div>
          <Button variant="ghost" onClick={copyWeek} loading={loading}>
            <Copy className="h-4 w-4" />
            Copiar semana para rascunho
          </Button>
        </div>
      </div>
    </Card>
  );
}
