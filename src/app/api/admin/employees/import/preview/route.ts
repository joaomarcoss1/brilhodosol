import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { canAccessBranch } from "@/lib/server/branch-permissions";
import { fail, ok } from "@/lib/server/http";
import { parseEmployeeImportFile, generatePin4 } from "@/lib/services/employee-import";
import { requirePermission } from "@/lib/server/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
const MAX_IMPORT_ROWS = 1000;

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "employees.import" });
  if (permissionError) return permissionError;
  const financialPermissionError = await requirePermission({ ...auth, permission: "financial.edit" });
  if (financialPermissionError) return financialPermissionError;
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return fail("Envie um arquivo Excel, CSV ou PDF.", 400);
    if (file.size <= 0) return fail("O arquivo enviado está vazio.", 400);
    if (file.size > MAX_IMPORT_FILE_BYTES) return fail("O arquivo excede o limite de 10 MB.", 413);
    const rows = await parseEmployeeImportFile(file);
    if (!rows.length) return fail("Nenhuma linha de funcionário foi encontrada no arquivo.", 400);
    if (rows.length > MAX_IMPORT_ROWS) {
      return fail(`A importação aceita no máximo ${MAX_IMPORT_ROWS} funcionários por lote. Divida o arquivo e tente novamente.`, 413);
    }
    const { data: branches, error: branchError } = await auth.supabase.from("branches").select("id,name").eq("active", true);
    if (branchError) return fail("Erro ao validar filiais.", 500, branchError.message);
    const branchMap = new Map((branches || []).map((branch: any) => [String(branch.name || "").trim().toLowerCase(), branch]));
    const branchById = new Map((branches || []).map((branch: any) => [branch.id, branch]));
    const registrationCodes = rows.map((row) => row.registration_code).filter(Boolean) as string[];
    const documents = rows.map((row) => row.document).filter(Boolean) as string[];
    const existing: any[] = [];
    if (registrationCodes.length) {
      const { data } = await auth.supabase.from("employees").select("*").in("registration_code", registrationCodes);
      existing.push(...(data || []));
    }
    if (documents.length) {
      const { data } = await auth.supabase.from("employees").select("*").in("document", documents);
      existing.push(...(data || []));
    }
    const prepared = rows.map((row) => {
      const matched = existing.find((item) => (row.registration_code && item.registration_code === row.registration_code) || (row.document && item.document === row.document));
      const provided = new Set(row.present_fields || []);
      const branch = row.branch_name
        ? branchMap.get(String(row.branch_name).trim().toLowerCase())
        : matched
          ? branchById.get(matched.branch_id)
          : undefined;
      if (row.branch_name && !branch) row.errors.push(`Filial não encontrada: ${row.branch_name}.`);
      if (!row.branch_name && !matched) row.errors.push("Filial obrigatória.");
      if (branch && !canAccessBranch(auth.context, branch.id)) row.errors.push("Você não tem acesso à filial informada.");
      if (matched) {
        const removableWhenMissing: Record<string, string> = {
          "Nome completo obrigatório.": "full_name",
          "Filial obrigatória.": "branch_name",
          "Cargo obrigatório.": "role",
          "Salário mensal obrigatório para mensalista/quinzenal.": "monthly_salary"
        };
        row.errors = row.errors.filter((message) => {
          const field = removableWhenMissing[message];
          return !field || provided.has(field);
        });
        row.action = "update";
        row.warnings.push(`Funcionário existente será atualizado: ${matched.full_name}.`);
        row.full_name = provided.has("full_name") ? row.full_name : matched.full_name;
        row.role = provided.has("role") ? row.role : matched.role;
        row.branch_name = provided.has("branch_name") ? row.branch_name : branch?.name || row.branch_name;
        row.employment_type = provided.has("employment_type") ? row.employment_type : matched.employment_type;
        row.monthly_salary = provided.has("monthly_salary") ? row.monthly_salary : Number(matched.monthly_salary || 0);
        const comparableFields = [
          "registration_code", "full_name", "document", "phone", "role", "sector",
          "employment_type", "monthly_salary", "daily_rate", "daily_rate_mode",
          "pix_key", "bank_name", "bank_agency", "bank_account", "admission_date",
          "work_days", "payment_day", "expected_start_time",
          "expected_lunch_start_time", "expected_lunch_end_time", "expected_end_time",
          "status", "pin"
        ];
        row.current_values = {
          full_name: matched.full_name,
          branch_id: matched.branch_id,
          has_pin: Boolean(matched.pin_hash),
          monthly_salary: matched.monthly_salary,
          daily_rate: matched.daily_rate
        };
        row.changes = comparableFields
          .filter((field) => provided.has(field))
          .map((field) => ({
            field,
            current: field === "pin" ? (matched.pin_hash ? "PIN configurado" : "Sem PIN") : matched[field],
            incoming: field === "pin" ? "Novo PIN informado" : (row as any)[field]
          }))
          .filter((change) => JSON.stringify(change.current ?? null) !== JSON.stringify(change.incoming ?? null));
      }
      row.branch_id = branch?.id;
      if (!matched && !row.pin && !row.errors.length) row.generated_pin = generatePin4();
      return row;
    });
    return ok({ rows: prepared, summary: { total: prepared.length, valid: prepared.filter((row) => !row.errors.length).length, errors: prepared.filter((row) => row.errors.length).length } });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Erro ao processar importação.", 500);
  }
}
