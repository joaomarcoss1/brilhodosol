import { NextRequest } from "next/server";
import { hasClosedPayrollForDate } from "@/lib/server/closed-periods";
import { requireAdmin } from "@/lib/server/auth";
import { fail, ok, readJson } from "@/lib/server/http";
import { assertEmployeeInScope, canAccessBranch, scopeByBranch } from "@/lib/server/branch-permissions";
import { requirePermission } from "@/lib/server/permissions";
import {
  computeEarlyLeaveFromJourney,
  computeLateFromJourney,
  fetchScheduleContext,
  resolveExpectedJourney
} from "@/lib/services/schedule-engine";
import {
  manualTimeEntryCreateSchema,
  timeEntryAdjustmentSchema,
  zodErrorMessage
} from "@/lib/validation/schemas";

function dateKeyInFortaleza(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Data/hora inválida.");
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function minutesInFortaleza(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Data/hora inválida.");
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Fortaleza",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value || 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value || 0);
  return hour * 60 + minute;
}
export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "time_entries.view" });
  if (permissionError) return permissionError;
  const params = request.nextUrl.searchParams;
  const page = Math.max(1, Number(params.get("page") || 1));
  const pageSize = Math.min(200, Math.max(10, Number(params.get("pageSize") || 50)));
  let query = scopeByBranch(auth.supabase
    .from("time_entries")
    .select("*, employees(full_name, role), branches:branches!time_entries_branch_id_fkey(name)", { count: "exact" })
    .order("entry_timestamp", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1), auth.context, "branch_id");
  if (params.get("branchId")) {
    if (!canAccessBranch(auth.context, params.get("branchId"))) return fail("Você não tem acesso a esta filial.", 403);
    query = query.eq("branch_id", params.get("branchId"));
  }
  if (params.get("employeeId")) {
    const employeeScopeError = await assertEmployeeInScope({ supabase: auth.supabase, context: auth.context, employeeId: params.get("employeeId") || "" });
    if (employeeScopeError) return employeeScopeError;
    query = query.eq("employee_id", params.get("employeeId"));
  }
  if (params.get("status")) query = query.eq("status", params.get("status"));
  if (params.get("action")) query = query.eq("action", params.get("action"));
  if (params.get("startDate")) query = query.gte("entry_date", params.get("startDate"));
  if (params.get("endDate")) query = query.lte("entry_date", params.get("endDate"));
  if (params.get("occurrenceType") === "late") query = query.gt("late_minutes", 0);
  if (params.get("occurrenceType") === "early_leave") query = query.gt("early_leave_minutes", 0);
  if (params.get("occurrenceType") === "outside_radius") query = query.eq("inside_allowed_radius", false);
  const { data, error, count } = await query;
  if (error) return fail("Erro ao listar pontos.", 500, error.message);
  return ok({
    entries: data || [],
    pagination: { page, pageSize, total: count || 0, pages: Math.max(1, Math.ceil(Number(count || 0) / pageSize)) }
  });
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "time_entries.adjust" });
  if (permissionError) return permissionError;
  const parsed = timeEntryAdjustmentSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(zodErrorMessage(parsed.error), 400);
  const body = parsed.data;

  const { data: oldData, error: oldError } = await auth.supabase.from("time_entries").select("*").eq("id", body.id).maybeSingle();
  if (oldError || !oldData) return fail("Ponto não encontrado.", 404, oldError?.message);

  if (!canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a este ponto.", 403);

  const closed = await hasClosedPayrollForDate({
    supabase: auth.supabase,
    employeeId: oldData.employee_id,
    branchId: oldData.branch_id,
    date: oldData.entry_date
  });
  if (closed) {
    return fail(`Este ponto pertence à folha fechada "${closed.title}". Reabra ou gere revisão antes de alterar.`, 409);
  }

  const action = body.action || oldData.action;
  const entryTimestamp = body.entry_timestamp || oldData.entry_timestamp;
  let newEntryDate: string;
  try {
    newEntryDate = dateKeyInFortaleza(entryTimestamp);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Data/hora inválida.", 400);
  }
  if (newEntryDate !== oldData.entry_date) {
    const newDateClosed = await hasClosedPayrollForDate({
      supabase: auth.supabase,
      employeeId: oldData.employee_id,
      branchId: oldData.branch_id,
      date: newEntryDate
    });
    if (newDateClosed) return fail(`A nova data pertence à folha fechada "${newDateClosed.title}". Reabra antes de ajustar.`, 409);
  }
  const { data: employee, error: employeeError } = await auth.supabase
    .from("employees")
    .select("id,branch_id,work_days,expected_start_time,expected_end_time,expected_daily_minutes,expected_lunch_minutes,expected_lunch_start_time,expected_lunch_end_time")
    .eq("id", oldData.employee_id)
    .single();
  if (employeeError || !employee) return fail("Funcionário do ponto não foi encontrado.", 404, employeeError?.message);
  const scheduleContext = await fetchScheduleContext({
    supabase: auth.supabase,
    employeeIds: [employee.id],
    branchIds: [employee.branch_id],
    startDate: newEntryDate,
    endDate: newEntryDate
  });
  const journey = resolveExpectedJourney({
    employee,
    dateKey: newEntryDate,
    schedules: scheduleContext.schedules,
    holidays: scheduleContext.holidays
  });
  const registeredMinutes = minutesInFortaleza(entryTimestamp);
  const lateMinutes = action === "start_shift"
    ? computeLateFromJourney(journey, registeredMinutes, Number(journey.entry_tolerance_minutes ?? 15))
    : 0;
  const earlyLeaveMinutes = action === "end_shift"
    ? computeEarlyLeaveFromJourney(journey, registeredMinutes, Number(journey.exit_tolerance_minutes ?? 15))
    : 0;
  const { data: adjustedId, error } = await auth.supabase.rpc("adjust_time_entry_v230", {
    entry_uuid: oldData.id,
    replacement: {
      action,
      entry_timestamp: entryTimestamp,
      entry_date: newEntryDate,
      late_minutes: lateMinutes,
      early_leave_minutes: earlyLeaveMinutes,
      justification_text: body.justification_text ?? oldData.justification_text ?? null,
      review_flags: Array.isArray(body.review_flags) ? body.review_flags : ["ponto_ajustado_manual"],
      adjustment_reason: String(body.adjustment_reason).trim(),
      expected_start_time: journey.expected_start_time,
      expected_end_time: journey.expected_end_time,
      expected_daily_minutes: journey.expected_daily_minutes,
      expected_lunch_minutes: journey.expected_lunch_minutes,
      expected_lunch_start_time: journey.expected_lunch_start_time || null,
      expected_lunch_end_time: journey.expected_lunch_end_time || null,
      applied_schedule_id: journey.schedule_id || null,
      schedule_snapshot: {
        schedule_id: journey.schedule_id || null,
        source: journey.source,
        branch_id: journey.branch_id,
        work_period_reference: newEntryDate,
        expected: journey.expected,
        expected_start_time: journey.expected_start_time,
        expected_end_time: journey.expected_end_time,
        expected_daily_minutes: journey.expected_daily_minutes,
        expected_lunch_minutes: journey.expected_lunch_minutes,
        expected_lunch_start_time: journey.expected_lunch_start_time || null,
        expected_lunch_end_time: journey.expected_lunch_end_time || null,
        ends_next_day: journey.ends_next_day,
        breaks: journey.schedule_breaks
      }
    },
    administrator_uuid: auth.context.id
  });
  if (error) return fail("O ajuste não foi aplicado e o ponto original foi preservado.", 500, error.message);
  const { data, error: reloadError } = await auth.supabase.from("time_entries").select("*").eq("id", adjustedId).single();
  if (reloadError) return fail("O ajuste foi salvo, mas não pôde ser recarregado.", 500, reloadError.message);
  return ok({ entry: data });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "time_entries.adjust" });
  if (permissionError) return permissionError;
  const parsed = manualTimeEntryCreateSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(zodErrorMessage(parsed.error), 400);
  const body = parsed.data;
  const scopeError = await assertEmployeeInScope({ supabase: auth.supabase, context: auth.context, employeeId: body.employee_id });
  if (scopeError) return scopeError;
  if (!canAccessBranch(auth.context, body.branch_id)) return fail("Você não tem acesso à filial informada.", 403);
  let entryDate: string;
  try {
    entryDate = dateKeyInFortaleza(String(body.entry_timestamp));
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Data/hora inválida.", 400);
  }
  const closed = await hasClosedPayrollForDate({
    supabase: auth.supabase,
    employeeId: body.employee_id,
    branchId: body.branch_id,
    date: entryDate
  });
  if (closed) return fail(`Este dia pertence à folha fechada "${closed.title}". Reabra antes de adicionar ponto.`, 409);

  const { data: employee, error: employeeError } = await auth.supabase
    .from("employees")
    .select("id,branch_id,work_days,expected_start_time,expected_end_time,expected_daily_minutes,expected_lunch_minutes,expected_lunch_start_time,expected_lunch_end_time")
    .eq("id", body.employee_id)
    .maybeSingle();
  if (employeeError || !employee) return fail("Funcionário não encontrado.", 404, employeeError?.message);

  const scheduleContext = await fetchScheduleContext({
    supabase: auth.supabase,
    employeeIds: [employee.id],
    branchIds: [body.branch_id],
    startDate: entryDate,
    endDate: entryDate
  });
  const journey = resolveExpectedJourney({
    employee,
    dateKey: entryDate,
    schedules: scheduleContext.schedules,
    holidays: scheduleContext.holidays
  });
  const registeredMinutes = minutesInFortaleza(body.entry_timestamp);
  const lateMinutes = body.action === "start_shift"
    ? computeLateFromJourney(journey, registeredMinutes, Number(journey.entry_tolerance_minutes ?? 15))
    : 0;
  const earlyLeaveMinutes = body.action === "end_shift"
    ? computeEarlyLeaveFromJourney(journey, registeredMinutes, Number(journey.exit_tolerance_minutes ?? 15))
    : 0;
  const { data: entryId, error } = await auth.supabase.rpc("create_manual_time_entry_v230", {
    entry_record: {
      employee_id: body.employee_id,
      branch_id: body.branch_id,
      action: body.action,
      entry_timestamp: body.entry_timestamp,
      entry_date: entryDate,
      work_period_reference: entryDate,
      late_minutes: lateMinutes,
      early_leave_minutes: earlyLeaveMinutes,
      required_justification: false,
      justification_text: body.justification_text || null,
      device_info: "lançamento administrativo",
      status: "adjusted",
      occurrence_review_status: "adjusted",
      review_flags: ["ponto_adicionado_manual"],
      adjustment_reason: body.adjustment_reason,
      expected_start_time: journey.expected_start_time,
      expected_end_time: journey.expected_end_time,
      expected_daily_minutes: journey.expected_daily_minutes,
      expected_lunch_minutes: journey.expected_lunch_minutes,
      expected_lunch_start_time: journey.expected_lunch_start_time || null,
      expected_lunch_end_time: journey.expected_lunch_end_time || null,
      applied_schedule_id: journey.schedule_id || null,
      schedule_snapshot: {
        schedule_id: journey.schedule_id || null,
        source: journey.source,
        branch_id: journey.branch_id,
        expected: journey.expected,
        ends_next_day: journey.ends_next_day,
        breaks: journey.schedule_breaks
      }
    },
    administrator_uuid: auth.context.id
  });
  if (error) {
    const status = /ordem|já existe|filial|folha fechada|jornada/i.test(error.message) ? 409 : 500;
    return fail("O ponto manual não foi criado e nenhum registro foi alterado.", status, error.message);
  }
  const { data, error: reloadError } = await auth.supabase.from("time_entries").select("*").eq("id", entryId).single();
  if (reloadError) return fail("O ponto foi criado, mas não pôde ser recarregado.", 500, reloadError.message);
  return ok({ entry: data });
}
