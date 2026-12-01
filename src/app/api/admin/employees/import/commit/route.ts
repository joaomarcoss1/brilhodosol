import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { canAccessBranch } from "@/lib/server/branch-permissions";
import { dateKeyInTimezone, normalizeMoney } from "@/lib/calculations";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { hashPin } from "@/lib/server/pin";
import { buildImportReportTable, generatePin4, type ImportRow } from "@/lib/services/employee-import";
import { createPdfBuffer, createXlsxBuffer, fileResponse } from "@/lib/server/exporters";
import { requirePermission } from "@/lib/server/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_IMPORT_ROWS = 1000;
type ImportConfirmations = {
  reviewed?: boolean;
  salary?: boolean;
  pin?: boolean;
  branch?: boolean;
  status?: boolean;
  banking?: boolean;
  schedule?: boolean;
  admission?: boolean;
};

const sensitiveImportGroups: Array<{ key: keyof ImportConfirmations; fields: string[]; label: string }> = [
  { key: "salary", fields: ["monthly_salary", "daily_rate", "daily_rate_mode"], label: "salário/diária" },
  { key: "pin", fields: ["pin"], label: "PIN" },
  { key: "branch", fields: ["branch_name"], label: "filial" },
  { key: "status", fields: ["status"], label: "status ativo/inativo" },
  { key: "banking", fields: ["pix_key", "bank_name", "bank_agency", "bank_account"], label: "dados bancários" },
  { key: "schedule", fields: ["work_days", "expected_start_time", "expected_lunch_start_time", "expected_lunch_end_time", "expected_end_time"], label: "escala" },
  { key: "admission", fields: ["admission_date"], label: "data de admissão" }
];

function safeImportBatchSummary(rows: ImportRow[]) {
  return rows.map((row) => ({
    row_number: row.rowNumber,
    action: row.action || "skip",
    branch_id: row.branch_id || null,
    succeeded: !row.errors.length && ["create", "update"].includes(String(row.action)),
    error_codes: row.errors.map((_, index) => `row_error_${index + 1}`),
    warning_count: row.warnings.length
  }));
}

function payloadFromRow(row: ImportRow, pinHash?: string) {
  const payload: any = {
    registration_code: row.registration_code || null,
    full_name: row.full_name,
    document: row.document || null,
    phone: row.phone || null,
    role: row.role,
    sector: row.sector || null,
    branch_id: row.branch_id,
    employment_type: row.employment_type || "mensalista",
    monthly_salary: normalizeMoney(row.monthly_salary || 0),
    daily_rate: row.daily_rate === null || row.daily_rate === undefined ? null : normalizeMoney(row.daily_rate),
    daily_rate_mode: row.daily_rate_mode || "automatic",
    pix_key: row.pix_key || null,
    bank_name: row.bank_name || null,
    bank_agency: row.bank_agency || null,
    bank_account: row.bank_account || null,
    active: row.status !== "inactive",
    admission_date: row.admission_date || dateKeyInTimezone(),
    work_days: row.work_days?.length ? row.work_days : [1, 2, 3, 4, 5, 6],
    payment_day: row.payment_day || null,
    expected_start_time: row.expected_start_time || "08:00",
    expected_lunch_start_time: row.expected_lunch_start_time || null,
    expected_lunch_end_time: row.expected_lunch_end_time || null,
    expected_end_time: row.expected_end_time || "17:00",
    expected_daily_minutes: 480,
    expected_lunch_minutes: 60,
    allow_overtime: true
  };
  if (pinHash) payload.pin_hash = pinHash;
  return payload;
}

const importPatchFields = new Set([
  "registration_code", "full_name", "document", "phone", "role", "sector",
  "branch_name", "employment_type", "monthly_salary", "daily_rate",
  "daily_rate_mode", "pix_key", "bank_name", "bank_agency", "bank_account",
  "admission_date", "status", "work_days", "payment_day",
  "expected_start_time", "expected_lunch_start_time",
  "expected_lunch_end_time", "expected_end_time"
]);

function patchFromExistingImport(row: ImportRow) {
  const present = new Set((row.present_fields || []).filter((field) => importPatchFields.has(field)));
  const patch: Record<string, unknown> = {};
  const directFields: Array<keyof ImportRow> = [
    "registration_code", "full_name", "document", "phone", "role", "sector",
    "employment_type", "monthly_salary", "daily_rate", "daily_rate_mode",
    "pix_key", "bank_name", "bank_agency", "bank_account", "admission_date",
    "work_days", "payment_day", "expected_start_time",
    "expected_lunch_start_time", "expected_lunch_end_time", "expected_end_time"
  ];
  directFields.forEach((field) => {
    if (present.has(String(field))) patch[field] = row[field] ?? null;
  });
  if (present.has("branch_name")) patch.branch_id = row.branch_id;
  if (present.has("status")) patch.active = row.status !== "inactive";
  return patch;
}

function scheduleRecordForImportedEmployee(row: ImportRow, payload: Record<string, any>, adminId: string) {
  const breaks = payload.expected_lunch_start_time && payload.expected_lunch_end_time
    ? [{
        break_type: "main_meal",
        expected_start_time: payload.expected_lunch_start_time,
        expected_end_time: payload.expected_lunch_end_time,
        expected_minutes: payload.expected_lunch_minutes,
        mandatory: true,
        sequence: 1
      }]
    : [];
  return {
    employee_id: "",
    branch_id: payload.branch_id,
    title: "Escala principal",
    work_days: payload.work_days,
    weekday: null,
    specific_date: null,
    expected_start_time: payload.expected_start_time,
    expected_end_time: payload.expected_end_time,
    expected_daily_minutes: payload.expected_daily_minutes,
    expected_lunch_minutes: payload.expected_lunch_minutes,
    expected_lunch_start_time: payload.expected_lunch_start_time,
    expected_lunch_end_time: payload.expected_lunch_end_time,
    effective_from: payload.admission_date,
    effective_until: null,
    priority: 10,
    notes: `Criada pela importação protegida da linha ${row.rowNumber}.`,
    active: true,
    schedule_type: "recurring",
    ends_next_day: false,
    schedule_status: "published",
    origin: "employee_import_v220",
    work_period_reference: payload.admission_date,
    published_at: new Date().toISOString(),
    published_by: adminId,
    breaks
  };
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "employees.import" });
  if (permissionError) return permissionError;
  const financialPermissionError = await requirePermission({ ...auth, permission: "financial.edit" });
  if (financialPermissionError) return financialPermissionError;
  try {
    const body = await readJson<{
      rows: ImportRow[];
      format?: "json" | "pdf" | "xlsx";
      reportOnly?: boolean;
      confirmations?: ImportConfirmations;
    }>(request);
    if (body.reportOnly) {
      const table = buildImportReportTable(body.rows || []);
      if (body.format === "pdf") return fileResponse(await createPdfBuffer(table), "relatorio-importacao-funcionarios.pdf", "application/pdf");
      if (body.format === "xlsx") return fileResponse(await createXlsxBuffer(table), "relatorio-importacao-funcionarios.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      return ok({ rows: body.rows || [], summary: table.summary });
    }
    const inputRows = body.rows || [];
    if (!Array.isArray(inputRows) || !inputRows.length) return fail("Nenhuma linha para importar.", 400);
    if (inputRows.length > MAX_IMPORT_ROWS) {
      return fail(`A importação aceita no máximo ${MAX_IMPORT_ROWS} funcionários por lote.`, 413);
    }
    if (!body.confirmations?.reviewed) {
      return fail("Confirme que a prévia foi revisada antes de aplicar a importação.", 400);
    }
    const resultRows: ImportRow[] = [];
    const operations: Record<string, unknown>[] = [];
    const seenBatchKeys = new Set<string>();

    for (const row of inputRows) {
      const copy: ImportRow = { ...row, errors: [...(row.errors || [])], warnings: [...(row.warnings || [])] };
      const batchKeys = [
        copy.registration_code ? `registration:${copy.registration_code.trim().toLowerCase()}` : null,
        copy.document ? `document:${copy.document.replace(/\W/g, "").toLowerCase()}` : null
      ].filter(Boolean) as string[];
      if (batchKeys.some((key) => seenBatchKeys.has(key))) copy.errors.push("Matrícula ou documento repetido dentro do próprio lote.");
      batchKeys.forEach((key) => seenBatchKeys.add(key));
      if (!copy.branch_id || !canAccessBranch(auth.context, copy.branch_id)) copy.errors.push("Filial fora do seu escopo de acesso.");
      if (!copy.full_name || !copy.role || !copy.branch_id) copy.errors.push("Nome, cargo e filial são obrigatórios.");
      let existing: any = null;
      if (copy.registration_code) {
        const { data } = await auth.supabase.from("employees").select("*").eq("registration_code", copy.registration_code).maybeSingle();
        existing = data;
      }
      if (!existing && copy.document) {
        const { data } = await auth.supabase.from("employees").select("*").eq("document", copy.document).maybeSingle();
        existing = data;
      }
      let pin = copy.pin || copy.generated_pin;
      if (!existing && !pin && !copy.errors.length) {
        pin = generatePin4();
        copy.generated_pin = pin;
      }
      if (pin && !/^\d{4}$/.test(pin)) copy.errors.push("PIN deve ter 4 dígitos.");
      if (copy.errors.length) {
        copy.action = "skip";
        resultRows.push(copy);
        continue;
      }

      if (existing) {
        if (!canAccessBranch(auth.context, existing.branch_id)) {
          copy.errors.push("Funcionário existente está fora do seu escopo de filial.");
          copy.action = "skip";
          resultRows.push(copy);
          continue;
        }
        const present = new Set(copy.present_fields || []);
        const missingConfirmations = sensitiveImportGroups
          .filter((group) => group.fields.some((field) => present.has(field)) && !body.confirmations?.[group.key])
          .map((group) => group.label);
        if (missingConfirmations.length) {
          copy.errors.push(`Confirmação adicional obrigatória para: ${missingConfirmations.join(", ")}.`);
          copy.action = "skip";
          resultRows.push(copy);
          continue;
        }
        const patch = patchFromExistingImport(copy);
        let pinHashValue: string | null = null;
        if (pin) {
          const pinPermissionError = await requirePermission({ ...auth, permission: "employees.pin_reset" });
          if (pinPermissionError) {
            copy.errors.push("Seu perfil não pode redefinir o PIN de um funcionário existente.");
          } else {
            pinHashValue = await hashPin(pin);
          }
        }
        if (!copy.errors.length && (Object.keys(patch).length || pinHashValue)) {
          operations.push({
            action: "update",
            employee_id: existing.id,
            employee_patch: patch,
            salary_valid_from: dateKeyInTimezone(),
            salary_change_reason: "Alteração salarial por importação protegida v2.3",
            pin_hash_value: pinHashValue
          });
        }
        copy.action = copy.errors.length ? "skip" : "update";
        if (!copy.errors.length && pin) copy.generated_pin = pin;
      } else {
        if (!pin) {
          copy.errors.push("Não foi possível gerar um PIN para o novo funcionário.");
          copy.action = "skip";
          resultRows.push(copy);
          continue;
        }
        const pinHash = await hashPin(pin);
        const payload = payloadFromRow(copy);
        operations.push({
          action: "create",
          employee_record: payload,
          pin_hash_value: pinHash,
          schedule_record: scheduleRecordForImportedEmployee(copy, payload, auth.context.id)
        });
        copy.action = "create";
        if (pin) copy.generated_pin = pin;
      }
      resultRows.push(copy);
    }

    if (resultRows.some((row) => row.errors.length)) {
      const table = buildImportReportTable(resultRows);
      return ok({
        applied: false,
        rows: resultRows,
        summary: table.summary,
        message: "Nenhuma alteração foi aplicada. Corrija todas as linhas com erro e gere uma nova prévia."
      });
    }

    if (operations.length) {
      const { error: batchError } = await auth.supabase.rpc("apply_employee_import_v230", {
        operations,
        administrator_uuid: auth.context.id
      });
      if (batchError) {
        return fail("A importação inteira foi desfeita porque uma linha falhou. Nenhum funcionário do lote foi alterado.", 409, batchError.message);
      }
    }

    await auth.supabase.from("employee_import_batches").insert({
      imported_by: auth.context.id,
      total_rows: resultRows.length,
      created_count: resultRows.filter((row) => row.action === "create" && !row.errors.length).length,
      updated_count: resultRows.filter((row) => row.action === "update" && !row.errors.length).length,
      error_count: resultRows.filter((row) => row.errors.length).length,
      generated_pin_count: resultRows.filter((row) => row.generated_pin).length,
      summary: safeImportBatchSummary(resultRows) as any
    });
    await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "import_employees", entity: "employees", newData: { total: resultRows.length, created: resultRows.filter((row) => row.action === "create").length, updated: resultRows.filter((row) => row.action === "update").length } });

    const table = buildImportReportTable(resultRows);
    if (body.format === "pdf") return fileResponse(await createPdfBuffer(table), "relatorio-importacao-funcionarios.pdf", "application/pdf");
    if (body.format === "xlsx") return fileResponse(await createXlsxBuffer(table), "relatorio-importacao-funcionarios.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return ok({ applied: true, rows: resultRows, summary: table.summary });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Erro ao confirmar importação.", 500);
  }
}
