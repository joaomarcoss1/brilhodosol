import { NextRequest } from "next/server";
import { z } from "zod";
import { decimal, moneyNumber } from "@/lib/services/money";
import { requireAdmin } from "@/lib/server/auth";
import { writeAuditLog } from "@/lib/server/audit";
import { assertPayrollInScope } from "@/lib/server/branch-permissions";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";

const createSchema = z.object({
  payroll_period_id: z.string().uuid(),
  source_name: z.string().trim().min(3).max(120),
  source_total: z.coerce.number().finite().min(0).max(1_000_000_000),
  notes: z.string().trim().max(2000).optional().default("")
}).strict();

const reviewSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["matched", "explained", "rejected"]),
  notes: z.string().trim().min(12).max(2000)
}).strict();

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.view" });
  if (permissionError) return permissionError;
  const payrollId = request.nextUrl.searchParams.get("payrollId");
  if (!payrollId) return fail("Informe a folha.", 400);
  const scopeError = await assertPayrollInScope({ supabase: auth.supabase, context: auth.context, payrollId });
  if (scopeError) return scopeError;
  const { data, error } = await auth.supabase
    .from("payroll_reconciliations")
    .select("*")
    .eq("payroll_period_id", payrollId)
    .order("created_at", { ascending: false });
  if (error) return fail("Erro ao carregar conciliações.", 500, error.message);
  return ok({ reconciliations: data || [] });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request, ["master_admin", "rh_financeiro"]);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.approve" });
  if (permissionError) return permissionError;
  const parsed = createSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise os dados da conciliação: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  const body = parsed.data;
  const scopeError = await assertPayrollInScope({ supabase: auth.supabase, context: auth.context, payrollId: body.payroll_period_id });
  if (scopeError) return scopeError;
  const { data: items, error: itemsError } = await auth.supabase
    .from("payroll_items")
    .select("final_amount")
    .eq("payroll_period_id", body.payroll_period_id);
  if (itemsError) return fail("Erro ao totalizar a folha.", 500, itemsError.message);
  const systemTotal = moneyNumber((items || []).reduce((total, item) => total.plus(item.final_amount || 0), decimal(0)));
  const difference = moneyNumber(decimal(body.source_total).minus(systemTotal));
  const payload = {
    payroll_period_id: body.payroll_period_id,
    source_name: body.source_name,
    source_total: body.source_total,
    system_total: systemTotal,
    difference,
    status: Math.abs(difference) <= 0.01 ? "matched" : "pending",
    notes: body.notes || null,
    reconciled_by: Math.abs(difference) <= 0.01 ? auth.context.id : null,
    reconciled_at: Math.abs(difference) <= 0.01 ? new Date().toISOString() : null
  };
  const { data, error } = await auth.supabase.from("payroll_reconciliations").insert(payload).select("*").single();
  if (error) return fail("Erro ao salvar conciliação.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "create_payroll_reconciliation", entity: "payroll_reconciliations", entityId: data.id, newData: data });
  return ok({ reconciliation: data });
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAdmin(request, ["master_admin", "rh_financeiro"]);
  if ("error" in auth) return auth.error;
  const parsed = reviewSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail("Informe a decisão e uma justificativa.", 400);
  const { data: oldData } = await auth.supabase.from("payroll_reconciliations").select("*").eq("id", parsed.data.id).maybeSingle();
  if (!oldData) return fail("Conciliação não encontrada.", 404);
  const scopeError = await assertPayrollInScope({ supabase: auth.supabase, context: auth.context, payrollId: oldData.payroll_period_id });
  if (scopeError) return scopeError;
  const payload = { status: parsed.data.status, notes: parsed.data.notes, reconciled_by: auth.context.id, reconciled_at: new Date().toISOString() };
  const { data, error } = await auth.supabase.from("payroll_reconciliations").update(payload).eq("id", parsed.data.id).select("*").single();
  if (error) return fail("Erro ao revisar conciliação.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: `payroll_reconciliation_${parsed.data.status}`, entity: "payroll_reconciliations", entityId: data.id, oldData, newData: data });
  return ok({ reconciliation: data });
}
