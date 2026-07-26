import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchOperationalHolidays, pendingHolidayDecisions } from "@/lib/services/holiday-operations";

type Check = {
  check_type: string;
  severity: "critical" | "warning" | "info";
  label: string;
  count: number;
  details?: any[];
};

function check(check_type: string, severity: Check["severity"], label: string, rows: any[]): Check {
  return { check_type, severity, label, count: rows.length, details: rows.slice(0, 25) };
}

export async function buildPayrollClosureChecklist(supabase: SupabaseClient, payrollPeriodId: string) {
  const { data: period, error: periodError } = await supabase.from("payroll_periods").select("*").eq("id", payrollPeriodId).maybeSingle();
  if (periodError) throw new Error(periodError.message);
  if (!period) throw new Error("Folha não encontrada.");

  const startDate = period.start_date;
  const endDate = period.end_date;
  const branchId = period.branch_id;

  let employeesQuery = supabase.from("employees").select("id, full_name, branch_id, role, monthly_salary, daily_rate, salary_hour_divisor, salary_day_divisor, payroll_rule_set_id, pix_key, bank_name, bank_account, payment_day, expected_start_time, expected_lunch_start_time, expected_lunch_end_time, expected_end_time, work_days, active").eq("active", true);
  if (branchId) employeesQuery = employeesQuery.eq("branch_id", branchId);

  const [employeesRes, justificationsRes, overtimeRes, entriesRes, itemsRes, branchesRes, legalTablesRes, ruleSetsRes, reconciliationsRes] = await Promise.all([
    employeesQuery,
    supabase.from("absence_justifications").select("id, employee_id, branch_id, absence_date, status").gte("absence_date", startDate).lte("absence_date", endDate),
    supabase.from("overtime_reviews").select("id, employee_id, branch_id, entry_date, status").gte("entry_date", startDate).lte("entry_date", endDate),
    supabase.from("time_entries").select("id, employee_id, branch_id, entry_date, action, status, occurrence_review_status, inside_allowed_radius, gps_accuracy_meters, validation_radius_meters").gte("entry_date", startDate).lte("entry_date", endDate),
    supabase.from("payroll_items").select("id, employee_id, employee_name, branch_id, final_amount, calculation_version, legal_tables_snapshot").eq("payroll_period_id", payrollPeriodId),
    supabase.from("branches").select("id,name,latitude,longitude,allowed_radius_meters,geofence_enabled,geolocation_status,gps_ready,active"),
    supabase.from("payroll_legal_tables").select("id,table_type,name,status,competence_start,competence_end").eq("status", "homologated").lte("competence_start", endDate).or(`competence_end.is.null,competence_end.gte.${startDate}`),
    supabase.from("payroll_rule_sets").select("id,name,branch_id,status,effective_from,effective_until").eq("status", "homologated").lte("effective_from", endDate).or(`effective_until.is.null,effective_until.gte.${startDate}`),
    supabase.from("payroll_reconciliations").select("id,status,difference,source_name,created_at").eq("payroll_period_id", payrollPeriodId).order("created_at", { ascending: false }).limit(1)
  ]);
  for (const response of [employeesRes, justificationsRes, overtimeRes, entriesRes, itemsRes, branchesRes, legalTablesRes, ruleSetsRes, reconciliationsRes]) {
    if (response.error) throw new Error(response.error.message);
  }

  const employees = employeesRes.data || [];
  const selectedEmployeeIds = new Set(employees.map((employee: any) => employee.id));
  const entries = (entriesRes.data || []).filter((row: any) => selectedEmployeeIds.has(row.employee_id) && (!branchId || row.branch_id === branchId));
  const justifications = (justificationsRes.data || []).filter((row: any) => selectedEmployeeIds.has(row.employee_id) && (!branchId || row.branch_id === branchId));
  const overtime = (overtimeRes.data || []).filter((row: any) => selectedEmployeeIds.has(row.employee_id) && (!branchId || row.branch_id === branchId));
  const items = (itemsRes.data || []).filter((row: any) => selectedEmployeeIds.has(row.employee_id) && (!branchId || row.branch_id === branchId));
  const branches = branchesRes.data || [];
  const employeeBranchIds = [...new Set(employees.map((employee: any) => employee.branch_id).filter(Boolean))] as string[];
  const operationalHolidays = await fetchOperationalHolidays({
    supabase,
    startDate,
    endDate,
    branchIds: branchId ? [branchId] : employeeBranchIds
  });
  const pendingHolidays = pendingHolidayDecisions(operationalHolidays);

  const byEmployeeDate = new Map<string, any[]>();
  entries.forEach((entry: any) => {
    const key = `${entry.employee_id}:${entry.entry_date}`;
    byEmployeeDate.set(key, [...(byEmployeeDate.get(key) || []), entry]);
  });

  const missingEnd = [...byEmployeeDate.values()].filter((rows) => rows.some((entry) => entry.action === "start_shift") && !rows.some((entry) => entry.action === "end_shift"));
  const missingLunchReturn = [...byEmployeeDate.values()].filter((rows) => rows.some((entry) => entry.action === "start_lunch") && !rows.some((entry) => entry.action === "end_lunch"));
  const outsideRadius = entries.filter((entry: any) => entry.status === "pending_review" && entry.inside_allowed_radius === false);
  const badGps = entries.filter((entry: any) => entry.status === "pending_review" && Number(entry.gps_accuracy_meters || 0) > 0);
  const pendingOccurrence = entries.filter((entry: any) => entry.occurrence_review_status === "pending_review");
  const pendingJustifications = justifications.filter((item: any) => item.status === "pending");
  const pendingOvertime = overtime.filter((item: any) => item.status === "pending");
  const employeesWithoutSalary = employees.filter((employee: any) => !Number(employee.monthly_salary || employee.daily_rate || 0));
  const employeesWithoutRole = employees.filter((employee: any) => !employee.role || String(employee.role).toLowerCase().includes("a definir"));
  const employeesWithoutSchedule = employees.filter((employee: any) => !employee.work_days?.length || !employee.expected_start_time || !employee.expected_end_time || employee.schedule_confirmed === false);
  const employeesWithoutLunchSchedule = employees.filter((employee: any) => !employee.expected_lunch_start_time || !employee.expected_lunch_end_time);
  const employeesWithoutPaymentDay = employees.filter((employee: any) => !employee.payment_day);
  const employeesWithoutHourDivisor = employees.filter((employee: any) => !Number(employee.salary_hour_divisor || 0));
  const effectiveRuleSets = ruleSetsRes.data || [];
  const employeesWithoutRuleSet = employees.filter((employee: any) =>
    !effectiveRuleSets.some((rule: any) => rule.id === employee.payroll_rule_set_id)
    && !effectiveRuleSets.some((rule: any) => rule.branch_id === employee.branch_id)
    && !effectiveRuleSets.some((rule: any) => !rule.branch_id)
  );
  const incompleteEmployees = employees.filter((employee: any) => !employee.branch_id || !Number(employee.monthly_salary || employee.daily_rate || 0) || !employee.work_days?.length || !employee.expected_start_time || !employee.expected_end_time);
  const missingPayment = employees.filter((employee: any) => !employee.pix_key && !employee.bank_account);
  const branchSet = new Set(employees.map((employee: any) => employee.branch_id).filter(Boolean));
  const branchesNotReady = branches.filter((branch: any) => branchSet.has(branch.id) && (!branch.active || branch.geofence_enabled === false || !branch.latitude || !branch.longitude || !Number(branch.allowed_radius_meters || 0) || !(branch.gps_ready || branch.geolocation_status === "confirmed")));
  const employeesWithoutPayroll = employees.filter((employee: any) => !items.some((item: any) => item.employee_id === employee.id));
  const employeesWithoutAnyPoint = employees.filter((employee: any) => !entries.some((entry: any) => entry.employee_id === employee.id));
  const legalTableTypes = new Set((legalTablesRes.data || []).map((table: any) => table.table_type));
  const missingLegalTables = ["inss_employee", "irrf_monthly", "fgts"]
    .filter((tableType) => !legalTableTypes.has(tableType))
    .map((tableType) => ({ table_type: tableType }));
  const legacyPayrollItems = items.filter((item: any) => item.calculation_version !== "v2.4.0");
  const missingOrPendingReconciliation = !(reconciliationsRes.data || []).length
    || !["matched", "explained"].includes((reconciliationsRes.data || [])[0]?.status)
    ? [{ status: (reconciliationsRes.data || [])[0]?.status || "missing" }]
    : [];

  const checks: Check[] = [
    check("pending_justifications", "critical", "Justificativas de falta pendentes", pendingJustifications),
    check("pending_overtime", "critical", "Horas extras pendentes de revisão", pendingOvertime),
    check("pending_holiday_decisions", "critical", "Feriados sem decisão de funcionamento", pendingHolidays),
    check("outside_radius_pending", "critical", "Pontos fora do raio pendentes", outsideRadius),
    check("pending_occurrences", "critical", "Ocorrências de ponto pendentes", pendingOccurrence),
    check("missing_end_shift", "critical", "Expedientes sem encerramento", missingEnd),
    check("missing_lunch_return", "warning", "Almoços sem retorno registrado", missingLunchReturn),
    check("poor_gps_accuracy", "warning", "Pontos com GPS impreciso", badGps),
    check("employees_without_salary", "critical", "Funcionários ativos sem salário/diária", employeesWithoutSalary),
    check("employees_without_hour_divisor", "critical", "Funcionários sem divisor salarial homologado", employeesWithoutHourDivisor),
    check("employees_without_payroll_rule_set", "critical", "Funcionários sem conjunto de regras homologado", employeesWithoutRuleSet),
    check("missing_legal_tables", "critical", "Tabelas legais da competência não homologadas", missingLegalTables),
    check("legacy_payroll_calculation", "critical", "Itens ainda calculados pelo motor legado", legacyPayrollItems),
    check("payroll_reconciliation", "warning", "Conciliação contábil ausente ou com diferença pendente", missingOrPendingReconciliation),
    check("employees_without_role", "critical", "Funcionários ativos sem cargo definido", employeesWithoutRole),
    check("employees_without_schedule", "critical", "Funcionários sem escala/horário confirmado", employeesWithoutSchedule),
    check("employees_without_lunch_schedule", "warning", "Funcionários sem horário de almoço", employeesWithoutLunchSchedule),
    check("employees_without_payment_day", "warning", "Funcionários sem dia de pagamento", employeesWithoutPaymentDay),
    check("employees_without_points", "critical", "Funcionários sem pontos no período", employeesWithoutAnyPoint),
    check("branches_gps_not_ready", "critical", "Filiais com GPS não confirmado", branchesNotReady),
    check("incomplete_employee_records", "warning", "Funcionários com cadastro incompleto", incompleteEmployees),
    check("missing_payment_data", "warning", "Funcionários sem Pix ou conta bancária", missingPayment),
    check("missing_payroll_items", "critical", "Funcionários ativos sem item na folha", employeesWithoutPayroll)
  ];

  return {
    period,
    checks,
    hasCritical: checks.some((item) => item.severity === "critical" && item.count > 0),
    summary: {
      employees: employees.length,
      items: items.length,
      totalAmount: items.reduce((sum: number, item: any) => sum + Number(item.final_amount || 0), 0),
      critical: checks.filter((item) => item.severity === "critical" && item.count > 0).length,
      warnings: checks.filter((item) => item.severity === "warning" && item.count > 0).length
    }
  };
}
