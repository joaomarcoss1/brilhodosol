import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireAdmin, type AdminContext } from "@/lib/server/auth";
import { assertEmployeeInScope, canAccessBranch } from "@/lib/server/branch-permissions";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";
import { calculateNetMinutes, validateSchedule } from "@/lib/services/professional-schedule";
import { hasClosedPayrollForRange } from "@/lib/server/closed-periods";

const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("apply_template"),
    template_id: z.string().uuid(),
    employee_ids: z.array(z.string().uuid()).min(1).max(500),
    effective_from: z.string(),
    effective_until: z.string().nullable().optional(),
    work_days: z.array(z.coerce.number().int().min(0).max(6)).min(1),
    schedule_status: z.enum(["draft", "published"]).default("published")
  }),
  z.object({
    action: z.literal("copy_week"),
    source_start: z.string(),
    target_start: z.string(),
    employee_ids: z.array(z.string().uuid()).max(500).optional(),
    branch_id: z.string().uuid()
  }),
  z.object({
    action: z.literal("change_lunch"),
    schedule_ids: z.array(z.string().uuid()).min(1).max(500),
    lunch_start_time: z.string(),
    lunch_end_time: z.string()
  }),
  z.object({
    action: z.literal("publish"),
    schedule_ids: z.array(z.string().uuid()).min(1).max(500)
  }),
  z.object({
    action: z.literal("copy_branch_hours"),
    source_branch_id: z.string().uuid(),
    target_branch_id: z.string().uuid(),
    effective_from: z.string()
  })
]);

type BatchSchedule = {
  employee_id: string;
  branch_id: string | null;
  department_id?: string | null;
  shift_template_id?: string | null;
  title: string;
  work_days: number[];
  weekday?: number | null;
  specific_date?: string | null;
  expected_start_time: string;
  expected_end_time: string;
  expected_daily_minutes: number;
  expected_lunch_minutes: number;
  expected_lunch_start_time?: string | null;
  expected_lunch_end_time?: string | null;
  effective_from: string;
  effective_until?: string | null;
  schedule_type: string;
  ends_next_day: boolean;
  schedule_status: string;
  origin: string;
};
type AuthenticatedAdmin = { context: AdminContext; supabase: SupabaseClient };

function dateAtOffset(start: string, days: number) {
  const date = new Date(`${start}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function ensureEmployeesInScope(
  auth: AuthenticatedAdmin,
  employeeIds: string[]
) {
  for (const employeeId of employeeIds) {
    const scopeError = await assertEmployeeInScope({ supabase: auth.supabase, context: auth.context, employeeId });
    if (scopeError) return scopeError;
  }
  return null;
}

async function insertBatch(
  auth: AuthenticatedAdmin,
  rows: BatchSchedule[],
  action: string
) {
  for (const row of rows) {
    const validation = validateSchedule(row);
    if (!validation.valid) {
      return fail(`Uma escala do lote é inválida: ${validation.issues.map((issue) => issue.message).join(" ")}`, 409);
    }
  }
  const { data, error } = await auth.supabase.rpc("apply_schedule_batch_v020", {
    schedule_rows: rows,
    administrator_uuid: auth.context.id
  });
  if (error) return fail("O lote não foi aplicado. Nenhuma escala foi alterada.", 409, error.message);
  await writeAuditLog({
    supabase: auth.supabase,
    context: auth.context,
    action,
    entity: "work_schedules",
    newData: { schedule_ids: data, count: rows.length }
  });
  return ok({ scheduleIds: data || [], count: rows.length });
}

async function findClosedSchedule(auth: AuthenticatedAdmin, schedules: any[]) {
  for (const schedule of schedules) {
    const { data: employee } = await auth.supabase.from("employees").select("branch_id").eq("id", schedule.employee_id).maybeSingle();
    const branchId = schedule.branch_id || employee?.branch_id;
    if (!branchId) continue;
    const closed = await hasClosedPayrollForRange({
      supabase: auth.supabase,
      employeeId: schedule.employee_id,
      branchId,
      startDate: schedule.effective_from,
      endDate: schedule.effective_until
    });
    if (closed) return closed;
  }
  return null;
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise os dados da ação em lote: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  const body = parsed.data;

  if (body.action === "apply_template") {
    const permissionError = await requirePermission({ ...auth, permission: "schedules.create" });
    if (permissionError) return permissionError;
    const employeeScopeError = await ensureEmployeesInScope(auth, body.employee_ids);
    if (employeeScopeError) return employeeScopeError;
    const { data: template, error: templateError } = await auth.supabase
      .from("shift_templates")
      .select("*")
      .eq("id", body.template_id)
      .eq("active", true)
      .maybeSingle();
    if (templateError) return fail("Erro ao carregar modelo de turno.", 500, templateError.message);
    if (!template) return fail("Modelo de turno ativo não encontrado.", 404);
    if (template.branch_id && !canAccessBranch(auth.context, template.branch_id)) return fail("Você não tem acesso à filial deste turno.", 403);
    const rows: BatchSchedule[] = body.employee_ids.map((employeeId) => ({
      employee_id: employeeId,
      branch_id: template.branch_id,
      department_id: template.department_id,
      shift_template_id: template.id,
      title: template.name,
      work_days: body.work_days,
      expected_start_time: template.start_time,
      expected_end_time: template.end_time,
      expected_daily_minutes: template.daily_minutes,
      expected_lunch_minutes: template.lunch_minutes,
      expected_lunch_start_time: template.lunch_start_time,
      expected_lunch_end_time: template.lunch_end_time,
      effective_from: body.effective_from,
      effective_until: body.effective_until || null,
      schedule_type: body.effective_until ? "temporary" : "recurring",
      ends_next_day: template.ends_next_day,
      schedule_status: body.schedule_status,
      origin: "bulk_template"
    }));
    return insertBatch(auth, rows, "apply_shift_template_batch");
  }

  if (body.action === "copy_week") {
    const permissionError = await requirePermission({ ...auth, permission: "schedules.create" });
    if (permissionError) return permissionError;
    if (!canAccessBranch(auth.context, body.branch_id)) return fail("Você não tem acesso a esta filial.", 403);
    const sourceEnd = dateAtOffset(body.source_start, 6);
    let query = auth.supabase
      .from("work_schedules")
      .select("*")
      .eq("branch_id", body.branch_id)
      .eq("active", true)
      .lte("effective_from", sourceEnd)
      .or(`effective_until.is.null,effective_until.gte.${body.source_start}`);
    if (body.employee_ids?.length) query = query.in("employee_id", body.employee_ids);
    const { data: sourceSchedules, error } = await query;
    if (error) return fail("Erro ao carregar a semana de origem.", 500, error.message);
    const rows: BatchSchedule[] = [];
    for (const schedule of sourceSchedules || []) {
      for (let offset = 0; offset < 7; offset += 1) {
        const sourceDate = dateAtOffset(body.source_start, offset);
        const weekday = new Date(`${sourceDate}T12:00:00Z`).getUTCDay();
        const matches = schedule.specific_date
          ? schedule.specific_date === sourceDate
          : schedule.weekday === weekday || schedule.work_days?.includes(weekday);
        if (!matches) continue;
        const targetDate = dateAtOffset(body.target_start, offset);
        rows.push({
          employee_id: schedule.employee_id,
          branch_id: schedule.branch_id,
          department_id: schedule.department_id,
          shift_template_id: schedule.shift_template_id,
          title: `${schedule.title} — cópia semanal`,
          work_days: [new Date(`${targetDate}T12:00:00Z`).getUTCDay()],
          specific_date: targetDate,
          expected_start_time: schedule.expected_start_time,
          expected_end_time: schedule.expected_end_time,
          expected_daily_minutes: schedule.expected_daily_minutes,
          expected_lunch_minutes: schedule.expected_lunch_minutes,
          expected_lunch_start_time: schedule.expected_lunch_start_time,
          expected_lunch_end_time: schedule.expected_lunch_end_time,
          effective_from: targetDate,
          effective_until: targetDate,
          schedule_type: "specific_date",
          ends_next_day: schedule.ends_next_day,
          schedule_status: "draft",
          origin: "copied_week"
        });
      }
    }
    if (!rows.length) return fail("Nenhuma escala foi encontrada na semana de origem.", 404);
    return insertBatch(auth, rows, "copy_schedule_week");
  }

  if (body.action === "change_lunch") {
    const permissionError = await requirePermission({ ...auth, permission: "schedules.update" });
    if (permissionError) return permissionError;
    const lunchMinutes = calculateNetMinutes({
      expected_start_time: body.lunch_start_time,
      expected_end_time: body.lunch_end_time,
      expected_lunch_minutes: 0,
      ends_next_day: false
    });
    if (!Number.isFinite(lunchMinutes) || lunchMinutes <= 0 || lunchMinutes > 360) {
      return fail("O intervalo informado precisa ter entre 1 e 360 minutos.", 400);
    }
    const { data: schedules, error: schedulesError } = await auth.supabase
      .from("work_schedules")
      .select("id, employee_id, branch_id, effective_from, effective_until")
      .in("id", body.schedule_ids);
    if (schedulesError) return fail("Erro ao validar escalas.", 500, schedulesError.message);
    if ((schedules || []).some((schedule) => schedule.branch_id && !canAccessBranch(auth.context, schedule.branch_id))) {
      return fail("Uma ou mais escalas estão fora do seu acesso.", 403);
    }
    const closed = await findClosedSchedule(auth, schedules || []);
    if (closed) return fail(`Uma das escalas alcança a folha fechada "${closed.title}". Reabra a competência antes da alteração em lote.`, 409);
    const { data, error } = await auth.supabase
      .from("work_schedules")
      .update({
        expected_lunch_start_time: body.lunch_start_time,
        expected_lunch_end_time: body.lunch_end_time,
        expected_lunch_minutes: lunchMinutes,
        updated_by: auth.context.id
      })
      .in("id", body.schedule_ids)
      .select("id");
    if (error) return fail("Erro ao alterar os horários de almoço.", 500, error.message);
    await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "bulk_change_lunch", entity: "work_schedules", newData: { schedule_ids: body.schedule_ids, lunch_minutes: lunchMinutes } });
    return ok({ count: data?.length || 0 });
  }

  if (body.action === "publish") {
    const permissionError = await requirePermission({ ...auth, permission: "schedules.publish" });
    if (permissionError) return permissionError;
    const { data: schedules, error: schedulesError } = await auth.supabase.from("work_schedules").select("id, employee_id, branch_id, effective_from, effective_until").in("id", body.schedule_ids);
    if (schedulesError) return fail("Erro ao validar escalas.", 500, schedulesError.message);
    if ((schedules || []).some((schedule) => schedule.branch_id && !canAccessBranch(auth.context, schedule.branch_id))) {
      return fail("Uma ou mais escalas estão fora do seu acesso.", 403);
    }
    const closed = await findClosedSchedule(auth, schedules || []);
    if (closed) return fail(`Uma das escalas alcança a folha fechada "${closed.title}". Reabra a competência antes da publicação.`, 409);
    const { data, error } = await auth.supabase
      .from("work_schedules")
      .update({
        schedule_status: "published",
        published_at: new Date().toISOString(),
        published_by: auth.context.id,
        updated_by: auth.context.id
      })
      .in("id", body.schedule_ids)
      .select("id");
    if (error) return fail("Erro ao publicar escalas.", 500, error.message);
    await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "publish_schedules", entity: "work_schedules", newData: { schedule_ids: body.schedule_ids } });
    return ok({ count: data?.length || 0 });
  }

  const permissionError = await requirePermission({ ...auth, permission: "branches.manage" });
  if (permissionError) return permissionError;
  if (!canAccessBranch(auth.context, body.source_branch_id) || !canAccessBranch(auth.context, body.target_branch_id)) {
    return fail("Você precisa ter acesso às duas filiais.", 403);
  }
  const { data: source, error: sourceError } = await auth.supabase
    .from("branch_operating_hours")
    .select("*")
    .eq("branch_id", body.source_branch_id)
    .is("effective_until", null)
    .order("effective_from", { ascending: false });
  if (sourceError) return fail("Erro ao carregar horários da filial de origem.", 500, sourceError.message);
  const latestByWeekday = new Map<number, Record<string, unknown>>();
  for (const row of source || []) {
    if (!latestByWeekday.has(row.weekday)) latestByWeekday.set(row.weekday, row);
  }
  if (!latestByWeekday.size) return fail("A filial de origem não possui horários vigentes.", 404);
  const rows = [...latestByWeekday.values()].map((row) => ({
    branch_id: body.target_branch_id,
    weekday: row.weekday,
    public_open_time: row.public_open_time,
    public_close_time: row.public_close_time,
    internal_open_time: row.internal_open_time,
    internal_close_time: row.internal_close_time,
    crosses_midnight: row.crosses_midnight,
    is_closed: row.is_closed,
    effective_from: body.effective_from,
    effective_until: null,
    created_by: auth.context.id,
    updated_by: auth.context.id
  }));
  const { data, error } = await auth.supabase
    .from("branch_operating_hours")
    .upsert(rows, { onConflict: "branch_id,weekday,effective_from" })
    .select("id");
  if (error) return fail("Erro ao copiar horários da filial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "copy_branch_hours", entity: "branch_operating_hours", newData: { source_branch_id: body.source_branch_id, target_branch_id: body.target_branch_id, count: data?.length || 0 } });
  return ok({ count: data?.length || 0 });
}
