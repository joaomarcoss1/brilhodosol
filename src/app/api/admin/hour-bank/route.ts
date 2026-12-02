import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { assertCanAccessBranch, assertEmployeeInScope, scopeByBranch } from "@/lib/server/branch-permissions";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { z } from "zod";
import { requirePermission } from "@/lib/server/permissions";
import { hasClosedPayrollForDate } from "@/lib/server/closed-periods";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const movementSchema = z.object({
  id: z.string().uuid().optional(),
  employee_id: z.string().uuid(),
  branch_id: z.string().uuid(),
  movement_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  minutes: z.coerce.number().int().min(-10080).max(10080).refine((value) => value !== 0, "Minutos não podem ser zero."),
  movement_type: z.enum(["manual_adjustment", "credit", "debit", "compensation", "expiration"]).default("manual_adjustment"),
  expires_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  reason: z.string().trim().min(5).max(1000)
});

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "hour_bank.view" });
  if (permissionError) return permissionError;
  let query = scopeByBranch(auth.supabase.from("hour_bank_movements").select("*, employees(full_name,registration_code), branches:branches!hour_bank_movements_branch_id_fkey(name)").order("movement_date", { ascending: false }).limit(1000), auth.context, "branch_id");
  const branchId = request.nextUrl.searchParams.get("branchId");
  const employeeId = request.nextUrl.searchParams.get("employeeId");
  if (branchId) query = query.eq("branch_id", branchId);
  if (employeeId) query = query.eq("employee_id", employeeId);
  const { data, error } = await query;
  if (error) return fail("Erro ao listar banco de horas.", 500, error.message);
  return ok({ movements: data || [] });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "hour_bank.manage" });
  if (permissionError) return permissionError;
  const parsed = movementSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise os dados do movimento: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  const body = parsed.data;
  const employeeCheck = await assertEmployeeInScope({ supabase: auth.supabase, context: auth.context, employeeId: body.employee_id });
  if (employeeCheck) return employeeCheck;
  const { data: employee, error: employeeError } = await auth.supabase
    .from("employees")
    .select("branch_id")
    .eq("id", body.employee_id)
    .maybeSingle();
  if (employeeError || !employee) return fail("Funcionário não encontrado.", 404, employeeError?.message);
  if (employee.branch_id !== body.branch_id) {
    return fail("A filial do movimento deve ser a filial atual do funcionário.", 400);
  }
  const branchCheck = assertCanAccessBranch(auth.context, body.branch_id);
  if (branchCheck) return branchCheck;
  const payload = {
    employee_id: body.employee_id,
    branch_id: body.branch_id,
    movement_date: body.movement_date,
    minutes: body.minutes,
    movement_type: body.movement_type,
    origin: "manual",
    expires_on: body.expires_on || null,
    approval_status: "approved",
    approved_by: auth.context.id,
    approved_at: new Date().toISOString(),
    reason: body.reason,
    created_by: auth.context.id
  };
  const closed = await hasClosedPayrollForDate({ supabase: auth.supabase, employeeId: body.employee_id, branchId: body.branch_id, date: body.movement_date });
  if (closed) return fail(`O movimento pertence à folha fechada "${closed.title}". Reabra a competência antes do ajuste.`, 409);
  const { data, error } = await auth.supabase.from("hour_bank_movements").insert(payload).select("*").single();
  if (error) return fail("Erro ao registrar banco de horas.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "hour_bank_adjustment", entity: "hour_bank_movements", entityId: data.id, newData: data });
  return ok({ movement: data });
}

export async function PUT(request: NextRequest) {
  void request;
  return fail("Movimentos do banco de horas são imutáveis. Registre um lançamento inverso para corrigir o saldo.", 405);
}
