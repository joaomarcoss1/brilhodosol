import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { assertCanAccessBranch, assertEmployeeInScope, scopeByBranch } from "@/lib/server/branch-permissions";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({
  employee_id: z.string().uuid(),
  branch_id: z.string().uuid(),
  request_date: z.string(),
  request_type: z.enum([
    "troca_turno", "troca_funcionario", "mudanca_horario", "mudanca_almoco",
    "folga", "outra_filial", "cobertura_ausencia", "alteracao_temporaria", "ajuste_retroativo"
  ]),
  target_employee_id: z.string().uuid().nullable().optional(),
  target_branch_id: z.string().uuid().nullable().optional(),
  original_schedule_id: z.string().uuid().nullable().optional(),
  effective_from: z.string().nullable().optional(),
  effective_until: z.string().nullable().optional(),
  requested_schedule: z.record(z.unknown()).default({}),
  reason: z.string().trim().min(5).max(1000)
});

const decisionSchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(["approve", "reject"]),
  admin_observation: z.string().trim().max(1000).default("")
});

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.view" });
  if (permissionError) return permissionError;
  const page = Math.max(1, Number(request.nextUrl.searchParams.get("page") || 1));
  const pageSize = Math.min(100, Math.max(1, Number(request.nextUrl.searchParams.get("pageSize") || 50)));
  const offset = (page - 1) * pageSize;
  let query = scopeByBranch(
    auth.supabase
      .from("shift_requests")
      .select("*, employees!shift_requests_employee_id_fkey(full_name,registration_code), target_employee:employees!shift_requests_target_employee_id_fkey(full_name), branches:branches!shift_requests_branch_id_fkey(name), target_branch:branches!shift_requests_target_branch_id_fkey(name)", { count: "exact" })
      .order("request_date", { ascending: false })
      .range(offset, offset + pageSize - 1),
    auth.context,
    "branch_id"
  );
  if (request.nextUrl.searchParams.get("status")) query = query.eq("status", request.nextUrl.searchParams.get("status"));
  if (request.nextUrl.searchParams.get("branchId")) query = query.eq("branch_id", request.nextUrl.searchParams.get("branchId"));
  const { data, error, count } = await query;
  if (error) return fail("Erro ao listar solicitações.", 500, error.message);
  return ok({ requests: data || [], pagination: { page, pageSize, total: count || 0 } });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.create" });
  if (permissionError) return permissionError;
  const parsed = createSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise os dados da solicitação: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  const body = parsed.data;
  if (body.effective_until && body.effective_from && body.effective_until < body.effective_from) {
    return fail("O fim da alteração não pode ser anterior ao início.", 400);
  }
  const employeeCheck = await assertEmployeeInScope({ supabase: auth.supabase, context: auth.context, employeeId: body.employee_id });
  if (employeeCheck) return employeeCheck;
  const branchCheck = assertCanAccessBranch(auth.context, body.branch_id);
  if (branchCheck) return branchCheck;
  const payload = {
    employee_id: body.employee_id,
    branch_id: body.branch_id,
    request_date: body.request_date,
    request_type: body.request_type,
    target_employee_id: body.target_employee_id || null,
    target_branch_id: body.target_branch_id || null,
    original_schedule_id: body.original_schedule_id || null,
    effective_from: body.effective_from || body.request_date,
    effective_until: body.effective_until || body.request_date,
    requested_schedule: body.requested_schedule,
    reason: body.reason,
    status: "pending",
    created_by: auth.context.id
  };
  const { data, error } = await auth.supabase.from("shift_requests").insert(payload).select("*").single();
  if (error) return fail("Erro ao criar solicitação.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "create_shift_request", entity: "shift_requests", entityId: data.id, newData: data });
  return ok({ request: data });
}

export async function PUT(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.update" });
  if (permissionError) return permissionError;
  const parsed = decisionSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise a decisão da solicitação: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  const body = parsed.data;
  if (body.decision === "reject" && body.admin_observation.length < 3) {
    return fail("Informe o motivo da rejeição.", 400);
  }
  const { data: oldData } = await auth.supabase.from("shift_requests").select("*").eq("id", body.id).maybeSingle();
  if (!oldData) return fail("Solicitação não encontrada.", 404);
  if (oldData.status !== "pending") return fail("Esta solicitação já foi decidida.", 409);
  const branchCheck = assertCanAccessBranch(auth.context, oldData.branch_id);
  if (branchCheck) return branchCheck;
  if (body.decision === "approve" && !oldData.original_schedule_id) {
    const requested = oldData.requested_schedule as Record<string, unknown> | null;
    if (!requested?.expected_start_time || !requested?.expected_end_time) {
      return fail("A solicitação precisa informar a nova entrada e saída antes de ser aprovada.", 409);
    }
  }
  const functionName = body.decision === "approve" ? "approve_shift_request_v020" : "reject_shift_request_v020";
  const { data: appliedScheduleId, error: decisionError } = await auth.supabase.rpc(functionName, {
    request_uuid: body.id,
    reviewer_uuid: auth.context.id,
    reviewer_note: body.admin_observation || null
  });
  if (decisionError) return fail("Não foi possível aplicar a decisão.", 409, decisionError.message);
  const { data: updated, error: reloadError } = await auth.supabase.from("shift_requests").select("*").eq("id", body.id).single();
  if (reloadError) return fail("A decisão foi aplicada, mas não foi possível recarregar a solicitação.", 500, reloadError.message);
  await writeAuditLog({
    supabase: auth.supabase,
    context: auth.context,
    action: body.decision === "approve" ? "approve_and_apply_shift_request" : "reject_shift_request",
    entity: "shift_requests",
    entityId: updated.id,
    oldData,
    newData: { ...updated, applied_schedule_id: appliedScheduleId || updated.applied_schedule_id }
  });
  return ok({
    request: updated,
    appliedScheduleId: body.decision === "approve" ? appliedScheduleId : null,
    message: body.decision === "approve"
      ? "Solicitação aprovada e alteração aplicada à escala."
      : "Solicitação rejeitada com auditoria."
  });
}
