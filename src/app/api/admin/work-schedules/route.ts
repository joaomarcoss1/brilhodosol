import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { assertEmployeeInScope, scopeByBranch, canAccessBranch } from "@/lib/server/branch-permissions";
import { requirePermission } from "@/lib/server/permissions";
import { hasClosedPayrollForRange } from "@/lib/server/closed-periods";
import {
  calculateNetMinutes,
  validateSchedule,
  type ExistingSchedule,
  type ScheduleBreakInput,
  type ScheduleInput
} from "@/lib/services/professional-schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const breakSchema = z.object({
  break_type: z.string().max(40).default("main_meal"),
  expected_start_time: z.string().nullable().optional(),
  expected_end_time: z.string().nullable().optional(),
  expected_minutes: z.coerce.number().int().min(1).max(360),
  flexible_start_from: z.string().nullable().optional(),
  flexible_start_until: z.string().nullable().optional(),
  mandatory: z.coerce.boolean().default(true),
  sequence: z.coerce.number().int().min(1).max(20)
});

const scheduleSchema = z.object({
  id: z.string().uuid().optional(),
  employee_id: z.string().uuid(),
  branch_id: z.string().uuid().nullable().optional(),
  department_id: z.string().uuid().nullable().optional(),
  shift_template_id: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(2).max(100).default("Escala"),
  work_days: z.union([z.array(z.coerce.number().int().min(0).max(6)), z.string()]).default([1, 2, 3, 4, 5, 6]),
  weekday: z.union([z.coerce.number().int().min(0).max(6), z.null()]).optional(),
  specific_date: z.string().nullable().optional(),
  expected_start_time: z.string(),
  expected_end_time: z.string(),
  expected_daily_minutes: z.coerce.number().int().min(1).max(960).optional(),
  expected_lunch_minutes: z.coerce.number().int().min(0).max(360).default(60),
  expected_lunch_start_time: z.string().nullable().optional(),
  expected_lunch_end_time: z.string().nullable().optional(),
  effective_from: z.string(),
  effective_until: z.string().nullable().optional(),
  priority: z.coerce.number().int().min(1).max(100).default(10),
  notes: z.string().max(1000).nullable().optional(),
  active: z.coerce.boolean().default(true),
  schedule_type: z.enum(["recurring", "specific_date", "temporary", "day_off", "holiday", "coverage"]).default("recurring"),
  ends_next_day: z.coerce.boolean().default(false),
  schedule_status: z.enum(["draft", "published"]).default("published"),
  change_reason: z.string().trim().max(500).nullable().optional(),
  rotation_cycle_days: z.preprocess((value) => value === "" || value === null || value === undefined ? null : Number(value), z.number().int().min(2).max(60).nullable()).optional(),
  rotation_work_days: z.preprocess((value) => value === "" || value === null || value === undefined ? null : Number(value), z.number().int().min(1).max(59).nullable()).optional(),
  rotation_anchor_date: z.string().nullable().optional(),
  secondary_break_start_time: z.string().nullable().optional(),
  secondary_break_end_time: z.string().nullable().optional(),
  secondary_break_minutes: z.coerce.number().int().min(0).max(180).optional(),
  breaks: z.array(breakSchema).max(10).optional()
});

type ParsedSchedule = z.infer<typeof scheduleSchema>;

function parseWorkDays(value: ParsedSchedule["work_days"]) {
  const days = Array.isArray(value)
    ? value.map(Number)
    : value.split(",").map((item) => Number(item.trim())).filter(Number.isFinite);
  return [...new Set(days)].sort((first, second) => first - second);
}

function resolvedBreaks(body: ParsedSchedule): ScheduleBreakInput[] | undefined {
  if (body.breaks) return body.breaks;
  const values: ScheduleBreakInput[] = [];
  if (body.expected_lunch_start_time && body.expected_lunch_end_time) {
    values.push({
      break_type: "main_meal",
      expected_start_time: body.expected_lunch_start_time,
      expected_end_time: body.expected_lunch_end_time,
      expected_minutes: body.expected_lunch_minutes,
      mandatory: true,
      sequence: 1
    });
  }
  if (body.secondary_break_start_time && body.secondary_break_end_time) {
    values.push({
      break_type: "short_pause",
      expected_start_time: body.secondary_break_start_time,
      expected_end_time: body.secondary_break_end_time,
      expected_minutes: Number(body.secondary_break_minutes || 15),
      mandatory: false,
      sequence: 2
    });
  }
  return values.length ? values : undefined;
}

function schedulePayload(body: ParsedSchedule, adminId: string) {
  const workDays = parseWorkDays(body.work_days);
  const breaks = resolvedBreaks(body);
  const input: ScheduleInput = {
    ...body,
    work_days: workDays,
    expected_daily_minutes: body.expected_daily_minutes,
    breaks
  };
  const netMinutes = calculateNetMinutes(input);
  return {
    employee_id: body.employee_id,
    branch_id: body.branch_id || null,
    department_id: body.department_id || null,
    shift_template_id: body.shift_template_id || null,
    title: body.title,
    work_days: workDays,
    weekday: body.weekday ?? null,
    specific_date: body.specific_date || null,
    expected_start_time: body.expected_start_time,
    expected_end_time: body.expected_end_time,
    expected_daily_minutes: Number.isFinite(netMinutes) ? netMinutes : Number(body.expected_daily_minutes || 480),
    expected_lunch_minutes: body.expected_lunch_minutes,
    expected_lunch_start_time: body.expected_lunch_start_time || null,
    expected_lunch_end_time: body.expected_lunch_end_time || null,
    effective_from: body.effective_from,
    effective_until: body.effective_until || null,
    priority: body.priority,
    notes: body.notes || null,
    active: body.active,
    schedule_type: body.schedule_type === "day_off" || body.schedule_type === "holiday"
      ? body.schedule_type
      : body.specific_date
        ? "specific_date"
        : body.schedule_type,
    ends_next_day: body.ends_next_day,
    schedule_status: body.schedule_status,
    origin: "admin_planning",
    work_period_reference: body.specific_date || body.effective_from,
    published_at: body.schedule_status === "published" ? new Date().toISOString() : null,
    published_by: body.schedule_status === "published" ? adminId : null,
    updated_by: adminId,
    change_reason: body.change_reason || null,
    rotation_cycle_days: body.rotation_cycle_days || null,
    rotation_work_days: body.rotation_work_days || null,
    rotation_anchor_date: body.rotation_anchor_date || null
  };
}

async function readAndValidate(request: NextRequest, adminId: string, existing: ExistingSchedule[]) {
  const raw = await readJson<unknown>(request);
  const parsed = scheduleSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: fail(`Revise os campos da escala: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400) };
  }
  const payload = schedulePayload(parsed.data, adminId);
  const validation = validateSchedule({
    ...payload,
    id: parsed.data.id,
    breaks: resolvedBreaks(parsed.data)
  }, existing);
  if (!validation.valid) {
    return { error: fail(`A escala possui conflitos: ${validation.issues.map((issue) => issue.message).join(" ")}`, 409) };
  }
  return { parsed: parsed.data, payload };
}

async function closedPeriodConflict(
  supabase: Parameters<typeof hasClosedPayrollForRange>[0]["supabase"],
  payload: { employee_id: string; branch_id: string | null; effective_from: string; effective_until: string | null }
) {
  let branchId = payload.branch_id;
  if (!branchId) {
    const { data: employee, error } = await supabase.from("employees").select("branch_id").eq("id", payload.employee_id).single();
    if (error) throw new Error(error.message);
    branchId = employee.branch_id;
  }
  if (!branchId) return null;
  return hasClosedPayrollForRange({
    supabase,
    employeeId: payload.employee_id,
    branchId,
    startDate: payload.effective_from,
    endDate: payload.effective_until
  });
}

// As funções do banco recusam alterações por regra de negócio (ex.: "Não é permitido
// substituir retroativamente uma escala já utilizada"). Antes a rota devolvia só
// um 500 genérico e o administrador não sabia o que corrigir.
function scheduleSaveFailure(error: { code?: string | null; message?: string | null }, fallback: string) {
  const message = String(error.message || "");
  if (error.code === "P0001" && message) {
    const hint = /retroativamente/i.test(message)
      ? " Para mudar uma escala já usada, informe a nova data de início (a partir de hoje) e o motivo: a escala anterior é encerrada automaticamente."
      : "";
    return fail(`${message}.${hint}`, 409);
  }
  return fail(fallback, 500, message);
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.view" });
  if (permissionError) return permissionError;
  const employeeId = request.nextUrl.searchParams.get("employeeId");
  const branchId = request.nextUrl.searchParams.get("branchId");
  const departmentId = request.nextUrl.searchParams.get("departmentId");
  const status = request.nextUrl.searchParams.get("status");
  const startDate = request.nextUrl.searchParams.get("startDate");
  const endDate = request.nextUrl.searchParams.get("endDate");
  const page = Math.max(1, Number(request.nextUrl.searchParams.get("page") || 1));
  const pageSize = Math.min(100, Math.max(1, Number(request.nextUrl.searchParams.get("pageSize") || 50)));
  const offset = (page - 1) * pageSize;
  let query = scopeByBranch(
    auth.supabase
      .from("work_schedules")
      .select("*, schedule_breaks(*), employees(full_name, branch_id, role, sector), branches:branches!work_schedules_branch_id_fkey(name), departments(name), shift_templates(name, code)", { count: "exact" })
      .order("specific_date", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .range(offset, offset + pageSize - 1),
    auth.context,
    "branch_id"
  );
  if (employeeId) {
    const scopeError = await assertEmployeeInScope({ supabase: auth.supabase, context: auth.context, employeeId });
    if (scopeError) return scopeError;
    query = query.eq("employee_id", employeeId);
  }
  if (branchId) {
    if (!canAccessBranch(auth.context, branchId)) return fail("Você não tem acesso a esta filial.", 403);
    query = query.eq("branch_id", branchId);
  }
  if (departmentId) query = query.eq("department_id", departmentId);
  if (status) query = query.eq("schedule_status", status);
  if (startDate) query = query.or(`effective_until.is.null,effective_until.gte.${startDate}`);
  if (endDate) query = query.lte("effective_from", endDate);
  const { data, error, count } = await query;
  if (error) return fail("Erro ao listar escalas.", 500, error.message);
  const schedules = (data || []).map((schedule: {
    schedule_breaks?: Array<{
      break_type?: string;
      expected_start_time?: string | null;
      expected_end_time?: string | null;
      expected_minutes?: number | null;
    }>;
    [key: string]: unknown;
  }) => {
    const secondaryBreak = (schedule.schedule_breaks || []).find((item: { break_type?: string }) => item.break_type === "short_pause");
    return {
      ...schedule,
      secondary_break_start_time: secondaryBreak?.expected_start_time || null,
      secondary_break_end_time: secondaryBreak?.expected_end_time || null,
      secondary_break_minutes: secondaryBreak?.expected_minutes || 15
    };
  });
  return ok({ schedules, pagination: { page, pageSize, total: count || 0 } });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.create" });
  if (permissionError) return permissionError;
  const raw = await request.clone().json().catch(() => null) as { employee_id?: string; effective_from?: string; effective_until?: string | null } | null;
  if (!raw?.employee_id) return fail("Funcionário obrigatório.", 400);
  const { data: existing, error: existingError } = await auth.supabase
    .from("work_schedules")
    .select("*")
    .eq("employee_id", raw.employee_id)
    .eq("active", true)
    .lte("effective_from", raw.effective_until || "9999-12-31")
    .or(`effective_until.is.null,effective_until.gte.${raw.effective_from || "0001-01-01"}`);
  if (existingError) return fail("Erro ao validar conflitos de escala.", 500, existingError.message);
  const result = await readAndValidate(request, auth.context.id, (existing || []) as ExistingSchedule[]);
  if ("error" in result) return result.error;
  const { parsed, payload } = result;
  if (parsed.schedule_status === "published") {
    const publishPermission = await requirePermission({ ...auth, permission: "schedules.publish" });
    if (publishPermission) return publishPermission;
  }
  const scopeError = await assertEmployeeInScope({ supabase: auth.supabase, context: auth.context, employeeId: payload.employee_id });
  if (scopeError) return scopeError;
  if (payload.branch_id && !canAccessBranch(auth.context, payload.branch_id)) return fail("Você não tem acesso à filial da escala.", 403);
  const closedPeriod = await closedPeriodConflict(auth.supabase, payload);
  if (closedPeriod) return fail(`O período ${closedPeriod.title} está fechado. Reabra a competência antes de criar uma escala retroativa.`, 409);
  const breaks = resolvedBreaks(parsed);
  const { data: savedId, error } = await auth.supabase.rpc("save_work_schedule_v220", {
    schedule_uuid: null,
    schedule_record: payload,
    break_rows: breaks || [],
    administrator_uuid: auth.context.id,
    change_reason_value: parsed.change_reason || "Criação de escala v2.2"
  });
  if (error) return scheduleSaveFailure(error, "A escala e seus intervalos não puderam ser salvos.");
  const { data, error: reloadError } = await auth.supabase.from("work_schedules").select("*, schedule_breaks(*)").eq("id", savedId).single();
  if (reloadError) return fail("A escala foi salva, mas não pôde ser recarregada.", 500, reloadError.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "create", entity: "work_schedules", entityId: data.id, newData: data });
  return ok({ schedule: data });
}

export async function PUT(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.update" });
  if (permissionError) return permissionError;
  const raw = await request.clone().json().catch(() => null) as { id?: string } | null;
  if (!raw?.id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("work_schedules").select("*, schedule_breaks(*)").eq("id", raw.id).maybeSingle();
  if (!oldData) return fail("Escala não encontrada.", 404);
  const parsed = scheduleSchema.safeParse(raw);
  if (!parsed.success) return fail(`Revise os campos da escala: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  if (parsed.data.schedule_status === "published") {
    const publishPermission = await requirePermission({ ...auth, permission: "schedules.publish" });
    if (publishPermission) return publishPermission;
  }
  const { data: existing, error: existingError } = await auth.supabase
    .from("work_schedules")
    .select("*")
    .eq("employee_id", parsed.data.employee_id)
    .eq("active", true)
    .lte("effective_from", parsed.data.effective_until || "9999-12-31")
    .or(`effective_until.is.null,effective_until.gte.${parsed.data.effective_from}`);
  if (existingError) return fail("Erro ao validar conflitos de escala.", 500, existingError.message);
  const payload = schedulePayload(parsed.data, auth.context.id);
  const validation = validateSchedule({ ...payload, id: raw.id, breaks: resolvedBreaks(parsed.data) }, (existing || []) as ExistingSchedule[]);
  if (!validation.valid) return fail(`A escala possui conflitos: ${validation.issues.map((issue) => issue.message).join(" ")}`, 409);
  if (oldData?.branch_id && !canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a esta escala.", 403);
  const scopeError = await assertEmployeeInScope({ supabase: auth.supabase, context: auth.context, employeeId: payload.employee_id });
  if (scopeError) return scopeError;
  if (payload.branch_id && !canAccessBranch(auth.context, payload.branch_id)) return fail("Você não tem acesso à filial da escala.", 403);
  const oldClosedPeriod = await closedPeriodConflict(auth.supabase, {
    employee_id: oldData.employee_id,
    branch_id: oldData.branch_id,
    effective_from: oldData.effective_from,
    effective_until: oldData.effective_until
  });
  if (oldClosedPeriod) return fail(`A escala atual alcança a folha fechada "${oldClosedPeriod.title}". Reabra a competência antes de movê-la ou alterá-la.`, 409);
  const closedPeriod = await closedPeriodConflict(auth.supabase, payload);
  if (closedPeriod) return fail(`O período ${closedPeriod.title} está fechado. Reabra a competência antes de alterar esta escala.`, 409);
  const breaks = resolvedBreaks(parsed.data);
  const { data: savedId, error } = await auth.supabase.rpc("save_work_schedule_v220", {
    schedule_uuid: raw.id,
    schedule_record: payload,
    break_rows: breaks || [],
    administrator_uuid: auth.context.id,
    change_reason_value: parsed.data.change_reason || null
  });
  if (error) return scheduleSaveFailure(error, "A escala e seus intervalos não puderam ser atualizados.");
  const { data, error: reloadError } = await auth.supabase.from("work_schedules").select("*, schedule_breaks(*)").eq("id", savedId).single();
  if (reloadError) return fail("A escala foi atualizada, mas não pôde ser recarregada.", 500, reloadError.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "update", entity: "work_schedules", entityId: data.id, oldData, newData: data });
  return ok({ schedule: data });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.delete" });
  if (permissionError) return permissionError;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return fail("ID obrigatório.", 400);
  const { data: oldData, error: oldError } = await auth.supabase.from("work_schedules").select("*").eq("id", id).maybeSingle();
  if (oldError) return fail("Erro ao localizar escala.", 500, oldError.message);
  if (!oldData) return fail("Escala não encontrada.", 404);
  if (oldData.branch_id && !canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a esta escala.", 403);
  const closedPeriod = await closedPeriodConflict(auth.supabase, {
    employee_id: oldData.employee_id,
    branch_id: oldData.branch_id,
    effective_from: oldData.effective_from,
    effective_until: oldData.effective_until
  });
  if (closedPeriod) return fail(`A escala alcança a folha fechada "${closedPeriod.title}". Reabra a competência antes de encerrá-la.`, 409);
  const { data, error } = await auth.supabase
    .from("work_schedules")
    .update({ active: false, schedule_status: "cancelled", updated_by: auth.context.id })
    .eq("id", id)
    .select("*")
    .single();
  if (error) return fail("Erro ao encerrar escala.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "deactivate", entity: "work_schedules", entityId: id, oldData, newData: data });
  return ok({ schedule: data });
}
