import {
  dateKeyInTimezone,
  minutesSinceMidnight,
  nowIso,
  parseTimeToMinutes
} from "@/lib/calculations";
import { fetchOperationalHolidays } from "@/lib/services/holiday-operations";
import { resolveExpectedJourney } from "@/lib/services/schedule-engine";
import type { SupabaseClient } from "@supabase/supabase-js";

function previousDateKey(dateKey: string) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

type ClockEmployee = {
  id: string;
  branch_id: string;
  work_days: number[];
  expected_start_time: string;
  expected_end_time: string;
  expected_daily_minutes: number;
  expected_lunch_minutes: number;
  expected_lunch_start_time?: string | null;
  expected_lunch_end_time?: string | null;
};

export async function loadClockContext(params: {
  supabase: SupabaseClient;
  employee: ClockEmployee;
  timestamp?: string;
}) {
  const { supabase, employee } = params;
  const timestamp = params.timestamp || nowIso();
  const today = dateKeyInTimezone();
  const yesterday = previousDateKey(today);

  const { data: schedules, error: schedulesError } = await supabase
    .from("work_schedules")
    .select("*, schedule_breaks(*), shift_templates(entry_tolerance_minutes,exit_tolerance_minutes,overtime_allowed)")
    .eq("employee_id", employee.id)
    .eq("active", true)
    .eq("schedule_status", "published")
    .lte("effective_from", today)
    .or(`effective_until.is.null,effective_until.gte.${yesterday}`);
  if (schedulesError) throw new Error(`Erro ao buscar escala do funcionário: ${schedulesError.message}`);

  const branchIds = [...new Set([
    employee.branch_id,
    ...(schedules || []).map((schedule: { branch_id?: string | null }) => schedule.branch_id).filter(Boolean)
  ])] as string[];

  const [holidays, entriesResult] = await Promise.all([
    fetchOperationalHolidays({
      supabase,
      startDate: yesterday,
      endDate: today,
      branchIds
    }),
    supabase
      .from("time_entries")
      .select("*")
      .eq("employee_id", employee.id)
      .in("entry_date", [yesterday, today])
      .order("entry_timestamp", { ascending: true })
  ]);
  if (entriesResult.error) throw new Error(`Erro ao buscar pontos da jornada: ${entriesResult.error.message}`);

  const todayJourney = resolveExpectedJourney({
    employee,
    dateKey: today,
    schedules: (schedules || []) as any,
    holidays: holidays as any
  });
  const yesterdayJourney = resolveExpectedJourney({
    employee,
    dateKey: yesterday,
    schedules: (schedules || []) as any,
    holidays: holidays as any
  });

  const recentEntries = entriesResult.data || [];
  const yesterdayEntries = recentEntries.filter((entry: any) => entry.entry_date === yesterday);
  const usableYesterdayEntries = yesterdayEntries.filter((entry: any) =>
    ["valid", "pending_review", "adjusted"].includes(entry.status)
  );
  const previousJourneyOpen =
    usableYesterdayEntries.some((entry: any) => entry.action === "start_shift") &&
    !usableYesterdayEntries.some((entry: any) => entry.action === "end_shift");
  const registeredMinutesNow = minutesSinceMidnight(new Date(timestamp));
  const yesterdayEndMinutes = parseTimeToMinutes(yesterdayJourney.expected_end_time);
  const withinYesterdayOvernightWindow =
    yesterdayJourney.expected &&
    yesterdayJourney.ends_next_day &&
    previousJourneyOpen &&
    registeredMinutesNow <= yesterdayEndMinutes + 120;
  const workPeriodReference = withinYesterdayOvernightWindow ? yesterday : today;
  const journey = withinYesterdayOvernightWindow ? yesterdayJourney : todayJourney;
  const entries = recentEntries.filter((entry: any) => entry.entry_date === workPeriodReference);

  return {
    today,
    yesterday,
    timestamp,
    workPeriodReference,
    journey,
    entries,
    schedules: schedules || [],
    registeredMinutesNow
  };
}
