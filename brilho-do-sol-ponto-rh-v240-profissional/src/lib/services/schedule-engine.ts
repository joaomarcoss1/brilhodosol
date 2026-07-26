import type { SupabaseClient } from "@supabase/supabase-js";
import { isNonWorkingDay, parseTimeToMinutes, weekdayFromDateKey } from "@/lib/calculations";
import type { Employee, MinimalHoliday } from "@/types/domain";
import { fetchOperationalHolidays } from "@/lib/services/holiday-operations";

export type WorkScheduleRule = {
  id?: string;
  employee_id: string;
  branch_id?: string | null;
  work_days: number[];
  weekday?: number | null;
  specific_date?: string | null;
  expected_start_time: string;
  expected_end_time: string;
  expected_daily_minutes: number;
  expected_lunch_minutes: number;
  expected_lunch_start_time?: string | null;
  expected_lunch_end_time?: string | null;
  ends_next_day?: boolean;
  effective_from: string;
  effective_until?: string | null;
  active: boolean;
  priority?: number | null;
  schedule_type?: "recurring" | "specific_date" | "temporary" | "day_off" | "holiday" | "coverage";
  schedule_status?: "draft" | "published" | "superseded" | "cancelled";
  rotation_cycle_days?: number | null;
  rotation_work_days?: number | null;
  rotation_anchor_date?: string | null;
  schedule_breaks?: Array<{
    id?: string;
    break_type: string;
    expected_start_time?: string | null;
    expected_end_time?: string | null;
    flexible_start_from?: string | null;
    flexible_start_until?: string | null;
    expected_minutes: number;
    mandatory?: boolean;
    sequence?: number;
  }>;
  shift_templates?: {
    entry_tolerance_minutes?: number | null;
    exit_tolerance_minutes?: number | null;
    overtime_allowed?: boolean | null;
  } | null;
};

export type ExpectedJourney = {
  date: string;
  branch_id: string;
  expected: boolean;
  source: "schedule" | "employee_default" | "non_working_day";
  schedule_id?: string;
  expected_start_time: string;
  expected_end_time: string;
  expected_daily_minutes: number;
  expected_lunch_minutes: number;
  expected_lunch_start_time?: string | null;
  expected_lunch_end_time?: string | null;
  ends_next_day: boolean;
  weekday: number;
  reason?: string;
  schedule_breaks: NonNullable<WorkScheduleRule["schedule_breaks"]>;
  entry_tolerance_minutes?: number | null;
  exit_tolerance_minutes?: number | null;
  overtime_allowed?: boolean | null;
};

function normalizeTime(time: string) {
  return time.length >= 5 ? time.slice(0, 5) : time;
}

function endsOnNextDay(startTime: string, endTime: string, explicit?: boolean) {
  return Boolean(explicit) || parseTimeToMinutes(endTime) <= parseTimeToMinutes(startTime);
}

function activeForDate(schedule: WorkScheduleRule, dateKey: string) {
  if (!schedule.active) return false;
  if (schedule.schedule_status && schedule.schedule_status !== "published") return false;
  if (schedule.effective_from && schedule.effective_from > dateKey) return false;
  if (schedule.effective_until && schedule.effective_until < dateKey) return false;
  return true;
}

function scheduleMatches(schedule: WorkScheduleRule, employee: Pick<Employee, "id" | "branch_id">, dateKey: string, weekday: number) {
  if (schedule.employee_id !== employee.id) return false;
  // Uma escala explícita pode deslocar temporariamente o funcionário para outra
  // filial. A autorização de ponto é validada separadamente no backend.
  if (!activeForDate(schedule, dateKey)) return false;
  const rotationActive = Boolean(schedule.rotation_cycle_days && schedule.rotation_work_days && schedule.rotation_anchor_date);
  if (rotationActive) {
    const current = Date.parse(`${dateKey}T12:00:00Z`);
    const anchor = Date.parse(`${schedule.rotation_anchor_date}T12:00:00Z`);
    if (!Number.isFinite(current) || !Number.isFinite(anchor) || current < anchor) return false;
    const elapsedDays = Math.floor((current - anchor) / 86400000);
    const cyclePosition = elapsedDays % Number(schedule.rotation_cycle_days);
    if (cyclePosition >= Number(schedule.rotation_work_days)) return false;
  }
  if (schedule.specific_date && schedule.specific_date !== dateKey) return false;
  if (!rotationActive) {
    if (schedule.weekday !== null && schedule.weekday !== undefined && schedule.weekday !== weekday) return false;
    if (!schedule.specific_date && (schedule.weekday === null || schedule.weekday === undefined) && !schedule.work_days.includes(weekday)) return false;
  }
  return true;
}

function schedulePrecedence(schedule: WorkScheduleRule) {
  if (schedule.schedule_type === "day_off" || schedule.schedule_type === "holiday") return 0;
  if (schedule.schedule_type === "specific_date" || schedule.specific_date) return 1;
  if (schedule.schedule_type === "coverage") return 2;
  if (schedule.schedule_type === "temporary") return 3;
  return 4;
}

export function resolveExpectedJourney(params: {
  employee: Pick<
    Employee,
    | "id"
    | "branch_id"
    | "work_days"
    | "expected_start_time"
    | "expected_end_time"
    | "expected_daily_minutes"
    | "expected_lunch_minutes"
    | "expected_lunch_start_time"
    | "expected_lunch_end_time"
  >;
  dateKey: string;
  schedules?: WorkScheduleRule[];
  holidays?: MinimalHoliday[];
}): ExpectedJourney {
  const { employee, dateKey, schedules = [], holidays = [] } = params;
  const weekday = weekdayFromDateKey(dateKey);

  if (isNonWorkingDay(dateKey, employee.branch_id, holidays)) {
    return {
      date: dateKey,
      branch_id: employee.branch_id,
      expected: false,
      source: "non_working_day",
      expected_start_time: normalizeTime(employee.expected_start_time),
      expected_end_time: normalizeTime(employee.expected_end_time),
      expected_daily_minutes: Number(employee.expected_daily_minutes || 0),
      expected_lunch_minutes: Number(employee.expected_lunch_minutes || 0),
      expected_lunch_start_time: employee.expected_lunch_start_time ? normalizeTime(employee.expected_lunch_start_time) : null,
      expected_lunch_end_time: employee.expected_lunch_end_time ? normalizeTime(employee.expected_lunch_end_time) : null,
      ends_next_day: endsOnNextDay(employee.expected_start_time, employee.expected_end_time),
      weekday,
      reason: "Feriado, folga ou dia sem expediente",
      schedule_breaks: []
    };
  }

  const match = schedules
    .filter((schedule) => scheduleMatches(schedule, employee, dateKey, weekday))
    .sort((a, b) => {
      const typeScore = schedulePrecedence(a) - schedulePrecedence(b);
      if (typeScore !== 0) return typeScore;
      const dateScore = Number(Boolean(b.specific_date)) - Number(Boolean(a.specific_date));
      if (dateScore !== 0) return dateScore;
      const weekdayScore = Number(b.weekday !== null && b.weekday !== undefined) - Number(a.weekday !== null && a.weekday !== undefined);
      if (weekdayScore !== 0) return weekdayScore;
      const priorityScore = Number(b.priority ?? 10) - Number(a.priority ?? 10);
      if (priorityScore !== 0) return priorityScore;
      const effectiveScore = String(b.effective_from || "").localeCompare(String(a.effective_from || ""));
      if (effectiveScore !== 0) return effectiveScore;
      return String(a.id || "").localeCompare(String(b.id || ""));
    })[0];

  if (match) {
    const workDays = match.weekday !== null && match.weekday !== undefined ? [match.weekday] : match.work_days;
    const isDayOff = match.schedule_type === "day_off" || match.schedule_type === "holiday";
    const isRotation = Boolean(match.rotation_cycle_days && match.rotation_work_days && match.rotation_anchor_date);
    return {
      date: dateKey,
      branch_id: match.branch_id || employee.branch_id,
      expected: !isDayOff && (isRotation || workDays.includes(weekday)),
      source: "schedule",
      schedule_id: match.id,
      expected_start_time: normalizeTime(match.expected_start_time),
      expected_end_time: normalizeTime(match.expected_end_time),
      expected_daily_minutes: Number(match.expected_daily_minutes || 0),
      expected_lunch_minutes: Number(match.expected_lunch_minutes || 0),
      expected_lunch_start_time: match.expected_lunch_start_time ? normalizeTime(match.expected_lunch_start_time) : null,
      expected_lunch_end_time: match.expected_lunch_end_time ? normalizeTime(match.expected_lunch_end_time) : null,
      ends_next_day: endsOnNextDay(match.expected_start_time, match.expected_end_time, match.ends_next_day),
      weekday,
      reason: isDayOff ? "Folga ou dispensa publicada na escala" : undefined,
      schedule_breaks: [...(match.schedule_breaks || [])].sort((first, second) => Number(first.sequence || 0) - Number(second.sequence || 0)),
      entry_tolerance_minutes: match.shift_templates?.entry_tolerance_minutes ?? null,
      exit_tolerance_minutes: match.shift_templates?.exit_tolerance_minutes ?? null,
      overtime_allowed: match.shift_templates?.overtime_allowed ?? null
    };
  }

  const rotationOffDay = schedules.find((schedule) =>
    schedule.employee_id === employee.id &&
    Boolean(schedule.rotation_cycle_days && schedule.rotation_work_days && schedule.rotation_anchor_date) &&
    Boolean(schedule.rotation_anchor_date && schedule.rotation_anchor_date <= dateKey) &&
    activeForDate(schedule, dateKey)
  );
  if (rotationOffDay) {
    return {
      date: dateKey,
      branch_id: rotationOffDay.branch_id || employee.branch_id,
      expected: false,
      source: "non_working_day",
      schedule_id: rotationOffDay.id,
      expected_start_time: normalizeTime(rotationOffDay.expected_start_time),
      expected_end_time: normalizeTime(rotationOffDay.expected_end_time),
      expected_daily_minutes: Number(rotationOffDay.expected_daily_minutes || 0),
      expected_lunch_minutes: Number(rotationOffDay.expected_lunch_minutes || 0),
      expected_lunch_start_time: rotationOffDay.expected_lunch_start_time ? normalizeTime(rotationOffDay.expected_lunch_start_time) : null,
      expected_lunch_end_time: rotationOffDay.expected_lunch_end_time ? normalizeTime(rotationOffDay.expected_lunch_end_time) : null,
      ends_next_day: endsOnNextDay(rotationOffDay.expected_start_time, rotationOffDay.expected_end_time, rotationOffDay.ends_next_day),
      weekday,
      reason: "Folga prevista pelo ciclo de revezamento",
      schedule_breaks: []
    };
  }

  return {
    date: dateKey,
    branch_id: employee.branch_id,
    expected: employee.work_days.includes(weekday),
    source: "employee_default",
    expected_start_time: normalizeTime(employee.expected_start_time),
    expected_end_time: normalizeTime(employee.expected_end_time),
    expected_daily_minutes: Number(employee.expected_daily_minutes || 0),
    expected_lunch_minutes: Number(employee.expected_lunch_minutes || 0),
    expected_lunch_start_time: employee.expected_lunch_start_time ? normalizeTime(employee.expected_lunch_start_time) : null,
    expected_lunch_end_time: employee.expected_lunch_end_time ? normalizeTime(employee.expected_lunch_end_time) : null,
    ends_next_day: endsOnNextDay(employee.expected_start_time, employee.expected_end_time),
    weekday,
    schedule_breaks: []
  };
}

export function computeLateFromJourney(journey: ExpectedJourney, registeredAtMinutes: number, tolerance: number) {
  if (!journey.expected) return 0;
  const diff = registeredAtMinutes - parseTimeToMinutes(journey.expected_start_time);
  return diff > tolerance ? diff : 0;
}

export function computeEarlyLeaveFromJourney(journey: ExpectedJourney, registeredAtMinutes: number, tolerance: number) {
  if (!journey.expected) return 0;
  const expectedEnd = parseTimeToMinutes(journey.expected_end_time) + (journey.ends_next_day ? 24 * 60 : 0);
  const registered = registeredAtMinutes + (journey.ends_next_day && registeredAtMinutes < parseTimeToMinutes(journey.expected_start_time) ? 24 * 60 : 0);
  const diff = expectedEnd - registered;
  return diff > tolerance ? diff : 0;
}

export async function fetchScheduleContext(params: {
  supabase: SupabaseClient;
  employeeIds: string[];
  branchIds?: string[];
  startDate: string;
  endDate: string;
}) {
  const { supabase, employeeIds, branchIds, startDate, endDate } = params;
  const schedulesQuery = supabase
    .from("work_schedules")
    .select("*, schedule_breaks(*), shift_templates(entry_tolerance_minutes,exit_tolerance_minutes,overtime_allowed)")
    .in("employee_id", employeeIds.length ? employeeIds : ["00000000-0000-0000-0000-000000000000"])
    .eq("active", true)
    .eq("schedule_status", "published")
    .lte("effective_from", endDate)
    .or(`effective_until.is.null,effective_until.gte.${startDate}`);

  const [{ data: schedules, error: schedulesError }, holidays] = await Promise.all([
    schedulesQuery,
    fetchOperationalHolidays({ supabase, startDate, endDate, branchIds })
  ]);
  if (schedulesError) throw new Error(schedulesError.message);
  return {
    schedules: (schedules || []) as WorkScheduleRule[],
    holidays
  };
}
