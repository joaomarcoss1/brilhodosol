import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireAdmin, type AdminContext } from "@/lib/server/auth";
import { assertEmployeeInScope, assertPayrollInScope } from "@/lib/server/branch-permissions";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";
import { calculatePayrollEventValue } from "@/lib/services/payroll-rubrics";

const schema = z.object({
  id: z.string().uuid().optional(),
  payroll_period_id: z.string().uuid(),
  employee_id: z.string().uuid(),
  event_id: z.string().uuid(),
  quantity: z.coerce.number().min(0).max(100000).default(1),
  reference_value: z.coerce.number().min(0).max(100000000).default(0),
  calculated_value: z.coerce.number().min(-100000000).max(100000000).optional(),
  origin: z.enum(["manual", "time_entry", "hour_bank", "import", "system"]).default("manual"),
  notes: z.string().trim().max(1000).nullable().optional()
});
type AuthenticatedAdmin = { context: AdminContext; supabase: SupabaseClient };

async function buildCalculatedPayload(auth: AuthenticatedAdmin, input: z.infer<typeof schema>) {
  const { data: event, error } = await auth.supabase
    .from("payroll_events")
    .select("*")
    .eq("id", input.event_id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!event || !event.active) throw new Error("Evento gerencial não encontrado ou inativo.");
  if (event.homologation_status !== "homologated") {
    throw new Error("Somente rubricas homologadas podem ser lançadas na folha.");
  }
  const calculatedValue = calculatePayrollEventValue({
    event,
    quantity: input.quantity,
    referenceValue: input.reference_value,
    manualValue: input.calculated_value
  });
  return {
    ...input,
    calculated_value: calculatedValue,
    status: "approved",
    approved_by: auth.context.id,
    approved_at: new Date().toISOString(),
    calculation_snapshot: {
      version: "v2.4.0",
      calculation_type: event.calculation_type,
      quantity: input.quantity,
      reference_value: input.reference_value,
      percentage: event.percentage,
      fixed_value: event.fixed_value,
      result: calculatedValue,
      homologation_status: event.homologation_status || "draft"
    }
  };
}

async function assertPeriodOpen(
  auth: AuthenticatedAdmin,
  payrollId: string
) {
  const scopeError = await assertPayrollInScope({ supabase: auth.supabase, context: auth.context, payrollId });
  if (scopeError) return scopeError;
  const { data, error } = await auth.supabase.from("payroll_periods").select("status").eq("id", payrollId).single();
  if (error) return fail("Erro ao validar período.", 500, error.message);
  if (["closed", "closed_with_exceptions", "paid"].includes(data.status)) return fail("O período está fechado. Reabra com justificativa antes de alterar eventos.", 409);
  return null;
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.view" });
  if (permissionError) return permissionError;
  const payrollId = request.nextUrl.searchParams.get("payrollId");
  if (!payrollId) return fail("Informe o período gerencial.", 400);
  const scopeError = await assertPayrollInScope({ supabase: auth.supabase, context: auth.context, payrollId });
  if (scopeError) return scopeError;
  const { data, error } = await auth.supabase
    .from("payroll_event_entries")
    .select("*, payroll_events(code,name,event_type), employees(full_name)")
    .eq("payroll_period_id", payrollId)
    .order("created_at", { ascending: false });
  if (error) return fail("Erro ao listar lançamentos gerenciais.", 500, error.message);
  return ok({ payrollEventEntries: data || [] });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.calculate" });
  if (permissionError) return permissionError;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise os dados do lançamento: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  const periodError = await assertPeriodOpen(auth, parsed.data.payroll_period_id);
  if (periodError) return periodError;
  const employeeError = await assertEmployeeInScope({ supabase: auth.supabase, context: auth.context, employeeId: parsed.data.employee_id });
  if (employeeError) return employeeError;
  let calculatedPayload: Awaited<ReturnType<typeof buildCalculatedPayload>>;
  try {
    calculatedPayload = await buildCalculatedPayload(auth, parsed.data);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Não foi possível calcular o lançamento.", 400);
  }
  const { data, error } = await auth.supabase
    .from("payroll_event_entries")
    .insert({ ...calculatedPayload, id: undefined, created_by: auth.context.id })
    .select("*")
    .single();
  if (error) return fail("Erro ao criar lançamento gerencial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "create", entity: "payroll_event_entries", entityId: data.id, newData: data });
  return ok({ payrollEventEntry: data });
}

export async function PUT(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.calculate" });
  if (permissionError) return permissionError;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success || !parsed.data.id) return fail("Revise os dados do lançamento.", 400);
  const periodError = await assertPeriodOpen(auth, parsed.data.payroll_period_id);
  if (periodError) return periodError;
  const { data: oldData } = await auth.supabase.from("payroll_event_entries").select("*").eq("id", parsed.data.id).maybeSingle();
  if (!oldData) return fail("Lançamento não encontrado.", 404);
  let calculatedPayload: Awaited<ReturnType<typeof buildCalculatedPayload>>;
  try {
    calculatedPayload = await buildCalculatedPayload(auth, parsed.data);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Não foi possível recalcular o lançamento.", 400);
  }
  const { id, ...payload } = calculatedPayload;
  const { data, error } = await auth.supabase.from("payroll_event_entries").update(payload).eq("id", id).select("*").single();
  if (error) return fail("Erro ao atualizar lançamento gerencial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "update", entity: "payroll_event_entries", entityId: id, oldData, newData: data });
  return ok({ payrollEventEntry: data });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.calculate" });
  if (permissionError) return permissionError;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("payroll_event_entries").select("*").eq("id", id).maybeSingle();
  if (!oldData) return fail("Lançamento não encontrado.", 404);
  const periodError = await assertPeriodOpen(auth, oldData.payroll_period_id);
  if (periodError) return periodError;
  const { error } = await auth.supabase.from("payroll_event_entries").delete().eq("id", id);
  if (error) return fail("Erro ao remover lançamento gerencial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "delete", entity: "payroll_event_entries", entityId: id, oldData });
  return ok({ removed: true });
}
