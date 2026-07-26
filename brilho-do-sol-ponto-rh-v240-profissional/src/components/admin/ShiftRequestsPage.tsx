"use client";

import { CheckCircle2, Plus, Save, XCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AdminShell } from "@/components/admin/AdminShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, SectionTitle } from "@/components/ui/card";
import { EmptyState, LoadingState, ToastMessage } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { DesktopTableShell, MobileCardList } from "@/components/ui/mobile";
import { adminFetch } from "@/lib/client/admin-api";
import { dateKeyInTimezone } from "@/lib/calculations";

type Option = { id: string; name?: string; full_name?: string };
type ShiftRequest = {
  id: string;
  employee_id: string;
  branch_id: string;
  request_date: string;
  request_type: string;
  reason: string;
  status: string;
  admin_observation?: string | null;
  applied_schedule_id?: string | null;
  employees?: { full_name?: string };
  branches?: { name?: string };
  target_branch?: { name?: string };
};

const requestTypeOptions = [
  ["troca_turno", "Troca de turno"],
  ["troca_funcionario", "Troca entre funcionários"],
  ["mudanca_horario", "Mudança de horário"],
  ["mudanca_almoco", "Mudança de almoço"],
  ["folga", "Solicitação de folga"],
  ["outra_filial", "Trabalho em outra filial"],
  ["cobertura_ausencia", "Cobertura de ausência"],
  ["alteracao_temporaria", "Alteração temporária"],
  ["ajuste_retroativo", "Ajuste retroativo"]
] as const;

function requestTypeLabel(value: string) {
  return requestTypeOptions.find(([id]) => id === value)?.[1] || value;
}

function statusBadge(status: string) {
  if (status.includes("approved")) return <Badge tone="green">Aprovada e aplicada</Badge>;
  if (status === "rejected") return <Badge tone="red">Rejeitada</Badge>;
  if (status === "canceled") return <Badge tone="neutral">Cancelada</Badge>;
  return <Badge tone="yellow">Pendente</Badge>;
}

export function ShiftRequestsPage() {
  const [requests, setRequests] = useState<ShiftRequest[]>([]);
  const [employees, setEmployees] = useState<Option[]>([]);
  const [branches, setBranches] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [decision, setDecision] = useState<{ request: ShiftRequest; type: "approve" | "reject" } | null>(null);
  const [observation, setObservation] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    employee_id: "",
    branch_id: "",
    request_date: dateKeyInTimezone(),
    request_type: "mudanca_horario",
    target_branch_id: "",
    reason: "",
    expected_start_time: "08:00",
    expected_end_time: "17:00",
    expected_lunch_start_time: "12:00",
    expected_lunch_end_time: "13:00",
    ends_next_day: false
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [requestResponse, employeeResponse, branchResponse] = await Promise.all([
        adminFetch<{ requests: ShiftRequest[] }>("/api/admin/shift-requests?pageSize=100"),
        adminFetch<{ employees: Option[] }>("/api/admin/options/employees"),
        adminFetch<{ branches: Option[] }>("/api/admin/branches?status=active")
      ]);
      setRequests(requestResponse.requests || []);
      setEmployees(employeeResponse.employees || []);
      setBranches(branchResponse.branches || []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Erro ao carregar solicitações.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function createRequest() {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await adminFetch("/api/admin/shift-requests", {
        method: "POST",
        body: JSON.stringify({
          employee_id: form.employee_id,
          branch_id: form.branch_id,
          request_date: form.request_date,
          request_type: form.request_type,
          target_branch_id: form.target_branch_id || null,
          effective_from: form.request_date,
          effective_until: form.request_date,
          reason: form.reason,
          requested_schedule: {
            branch_id: form.target_branch_id || form.branch_id,
            specific_date: form.request_date,
            expected_start_time: form.expected_start_time,
            expected_end_time: form.expected_end_time,
            expected_lunch_start_time: form.expected_lunch_start_time,
            expected_lunch_end_time: form.expected_lunch_end_time,
            ends_next_day: form.ends_next_day,
            work_days: [new Date(`${form.request_date}T12:00:00Z`).getUTCDay()],
            title: requestTypeLabel(form.request_type)
          }
        })
      });
      setMessage("Solicitação criada e enviada para decisão.");
      setShowForm(false);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Erro ao criar solicitação.");
    } finally {
      setSaving(false);
    }
  }

  async function applyDecision() {
    if (!decision) return;
    if (decision.type === "reject" && observation.trim().length < 3) {
      setError("Informe o motivo da rejeição.");
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await adminFetch<{ message: string }>("/api/admin/shift-requests", {
        method: "PUT",
        body: JSON.stringify({
          id: decision.request.id,
          decision: decision.type,
          admin_observation: observation
        })
      });
      setMessage(response.message);
      setDecision(null);
      setObservation("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Erro ao aplicar decisão.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminShell>
      <div className="grid gap-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <SectionTitle
            title="Trocas e alterações de jornada"
            description="A aprovação valida e aplica a alteração real à escala, cria autorização de filial quando necessária e registra auditoria."
          />
          <Button onClick={() => setShowForm(true)}><Plus className="h-4 w-4" />Nova solicitação</Button>
        </div>
        {message ? <ToastMessage>{message}</ToastMessage> : null}
        {error ? <ToastMessage type="error">{error}</ToastMessage> : null}

        {showForm ? (
          <Card>
            <div className="mb-4">
              <p className="text-xs font-black uppercase tracking-[0.16em] text-brand-700">Alteração controlada</p>
              <h2 className="text-xl font-black text-slate-950">Criar solicitação de jornada</h2>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <Field label="Funcionário">
                <Select value={form.employee_id} onChange={(event) => setForm((current) => ({ ...current, employee_id: event.target.value }))}>
                  <option value="">Selecione</option>
                  {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.full_name}</option>)}
                </Select>
              </Field>
              <Field label="Filial atual">
                <Select value={form.branch_id} onChange={(event) => setForm((current) => ({ ...current, branch_id: event.target.value }))}>
                  <option value="">Selecione</option>
                  {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                </Select>
              </Field>
              <Field label="Tipo de solicitação">
                <Select value={form.request_type} onChange={(event) => setForm((current) => ({ ...current, request_type: event.target.value }))}>
                  {requestTypeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Data da alteração"><Input type="date" value={form.request_date} onChange={(event) => setForm((current) => ({ ...current, request_date: event.target.value }))} /></Field>
              <Field label="Nova filial (se aplicável)">
                <Select value={form.target_branch_id} onChange={(event) => setForm((current) => ({ ...current, target_branch_id: event.target.value }))}>
                  <option value="">Manter filial atual</option>
                  {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                </Select>
              </Field>
              <label className="flex min-h-11 items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold">
                <input type="checkbox" checked={form.ends_next_day} onChange={(event) => setForm((current) => ({ ...current, ends_next_day: event.target.checked }))} />
                Saída no dia seguinte
              </label>
              <Field label="Nova entrada"><Input type="time" value={form.expected_start_time} onChange={(event) => setForm((current) => ({ ...current, expected_start_time: event.target.value }))} /></Field>
              <Field label="Nova saída"><Input type="time" value={form.expected_end_time} onChange={(event) => setForm((current) => ({ ...current, expected_end_time: event.target.value }))} /></Field>
              <Field label="Novo início do almoço"><Input type="time" value={form.expected_lunch_start_time} onChange={(event) => setForm((current) => ({ ...current, expected_lunch_start_time: event.target.value }))} /></Field>
              <Field label="Novo fim do almoço"><Input type="time" value={form.expected_lunch_end_time} onChange={(event) => setForm((current) => ({ ...current, expected_lunch_end_time: event.target.value }))} /></Field>
              <div className="md:col-span-2 xl:col-span-3">
                <Field label="Motivo e contexto"><Textarea value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))} placeholder="Explique a necessidade da alteração." /></Field>
              </div>
            </div>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <Button onClick={createRequest} loading={saving}><Save className="h-4 w-4" />Enviar solicitação</Button>
              <Button variant="ghost" onClick={() => setShowForm(false)}>Cancelar</Button>
            </div>
          </Card>
        ) : null}

        <Card>
          {loading ? <LoadingState title="Carregando solicitações" description="Consultando histórico e decisões..." /> : null}
          {!loading && !requests.length ? <EmptyState description="Nenhuma solicitação encontrada." /> : null}
          {!loading && requests.length ? (
            <>
              <MobileCardList>
                {requests.map((request) => (
                  <article key={request.id} className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="truncate font-black text-slate-950">{request.employees?.full_name || "Funcionário"}</h3>
                        <p className="text-xs font-semibold text-slate-500">{requestTypeLabel(request.request_type)} · {request.request_date}</p>
                      </div>
                      {statusBadge(request.status)}
                    </div>
                    <p className="mt-3 rounded-2xl bg-slate-50 p-3 text-sm font-medium text-slate-700">{request.reason}</p>
                    {request.status === "pending" ? (
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <Button size="sm" variant="success" onClick={() => setDecision({ request, type: "approve" })}><CheckCircle2 className="h-4 w-4" />Aprovar e aplicar</Button>
                        <Button size="sm" variant="danger" onClick={() => setDecision({ request, type: "reject" })}><XCircle className="h-4 w-4" />Rejeitar</Button>
                      </div>
                    ) : null}
                  </article>
                ))}
              </MobileCardList>
              <DesktopTableShell>
                <div className="admin-table-shell">
                  <table className="w-full min-w-[900px] text-left text-sm">
                    <thead><tr className="bg-brand-700 text-xs uppercase text-white">
                      <th className="px-3 py-3">Funcionário</th><th className="px-3 py-3">Tipo</th><th className="px-3 py-3">Data</th>
                      <th className="px-3 py-3">Filial</th><th className="px-3 py-3">Motivo</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Decisão</th>
                    </tr></thead>
                    <tbody>{requests.map((request) => (
                      <tr key={request.id} className="border-b border-slate-100 odd:bg-white even:bg-brand-50/40">
                        <td className="px-3 py-3 font-black">{request.employees?.full_name || "-"}</td>
                        <td className="px-3 py-3">{requestTypeLabel(request.request_type)}</td>
                        <td className="px-3 py-3">{request.request_date}</td>
                        <td className="px-3 py-3">{request.target_branch?.name || request.branches?.name || "-"}</td>
                        <td className="max-w-xs px-3 py-3">{request.reason}</td>
                        <td className="px-3 py-3">{statusBadge(request.status)}</td>
                        <td className="px-3 py-3">
                          {request.status === "pending" ? <div className="flex gap-2">
                            <Button size="sm" variant="success" onClick={() => setDecision({ request, type: "approve" })}>Aprovar e aplicar</Button>
                            <Button size="sm" variant="danger" onClick={() => setDecision({ request, type: "reject" })}>Rejeitar</Button>
                          </div> : request.applied_schedule_id ? <span className="text-xs font-bold text-emerald-700">Escala atualizada</span> : "-"}
                        </td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </DesktopTableShell>
            </>
          ) : null}
        </Card>

        {decision ? (
          <div className="fixed inset-0 z-50 grid place-items-end bg-slate-950/45 backdrop-blur-sm sm:place-items-center sm:p-4">
            <div className="w-full max-w-lg rounded-t-[2rem] bg-white p-5 shadow-2xl sm:rounded-3xl">
              <div className="flex items-start gap-3">
                <div className={`rounded-2xl p-3 ${decision.type === "approve" ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>
                  {decision.type === "approve" ? <CheckCircle2 className="h-5 w-5" /> : <XCircle className="h-5 w-5" />}
                </div>
                <div>
                  <h2 className="text-xl font-black text-slate-950">{decision.type === "approve" ? "Aprovar e aplicar alteração?" : "Rejeitar solicitação?"}</h2>
                  <p className="mt-1 text-sm font-medium text-slate-600">
                    {decision.type === "approve"
                      ? "A aprovação criará a escala efetiva e, se necessário, a autorização para outra filial."
                      : "A escala atual será mantida e o motivo ficará no histórico."}
                  </p>
                </div>
              </div>
              <div className="mt-4">
                <Field label={decision.type === "reject" ? "Motivo da rejeição" : "Observação da aprovação"}>
                  <Textarea value={observation} onChange={(event) => setObservation(event.target.value)} />
                </Field>
              </div>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-end">
                <Button variant="ghost" onClick={() => { setDecision(null); setObservation(""); }}>Cancelar</Button>
                <Button variant={decision.type === "approve" ? "success" : "danger"} onClick={applyDecision} loading={saving}>
                  {decision.type === "approve" ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                  {decision.type === "approve" ? "Aprovar e aplicar" : "Confirmar rejeição"}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </AdminShell>
  );
}
