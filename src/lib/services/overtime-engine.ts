import { calculateWorkedMinutes, weekdayFromDateKey } from "@/lib/calculations";
import { moneyNumber } from "@/lib/services/money";
import { resolveExpectedJourney, type WorkScheduleRule } from "@/lib/services/schedule-engine";
import type { Employee, MinimalHoliday, PayrollRuleSet, SystemSettings, TimeEntry } from "@/types/domain";

export type OvertimeCandidate = {
  employee_id: string;
  branch_id: string;
  entry_date: string;
  worked_minutes: number;
  expected_minutes: number;
  calculated_overtime_minutes: number;
  approved_overtime_minutes: number;
  estimated_amount: number;
  category: string;
  multiplier: number;
  salary_hour_divisor: number;
  night_worked_minutes: number;
  schedule_snapshot: Record<string, unknown>;
};

export function resolveSalaryHourDivisor(employee: Pick<Employee, "salary_hour_divisor" | "monthly_hours" | "expected_daily_minutes">) {
  const explicit = Number(employee.salary_hour_divisor || employee.monthly_hours || 0);
  if (explicit > 0) return { divisor: explicit, source: employee.salary_hour_divisor ? "contract" : "monthly_hours" };
  const legacy = Math.max(1, Number(employee.expected_daily_minutes || 480) * 30 / 60);
  return { divisor: legacy, source: "legacy_daily_minutes" };
}

export function detectOvertimeCandidates(params: {
  employee: Employee;
  entries: TimeEntry[];
  schedules: WorkScheduleRule[];
  holidays: MinimalHoliday[];
  settings: SystemSettings;
  dailyRate?: number;
  ruleSet?: Partial<PayrollRuleSet> | null;
}) {
  const { employee, entries, schedules, holidays, settings, ruleSet } = params;
  const dates = [...new Set(entries.map((entry) => entry.entry_date))];
  const rows: OvertimeCandidate[] = [];
  const salaryHour = resolveSalaryHourDivisor(employee);

  for (const date of dates) {
    const dayEntries = entries.filter((entry) => entry.entry_date === date);
    const journey = resolveExpectedJourney({ employee, dateKey: date, schedules, holidays });
    const worked = calculateWorkedMinutes(dayEntries);
    const expected = journey.expected ? journey.expected_daily_minutes : 0;
    const extra = Math.max(0, worked - expected);
    if (!employee.allow_overtime || journey.overtime_allowed === false || extra <= 0) continue;
    const holiday = holidays.find((item) =>
      item.active &&
      item.type === "holiday" &&
      item.holiday_date === date &&
      (!item.branch_id || item.branch_id === employee.branch_id) &&
      item.operation_status !== "open"
    );
    const isSunday = weekdayFromDateKey(date) === 0;
    const nightWorkedMinutes = calculateNightWorkedMinutes(dayEntries);
    const category = holiday
      ? "holiday_overtime"
      : isSunday
        ? "sunday_overtime"
        : !journey.expected
          ? "day_off_overtime"
          : nightWorkedMinutes > 0
            ? "night_overtime"
            : "regular_overtime";
    const multiplier = Number(
      holiday || !journey.expected
        ? ruleSet?.holiday_overtime_multiplier ?? settings.holiday_overtime_multiplier ?? settings.overtime_multiplier ?? 1.5
        : isSunday
          ? ruleSet?.sunday_overtime_multiplier ?? settings.sunday_overtime_multiplier ?? settings.overtime_multiplier ?? 1.5
          : ruleSet?.regular_overtime_multiplier ?? settings.overtime_multiplier ?? 1.5
    );
    const hourlyValue = salaryHour.divisor > 0 ? Number(employee.monthly_salary || 0) / salaryHour.divisor : 0;
    rows.push({
      employee_id: employee.id,
      branch_id: employee.branch_id,
      entry_date: date,
      worked_minutes: worked,
      expected_minutes: expected,
      calculated_overtime_minutes: extra,
      approved_overtime_minutes: settings.auto_approve_overtime ? extra : 0,
      estimated_amount: moneyNumber(hourlyValue * (extra / 60) * multiplier),
      category,
      multiplier,
      salary_hour_divisor: salaryHour.divisor,
      night_worked_minutes: nightWorkedMinutes,
      schedule_snapshot: {
        schedule_id: journey.schedule_id || null,
        expected: journey.expected,
        expected_daily_minutes: expected,
        source: journey.source,
        overtime_allowed: journey.overtime_allowed,
        salary_hour_divisor: salaryHour.divisor,
        salary_hour_divisor_source: salaryHour.source,
        rule_set_id: ruleSet?.id || null,
        rule_version: ruleSet?.version || null
      }
    });
  }

  return rows;
}

export function approvedOvertimeForDate(reviews: any[], employeeId: string, date: string) {
  return approvedOvertimeFinancialForDate(reviews, employeeId, date).minutes;
}

export function approvedOvertimeFinancialForDate(reviews: any[], employeeId: string, date: string) {
  const valid = reviews.filter((item) =>
    item.employee_id === employeeId &&
    item.entry_date === date &&
    (item.status === "approved" || item.status === "adjusted")
  );
  const seen = new Set<string>();
  return valid.reduce((total, review) => {
    const sourceKey = String(review.idempotency_key || review.source_entry_id || review.time_entry_id || review.id || "");
    if (sourceKey && seen.has(sourceKey)) return total;
    if (sourceKey) seen.add(sourceKey);
    const approved = Math.max(0, Number(review.approved_overtime_minutes ?? review.overtime_minutes ?? 0));
    const approvedAmount = Math.max(0, Number(review.approved_amount ?? review.overtime_amount ?? review.calculated_amount ?? 0));
    if (review.destination === "bank") return total;
    if (review.destination === "split") {
      const payableMinutes = approved - Math.floor(approved / 2);
      return {
        minutes: total.minutes + payableMinutes,
        amount: moneyNumber(total.amount + approvedAmount / 2),
        reviews: [...total.reviews, review]
      };
    }
    return {
      minutes: total.minutes + approved,
      amount: moneyNumber(total.amount + approvedAmount),
      reviews: [...total.reviews, review]
    };
  }, { minutes: 0, amount: 0, reviews: [] as any[] });
}

export function calculateNightWorkedMinutes(entries: TimeEntry[]) {
  const usable = entries
    .filter((entry) => ["valid", "pending_review", "adjusted"].includes(entry.status))
    .sort((a, b) => new Date(a.entry_timestamp).getTime() - new Date(b.entry_timestamp).getTime());
  const start = usable.find((entry) => entry.action === "start_shift");
  const end = [...usable].reverse().find((entry) => entry.action === "end_shift");
  if (!start || !end) return 0;

  const excluded: Array<[number, number]> = [];
  let pauseStart: number | null = null;
  for (const entry of usable) {
    if (entry.action === "start_lunch" || entry.action === "start_break") {
      pauseStart = new Date(entry.entry_timestamp).getTime();
    }
    if ((entry.action === "end_lunch" || entry.action === "end_break") && pauseStart !== null) {
      excluded.push([pauseStart, new Date(entry.entry_timestamp).getTime()]);
      pauseStart = null;
    }
  }

  const startMs = new Date(start.entry_timestamp).getTime();
  const endMs = new Date(end.entry_timestamp).getTime();
  let minutes = 0;
  for (let cursor = startMs; cursor < endMs; cursor += 60_000) {
    if (excluded.some(([from, until]) => cursor >= from && cursor < until)) continue;
    const hour = Number(new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Fortaleza",
      hour: "2-digit",
      hour12: false
    }).format(new Date(cursor)));
    if (hour >= 22 || hour < 5 || hour === 24) minutes += 1;
  }
  return minutes;
}
