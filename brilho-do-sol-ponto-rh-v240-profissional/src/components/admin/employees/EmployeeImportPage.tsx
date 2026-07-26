"use client";

import { Download, FileUp, ShieldCheck, UploadCloud } from "lucide-react";
import { useMemo, useState } from "react";
import { AdminShell } from "@/components/admin/AdminShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, SectionTitle } from "@/components/ui/card";
import { adminFetch, downloadAdminFile, downloadAdminPostFile } from "@/lib/client/admin-api";

export function EmployeeImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [confirmations, setConfirmations] = useState<Record<string, boolean>>({});

  const sensitiveGroups = useMemo(() => [
    { key: "salary", label: "Salário ou diária", fields: ["monthly_salary", "daily_rate", "daily_rate_mode"] },
    { key: "pin", label: "Redefinição de PIN", fields: ["pin"] },
    { key: "branch", label: "Mudança de filial", fields: ["branch_name"] },
    { key: "status", label: "Status ativo/inativo", fields: ["status"] },
    { key: "banking", label: "Dados bancários", fields: ["pix_key", "bank_name", "bank_agency", "bank_account"] },
    { key: "schedule", label: "Dias e horários da escala", fields: ["work_days", "expected_start_time", "expected_lunch_start_time", "expected_lunch_end_time", "expected_end_time"] },
    { key: "admission", label: "Data de admissão", fields: ["admission_date"] }
  ].filter((group) => rows.some((row) =>
    row.action === "update" && group.fields.some((field) => (row.present_fields || []).includes(field))
  )), [rows]);

  const sensitiveConfirmed = sensitiveGroups.every((group) => confirmations[group.key]);

  async function preview() {
    if (!file) return setError("Selecione um arquivo Excel, CSV ou PDF.");
    const form = new FormData();
    form.append("file", file);
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const data = await adminFetch<any>("/api/admin/employees/import/preview", { method: "POST", body: form });
      setRows(data.rows || []);
      setConfirmed(false);
      setConfirmations({});
      setMessage(`Prévia carregada: ${data.summary?.valid || 0} linha(s) válidas e ${data.summary?.errors || 0} com erro.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao ler arquivo.");
    } finally {
      setLoading(false);
    }
  }

  async function commit() {
    if (!rows.length) return setError("Carregue uma prévia antes de confirmar.");
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const data = await adminFetch<any>("/api/admin/employees/import/commit", {
        method: "POST",
        body: JSON.stringify({ rows, confirmations: { ...confirmations, reviewed: confirmed } })
      });
      setRows(data.rows || []);
      if (data.applied === false) {
        setError(data.message || "Nenhuma alteração foi aplicada. Corrija as linhas destacadas.");
        return;
      }
      setMessage("Importação concluída. Confira os PINs gerados e exporte o relatório antes de sair da tela.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao importar funcionários.");
    } finally {
      setLoading(false);
    }
  }

  async function exportReport(format: "pdf" | "xlsx") {
    if (!rows.length) return setError("Não há linhas para exportar.");
    const ext = format === "pdf" ? "pdf" : "xlsx";
    await downloadAdminPostFile("/api/admin/employees/import/commit", { rows, format, reportOnly: true }, `relatorio-importacao-funcionarios.${ext}`);
  }

  async function downloadTemplate() {
    await downloadAdminFile("/api/admin/employees/import/template", "modelo-importacao-funcionarios.xlsx");
  }

  function toggleImportedField(rowIndex: number, field: string, enabled: boolean) {
    setRows((current) => current.map((row, index) => {
      if (index !== rowIndex) return row;
      const present = new Set(row.present_fields || []);
      if (enabled) present.add(field);
      else present.delete(field);
      return { ...row, present_fields: [...present] };
    }));
    setConfirmed(false);
    setConfirmations({});
  }

  return (
    <AdminShell>
      <SectionTitle title="Importar funcionários" description="Cadastre equipes completas por Excel, CSV ou PDF assistido, gere PIN de 4 dígitos automaticamente e produza relatório de conferência." />
      {message ? <p className="mb-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800">{message}</p> : null}
      {error ? <p className="mb-3 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</p> : null}

      <Card className="mb-4">
        <div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
          <div className="grid gap-3">
            <div className="rounded-3xl border border-dashed border-brand-300 bg-brand-50 p-5">
              <UploadCloud className="h-8 w-8 text-brand-700" />
              <h2 className="mt-3 text-xl font-black text-slate-950">Enviar arquivo de funcionários</h2>
              <p className="mt-1 text-sm font-semibold text-slate-600">Use o modelo oficial para evitar erros. PDF é importação assistida e sempre exige revisão antes de salvar.</p>
              <input className="mt-4 w-full rounded-2xl border border-slate-200 bg-white p-3 text-sm" type="file" accept=".xlsx,.csv,.pdf" onChange={(event) => setFile(event.target.files?.[0] || null)} />
            </div>
            <div className="admin-action-row mobile-stack-actions">
              <Button onClick={preview} disabled={loading || !file}><FileUp className="h-4 w-4" /> Gerar prévia</Button>
              <Button variant="ghost" onClick={downloadTemplate}><Download className="h-4 w-4" /> Baixar modelo</Button>
            </div>
          </div>
          <div className="grid gap-3 rounded-3xl border border-slate-200 bg-white p-4">
            <h3 className="font-black text-slate-950">Fluxo seguro</h3>
            <div className="grid gap-2 text-sm font-semibold text-slate-600">
              <p><ShieldCheck className="mr-2 inline h-4 w-4 text-brand-700" /> PIN continua com 4 dígitos e é salvo com hash.</p>
              <p><ShieldCheck className="mr-2 inline h-4 w-4 text-brand-700" /> PIN gerado aparece somente no relatório inicial.</p>
              <p><ShieldCheck className="mr-2 inline h-4 w-4 text-brand-700" /> Duplicidades por matrícula/documento aparecem na prévia.</p>
              <p><ShieldCheck className="mr-2 inline h-4 w-4 text-brand-700" /> Importação registra auditoria para LGPD e RH.</p>
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-xl font-black text-slate-950">Prévia da importação</h2>
            <p className="text-sm font-semibold text-slate-500">Corrija o arquivo se houver erro. O lote é atômico: todas as linhas são aplicadas juntas ou nenhuma é alterada.</p>
          </div>
          <div className="admin-action-row mobile-stack-actions">
            <Button onClick={() => commit()} disabled={loading || !rows.length || !confirmed || !sensitiveConfirmed}>Confirmar importação</Button>
            <Button variant="ghost" onClick={() => exportReport("pdf")} disabled={!rows.length}>PDF</Button>
            <Button variant="ghost" onClick={() => exportReport("xlsx")} disabled={!rows.length}>Excel</Button>
          </div>
        </div>
        {rows.length ? (
          <div className="mb-4 grid gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-950">
            <label className="flex items-start gap-3">
              <input className="mt-1 h-5 w-5" type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
              <span>Revisei as alterações abaixo. Campos vazios de funcionários existentes serão mantidos.</span>
            </label>
            {sensitiveGroups.length ? (
              <div className="grid gap-2 border-t border-amber-200 pt-3 sm:grid-cols-2 xl:grid-cols-3">
                {sensitiveGroups.map((group) => (
                  <label key={group.key} className="flex items-center gap-2">
                    <input
                      className="h-5 w-5"
                      type="checkbox"
                      checked={Boolean(confirmations[group.key])}
                      onChange={(event) => setConfirmations((current) => ({ ...current, [group.key]: event.target.checked }))}
                    />
                    Confirmo: {group.label}
                  </label>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="admin-table-shell">
          <table className="w-full min-w-[1320px] text-left text-sm">
            <thead className="bg-brand-700 text-xs uppercase text-white">
              <tr><th className="p-3">Linha</th><th className="p-3">Matrícula</th><th className="p-3">Funcionário</th><th className="p-3">Filial</th><th className="p-3">Cargo</th><th className="p-3">Ação</th><th className="p-3">Alterações</th><th className="p-3">PIN</th><th className="p-3">Status</th><th className="p-3">Avisos/erros</th></tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={`${row.rowNumber}-${index}`} className="border-b border-slate-100 odd:bg-white even:bg-brand-50/40">
                  <td className="p-3 font-bold">{row.rowNumber}</td>
                  <td className="p-3">{row.registration_code || "-"}</td>
                  <td className="p-3 font-black text-slate-950">{row.full_name || "-"}</td>
                  <td className="p-3">{row.branch_name || "-"}</td>
                  <td className="p-3">{row.role || "-"}</td>
                  <td className="p-3"><Badge tone={row.action === "update" ? "blue" : row.action === "skip" ? "red" : "green"}>{row.action || "create"}</Badge></td>
                  <td className="max-w-[300px] p-3 text-xs font-semibold text-slate-600">
                    {row.changes?.length
                      ? row.changes.map((change: any) => (
                          <label key={change.field} className="mb-1 flex items-start gap-2">
                            <input
                              className="mt-0.5 h-4 w-4"
                              type="checkbox"
                              checked={(row.present_fields || []).includes(change.field)}
                              onChange={(event) => toggleImportedField(index, change.field, event.target.checked)}
                            />
                            <span>{change.field}: {String(change.current ?? "vazio")} → {String(change.incoming ?? "vazio")}</span>
                          </label>
                        ))
                      : row.action === "update" ? "Nenhuma mudança nos campos informados" : "Novo cadastro"}
                  </td>
                  <td className="p-3 font-black text-brand-800">{row.generated_pin || row.pin || (row.action === "update" ? "Mantido" : "Será gerado")}</td>
                  <td className="p-3"><Badge tone={row.errors?.length ? "red" : "green"}>{row.errors?.length ? "Erro" : "OK"}</Badge></td>
                  <td className="max-w-[360px] p-3 text-xs font-semibold text-slate-600">{[...(row.errors || []), ...(row.warnings || [])].join(" | ") || "-"}</td>
                </tr>
              ))}
              {!rows.length ? <tr><td colSpan={10} className="p-10 text-center text-slate-500">Envie um arquivo para visualizar a prévia.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </Card>
    </AdminShell>
  );
}
