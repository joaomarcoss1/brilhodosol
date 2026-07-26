import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { canAccessBranch } from "@/lib/server/branch-permissions";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { hashPin } from "@/lib/server/pin";
import { generatePin4, buildImportReportTable, type ImportRow } from "@/lib/services/employee-import";
import { createPdfBuffer, createXlsxBuffer, fileResponse } from "@/lib/server/exporters";
import { requirePermission } from "@/lib/server/permissions";
import { bulkEmployeeMutationSchema, zodErrorMessage } from "@/lib/validation/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "employees.update" });
  if (permissionError) return permissionError;
  try {
    const rawBody = await readJson<unknown>(request);
    const parsedBody = bulkEmployeeMutationSchema.safeParse(rawBody);
    if (!parsedBody.success) return fail(zodErrorMessage(parsedBody.error), 400);
    const body = parsedBody.data;
    const ids = [...new Set(body.ids)];
    const { data: employees, error: employeeError } = await auth.supabase
      .from("employees")
      .select("id,full_name,registration_code,branch_id")
      .in("id", ids);
    if (employeeError) return fail("Erro ao validar funcionários.", 500, employeeError.message);
    if ((employees || []).length !== ids.length) return fail("Um ou mais funcionários não foram encontrados.", 404);
    for (const employee of employees || []) {
      if (!canAccessBranch(auth.context, employee.branch_id)) return fail("Você não tem acesso a um ou mais funcionários selecionados.", 403);
    }
    const financialFields = [
      "monthly_salary", "daily_rate", "daily_rate_mode", "pix_key", "bank_name",
      "bank_agency", "bank_account", "bank_account_type", "payment_day"
    ];
    const salaryFields = ["monthly_salary", "daily_rate", "daily_rate_mode"];
    const changesFinancialData = financialFields.some((key) => key in body.patch);
    const changesSalary = salaryFields.some((key) => key in body.patch);
    if (changesFinancialData) {
      const financialPermissionError = await requirePermission({ ...auth, permission: "financial.edit" });
      if (financialPermissionError) return financialPermissionError;
    }
    if (body.patch.branch_id && !canAccessBranch(auth.context, body.patch.branch_id)) {
      return fail("Você não tem acesso à filial de destino.", 403);
    }
    const generatedRows: ImportRow[] = [];
    if (body.generatePins) {
      if (Object.keys(body.patch).length) {
        return fail("A redefinição de PIN deve ser confirmada separadamente de outras alterações em massa.", 400);
      }
      const pinPermissionError = await requirePermission({ ...auth, permission: "employees.pin_reset" });
      if (pinPermissionError) return pinPermissionError;
      const pinRows: Array<{ employee_id: string; pin_hash: string }> = [];
      for (const employee of employees || []) {
        const pin = generatePin4();
        pinRows.push({ employee_id: employee.id, pin_hash: await hashPin(pin) });
        generatedRows.push({ rowNumber: generatedRows.length + 1, registration_code: employee.registration_code, full_name: employee.full_name, branch_name: "-", role: "-", employment_type: "mensalista", generated_pin: pin, action: "update", errors: [], warnings: ["PIN redefinido em massa."] });
      }
      const { error: pinError } = await auth.supabase.rpc("bulk_reset_employee_pins_v220", {
        pin_rows: pinRows,
        administrator_uuid: auth.context.id
      });
      if (pinError) return fail("Nenhum PIN foi alterado porque o lote não pôde ser concluído.", 500, pinError.message);
    } else {
      if (!Object.keys(body.patch).length) return fail("Informe ao menos um campo para alterar.", 400);
      if (changesSalary && !body.salary_valid_from) {
        return fail("Alterações salariais em massa exigem a data de vigência.", 400);
      }
      if (changesSalary && (!body.salary_change_reason || body.salary_change_reason.trim().length < 5)) {
        return fail("Alterações financeiras em massa exigem uma justificativa com pelo menos 5 caracteres.", 400);
      }
      const { data: updatedCount, error } = await auth.supabase.rpc("bulk_update_employees_v220", {
        employee_ids: ids,
        employee_patch: body.patch,
        administrator_uuid: auth.context.id,
        salary_valid_from: body.salary_valid_from || null,
        salary_change_reason: body.salary_change_reason || null
      });
      if (error) return fail("Nenhum funcionário foi alterado porque o lote transacional falhou.", 500, error.message);
      if (Number(updatedCount || 0) !== ids.length) return fail("O lote não confirmou todos os funcionários.", 500);
    }
    await writeAuditLog({
      supabase: auth.supabase,
      context: auth.context,
      action: body.generatePins ? "bulk_generate_pin_confirmed" : "bulk_update_confirmed",
      entity: "employees",
      newData: { ids, fields: Object.keys(body.patch), generatedPins: body.generatePins }
    });
    if (body.format === "pdf" && generatedRows.length) return fileResponse(await createPdfBuffer(buildImportReportTable(generatedRows, "PINs Gerados em Massa")), "pins-gerados-funcionarios.pdf", "application/pdf");
    if (body.format === "xlsx" && generatedRows.length) return fileResponse(await createXlsxBuffer(buildImportReportTable(generatedRows, "PINs Gerados em Massa")), "pins-gerados-funcionarios.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return ok({
      updated: ids.length,
      generatedPins: generatedRows,
      results: (employees || []).map((employee) => ({
        employee_id: employee.id,
        full_name: employee.full_name,
        branch_id: employee.branch_id,
        status: "updated",
        fields: body.generatePins ? ["pin"] : Object.keys(body.patch)
      }))
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Erro na edição em massa.", 500);
  }
}
