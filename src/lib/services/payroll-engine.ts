import {
  calculateWorkedMinutes,
  eachDateInclusive,
  normalizeMoney,
  resolveDailyRate,
  weekdayFromDateKey
} from "@/lib/calculations";
import { buildLegalDeductions, type LegalTable } from "@/lib/services/payroll-legal-engine";
import { clampMoney, decimal, moneyNumber } from "@/lib/services/money";
import {
  approvedOvertimeFinancialForDate,
  resolveSalaryHourDivisor
} from "@/lib/services/overtime-engine";
import {
  eventEntryToRubricLine,
  sumRubrics
} from "@/lib/services/payroll-rubrics";
import { resolveExpectedJourney, type WorkScheduleRule } from "@/lib/services/schedule-engine";
import type {
  Employee,
  MinimalHoliday,
  PayrollPeriodType,
  PayrollRuleSet,
  PayrollRubricLine,
  SystemSettings,
  TimeEntry
} from "@/types/domain";

export function calculatePayrollItemWithEngines(params: {
  employee: Employee;
  entries: TimeEntry[];
  justifications: any[];
  holidays: MinimalHoliday[];
  schedules: WorkScheduleRule[];
  overtimeReviews: any[];
  payrollEventEntries?: any[];
  legalTables?: LegalTable[];
  dependentCount?: number;
  settings: SystemSettings;
  startDate: string;
  endDate: string;
  periodType: PayrollPeriodType;
  payrollRuleSet?: Partial<PayrollRuleSet> | null;
}) {
  const {
    employee,
    entries,
    justifications,
    holidays,
    schedules,
    overtimeReviews,
    payrollEventEntries = [],
    legalTables = [],
    dependentCount = 0,
    settings,
    startDate,
    endDate,
    periodType,
    payrollRuleSet = null
  } = params;
  const periodDates = eachDateInclusive(startDate, endDate);
  const dates = periodDates.filter((date) =>
    (!employee.admission_date || date >= employee.admission_date) &&
    (!employee.termination_date || date <= employee.termination_date)
  );
  const expectedDays = dates.filter((date) =>
    resolveExpectedJourney({ employee, dateKey: date, schedules, holidays }).expected
  ).length;
  const expectedDaysInFullPeriod = periodDates.filter((date) =>
    resolveExpectedJourney({ employee, dateKey: date, schedules, holidays }).expected
  ).length;
  const prorationMethod = payrollRuleSet?.salary_proration_method || "calendar_period";
  const eligibilityRatio = Math.min(1, Math.max(0,
    prorationMethod === "fixed_30"
      ? dates.length / 30
      : prorationMethod === "eligible_days"
        ? expectedDays / Math.max(1, expectedDaysInFullPeriod)
        : periodDates.length ? dates.length / periodDates.length : 0
  ));
  const paidHolidayDays = dates.filter((date) => {
    if (!employee.work_days.includes(weekdayFromDateKey(date))) return false;
    return holidays.some((holiday) =>
      holiday.active &&
      holiday.type === "holiday" &&
      holiday.holiday_date === date &&
      (!holiday.branch_id || holiday.branch_id === employee.branch_id) &&
      holiday.operation_status !== "open"
    );
  }).length;
  const businessDays = dates.filter((date) => {
    const weekday = weekdayFromDateKey(date);
    return weekday !== 0 && weekday !== 6;
  }).length;

  const isSalaried = employee.employment_type === "mensalista" || employee.employment_type === "quinzenal";
  const dailyRate = isSalaried
    ? employee.daily_rate_mode === "manual" && employee.daily_rate
      ? normalizeMoney(employee.daily_rate)
      : normalizeMoney(Number(employee.monthly_salary || 0) / Number(employee.salary_day_divisor || payrollRuleSet?.absence_day_divisor || 30))
    : resolveDailyRate(employee, Math.max(1, expectedDays + paidHolidayDays), settings.daily_rate_calculation);
  const dailyRateBaseDays = isSalaried
    ? Number(employee.salary_day_divisor || payrollRuleSet?.absence_day_divisor || 30)
    : Math.max(1, expectedDays + paidHolidayDays);

  let workedDays = 0;
  let approvedAbsences = 0;
  let pendingAbsences = 0;
  let rejectedAbsences = 0;
  let discountedAbsences = 0;
  let identifiedAbsences = 0;
  let extraDays = 0;
  let lateMinutes = 0;
  let earlyLeaveMinutes = 0;
  let calculatedOvertimeMinutes = 0;
  let approvedOvertimeMinutes = 0;
  let approvedOvertimeAmount = decimal(0);
  const overtimeSources: any[] = [];

  for (const date of dates) {
    const journey = resolveExpectedJourney({ employee, dateKey: date, schedules, holidays });
    const dayEntries = entries.filter((entry) => entry.entry_date === date);
    const hasStart = dayEntries.some((entry) =>
      entry.action === "start_shift" &&
      ["valid", "pending_review", "adjusted"].includes(entry.status)
    );

    lateMinutes += dayEntries
      .filter((entry) => entry.occurrence_review_status !== "approved")
      .reduce((sum, entry) => sum + Number(entry.late_minutes || 0), 0);
    earlyLeaveMinutes += dayEntries
      .filter((entry) => entry.occurrence_review_status !== "approved")
      .reduce((sum, entry) => sum + Number(entry.early_leave_minutes || 0), 0);

    if (hasStart) {
      workedDays += journey.expected ? 1 : 0;
      extraDays += journey.expected ? 0 : 1;
      const workedMinutes = calculateWorkedMinutes(dayEntries);
      calculatedOvertimeMinutes += Math.max(
        0,
        workedMinutes - (journey.expected ? journey.expected_daily_minutes : 0)
      );
      const approved = approvedOvertimeFinancialForDate(overtimeReviews, employee.id, date);
      approvedOvertimeMinutes += approved.minutes;
      approvedOvertimeAmount = approvedOvertimeAmount.plus(approved.amount);
      overtimeSources.push(...approved.reviews);
      continue;
    }

    if (!journey.expected) continue;
    identifiedAbsences += 1;
    const justification = justifications.find((item) =>
      item.employee_id === employee.id &&
      item.absence_date === date
    );
    if (justification?.status === "approved") {
      approvedAbsences += 1;
    } else if (justification?.status === "pending") {
      pendingAbsences += 1;
      // Pendência aparece na conferência, mas não vira desconto definitivo.
    } else {
      if (justification?.status === "rejected") rejectedAbsences += 1;
      discountedAbsences += 1;
    }
  }

  let baseSalary = 0;
  let baseRule = "daily_worked";
  if (employee.employment_type === "diarista") {
    baseSalary = normalizeMoney(dailyRate * (workedDays + paidHolidayDays));
    baseRule = "diarista_worked_plus_paid_holidays";
  } else if (periodType === "monthly") {
    baseSalary = normalizeMoney(Number(employee.monthly_salary || 0) * eligibilityRatio);
    baseRule = eligibilityRatio < 1
      ? "monthly_prorated_employment_period"
      : "monthly_100_percent";
  } else if (periodType === "biweekly") {
    baseSalary = normalizeMoney(Number(employee.monthly_salary || 0) * 0.5 * eligibilityRatio);
    baseRule = eligibilityRatio < 1
      ? "biweekly_50_percent_prorated"
      : "biweekly_50_percent";
  } else {
    baseSalary = normalizeMoney(dailyRate * expectedDays);
    baseRule = "custom_expected_days";
  }

  const salaryHour = resolveSalaryHourDivisor(employee);
  const absenceDiscount = employee.employment_type === "diarista"
    ? 0
    : normalizeMoney(discountedAbsences * dailyRate);
  const fallbackOvertimeAmount = salaryHour.divisor > 0
    ? moneyNumber(
        decimal(employee.monthly_salary || 0)
          .div(salaryHour.divisor)
          .mul(decimal(approvedOvertimeMinutes).div(60))
          .mul(settings.overtime_multiplier || 1.5)
      )
    : 0;
  const overtimeAmount = approvedOvertimeAmount.gt(0)
    ? moneyNumber(approvedOvertimeAmount)
    : fallbackOvertimeAmount;
  // Mensalistas já recebem o descanso no salário-base; trabalho em dia de
  // folga entra exclusivamente pela hora extra aprovada, evitando bis in idem.
  // Para diaristas, a diária adicional remunera o dia efetivamente convocado.
  const extraDayAmount = employee.employment_type === "diarista"
    ? normalizeMoney(extraDays * dailyRate)
    : 0;

  const rubricLines: PayrollRubricLine[] = [{
    code: employee.employment_type === "diarista" ? "DIARIAS" : "SALARIO_BASE",
    name: employee.employment_type === "diarista" ? "Diárias trabalhadas" : "Salário-base",
    nature: "earning",
    quantity: employee.employment_type === "diarista" ? workedDays + paidHolidayDays : 1,
    reference_value: employee.employment_type === "diarista" ? dailyRate : baseSalary,
    percentage: null,
    calculation_base: baseSalary,
    amount: baseSalary,
    source_type: "payroll_engine",
    rule_version: "v2.4.0",
    incidence_inss: true,
    incidence_irrf: true,
    incidence_fgts: true,
    esocial_nature_code: "1000",
    calculation_details: {
      base_rule: baseRule,
      proration_method: prorationMethod,
      eligibility_ratio: eligibilityRatio,
      payroll_rule_set_id: payrollRuleSet?.id || null,
      payroll_rule_set_version: payrollRuleSet?.version || null,
      salary_history_applied: true
    }
  }];

  if (absenceDiscount > 0) {
    rubricLines.push({
      code: "FALTAS",
      name: "Faltas não justificadas",
      nature: "discount",
      quantity: discountedAbsences,
      reference_value: dailyRate,
      percentage: null,
      calculation_base: dailyRate,
      amount: absenceDiscount,
      source_type: "attendance",
      rule_version: "v2.4.0",
      incidence_inss: false,
      incidence_irrf: false,
      incidence_fgts: false,
      calculation_details: { pending_absences_not_discounted: pendingAbsences }
    });
  }
  if (overtimeAmount > 0) {
    rubricLines.push({
      code: "HORAS_EXTRAS",
      name: "Horas extras aprovadas",
      nature: "earning",
      quantity: approvedOvertimeMinutes,
      reference_value: moneyNumber(decimal(employee.monthly_salary || 0).div(salaryHour.divisor || 1)),
      percentage: null,
      calculation_base: Number(employee.monthly_salary || 0),
      amount: overtimeAmount,
      source_type: "overtime_review",
      rule_version: "v2.4.0",
      incidence_inss: true,
      incidence_irrf: true,
      incidence_fgts: true,
      calculation_details: {
        minutes: approvedOvertimeMinutes,
        salary_hour_divisor: salaryHour.divisor,
        salary_hour_divisor_source: salaryHour.source,
        approved_sources: overtimeSources.map((review) => ({
          id: review.id,
          category: review.category,
          multiplier: review.multiplier,
          approved_amount: review.approved_amount ?? review.overtime_amount
        }))
      }
    });
  }
  if (extraDayAmount > 0) {
    rubricLines.push({
      code: "DIAS_ADICIONAIS",
      name: "Dias adicionais aprovados",
      nature: "earning",
      quantity: extraDays,
      reference_value: dailyRate,
      percentage: null,
      calculation_base: dailyRate,
      amount: extraDayAmount,
      source_type: "attendance",
      rule_version: "v2.4.0",
      incidence_inss: true,
      incidence_irrf: true,
      incidence_fgts: true,
      calculation_details: {}
    });
  }

  const eventLines = payrollEventEntries
    .filter((entry) => entry.employee_id === employee.id && entry.status !== "rejected")
    .map(eventEntryToRubricLine);
  rubricLines.push(...eventLines);

  const earningLines = rubricLines.filter((line) => line.nature === "earning");
  const legal = buildLegalDeductions({
    earningLines,
    tables: legalTables,
    dependentCount,
    fgtsRateOverride: employee.fgts_rate ?? payrollRuleSet?.fgts_rate ?? null
  });
  rubricLines.push(...legal.lines);

  const totals = sumRubrics(rubricLines);
  const finalAmount = moneyNumber(clampMoney(totals.net));
  const eventEarningsAmount = moneyNumber(eventLines
    .filter((line) => line.nature === "earning")
    .reduce((total, line) => total.plus(line.amount), decimal(0)));
  const eventDiscountsAmount = moneyNumber(eventLines
    .filter((line) => line.nature === "discount")
    .reduce((total, line) => total.plus(line.amount), decimal(0)));

  return {
    base_salary: baseSalary,
    base_calculation_rule: baseRule,
    daily_rate: dailyRate,
    daily_rate_base_days: dailyRateBaseDays,
    salary_hour_divisor: salaryHour.divisor,
    salary_hour_divisor_source: salaryHour.source,
    payroll_rule_set_id: payrollRuleSet?.id || null,
    payroll_rule_set_version: payrollRuleSet?.version || null,
    payroll_rule_set_source: payrollRuleSet?.id ? "homologated" : "fallback_settings",
    business_days: businessDays,
    eligible_calendar_days: dates.length,
    period_calendar_days: periodDates.length,
    eligibility_ratio: eligibilityRatio,
    expected_work_days: expectedDays,
    paid_holiday_days: paidHolidayDays,
    worked_days: workedDays,
    approved_absences: approvedAbsences,
    pending_absences: pendingAbsences,
    rejected_absences: rejectedAbsences,
    discounted_absences: discountedAbsences,
    identified_absences: identifiedAbsences,
    total_late_minutes: lateMinutes,
    total_early_leave_minutes: earlyLeaveMinutes,
    calculated_overtime_minutes: calculatedOvertimeMinutes,
    overtime_minutes: approvedOvertimeMinutes,
    approved_overtime_minutes: approvedOvertimeMinutes,
    extra_days: extraDays,
    absence_discount_amount: absenceDiscount,
    overtime_amount: overtimeAmount,
    extra_day_amount: extraDayAmount,
    event_earnings_amount: eventEarningsAmount,
    event_discounts_amount: eventDiscountsAmount,
    gross_earnings: totals.earnings,
    total_discounts: totals.discounts,
    inss_base: legal.inssBase,
    inss_amount: legal.inssAmount,
    irrf_base: legal.irrfBase,
    irrf_amount: legal.irrfAmount,
    fgts_base: legal.fgtsBase,
    fgts_amount: legal.fgtsAmount,
    employer_cost: moneyNumber(decimal(totals.earnings).plus(legal.fgtsAmount)),
    legal_tables_snapshot: legal.tablesSnapshot,
    missing_legal_tables: legal.missingTables,
    calculation_version: "v2.4.0",
    rubric_lines: rubricLines,
    final_amount: finalAmount
  };
}
