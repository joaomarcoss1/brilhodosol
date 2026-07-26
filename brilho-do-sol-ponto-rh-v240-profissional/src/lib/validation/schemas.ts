import { z } from "zod";

const optionalUuid = z.preprocess(
  (value) => value === "" || value === undefined ? null : value,
  z.string().uuid().nullable()
);

const branchIds = z.preprocess((value) => {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return value.split(",").map((item) => item.trim()).filter(Boolean);
  return [];
}, z.array(z.string().uuid()).default([]));

export const adminPayloadSchema = z.object({
  id: z.string().uuid().optional(),
  full_name: z.string().trim().min(2, "Informe o nome completo.").max(160),
  email: z.string().trim().toLowerCase().email("Informe um e-mail válido."),
  password: z.string().trim().optional().default(""),
  role: z.enum(["master_admin", "admin", "admin_geral", "gerente_filial", "rh_financeiro"]),
  branch_id: optionalUuid.optional().default(null),
  allowed_branch_ids: branchIds,
  can_view_financial_data: z.coerce.boolean().default(false),
  active: z.coerce.boolean().default(true)
});

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.");
const optionalDateKey = z.preprocess(
  (value) => value === "" || value === null || value === undefined ? null : value,
  dateKey.nullable()
);
const optionalMoney = z.preprocess(
  (value) => value === "" || value === null || value === undefined ? null : Number(value),
  z.number().min(0).max(999999999).nullable()
);
const optionalCoordinate = (minimum: number, maximum: number, label: string) => z.preprocess(
  (value) => value === "" || value === null || value === undefined ? null : Number(value),
  z.number().finite(`${label} inválida.`).min(minimum, `${label} fora do intervalo permitido.`).max(maximum, `${label} fora do intervalo permitido.`).nullable()
);
const workDays = z.preprocess((value) => {
  if (Array.isArray(value)) return value.map(Number);
  if (typeof value === "string") return value.split(",").map((item) => Number(item.trim())).filter(Number.isFinite);
  return value;
}, z.array(z.number().int().min(0).max(6)).min(1).max(7));

export const payrollCreateSchema = z.object({
  title: z.string().trim().min(3, "Informe o título da folha.").max(180),
  period_type: z.enum(["monthly", "biweekly", "daily", "custom"]).default("monthly"),
  start_date: dateKey,
  end_date: dateKey,
  branch_id: optionalUuid.optional().default(null),
  payment_day: z.preprocess((value) => value === "" || value === null || value === undefined ? null : Number(value), z.number().int().min(1).max(31).nullable()),
  employment_type: z.enum(["mensalista", "quinzenal", "diarista"]).optional().or(z.literal("")),
  employee_id: optionalUuid.optional().default(null),
  role: z.string().trim().max(120).optional().default(""),
  notes: z.string().trim().max(2000).optional().default(""),
  request_id: z.string().trim().min(8).max(160).optional()
}).superRefine((value, context) => {
  if (value.end_date < value.start_date) context.addIssue({ code: z.ZodIssueCode.custom, path: ["end_date"], message: "A data final deve ser igual ou posterior à data inicial." });
  if (value.period_type === "biweekly") {
    const startMonth = value.start_date.slice(0, 7);
    const endMonth = value.end_date.slice(0, 7);
    const startDay = Number(value.start_date.slice(-2));
    const endDay = Number(value.end_date.slice(-2));
    const [year, month] = startMonth.split("-").map(Number);
    const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const validFirst = startMonth === endMonth && startDay === 1 && endDay === 15;
    const validSecond = startMonth === endMonth && startDay === 16 && endDay === lastDayOfMonth;
    if (!validFirst && !validSecond) context.addIssue({ code: z.ZodIssueCode.custom, path: ["period_type"], message: "Folha quinzenal deve abranger os dias 1–15 ou 16–fim do mês." });
  }
});

export const payrollStatusSchema = z.object({
  id: z.string().uuid(),
  status: z.enum([
    "draft", "incomplete_preview", "attendance_pending", "calculated",
    "checking", "ready", "hr_approved", "financial_approved",
    "reviewed", "closed", "closed_with_exceptions", "paid", "reopened"
  ]),
  notes: z.string().max(2000).optional(),
  reason: z.string().max(2000).optional(),
  overrideReason: z.string().max(2000).optional()
});

export const holidayDecisionSchema = z.object({
  holiday_id: z.string().uuid(),
  branch_id: optionalUuid.optional().default(null),
  branch_ids: z.array(z.string().uuid()).optional(),
  operation_status: z.enum(["pending", "open", "closed"]),
  notes: z.string().trim().max(1000).optional().default("")
});

export const holidaySchema = z.object({
  id: z.string().uuid().optional(),
  branch_id: optionalUuid.optional().default(null),
  holiday_date: dateKey,
  title: z.string().trim().min(2).max(180),
  type: z.enum(["holiday", "day_off", "no_work"]).default("holiday"),
  active: z.coerce.boolean().default(true)
});

export const employeeMutationSchema = z.object({
  id: z.string().uuid().optional(),
  registration_code: z.string().trim().max(80).nullable().optional(),
  full_name: z.string().trim().min(2, "Informe o nome completo.").max(180),
  document: z.string().trim().max(40).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  role: z.string().trim().min(2, "Informe o cargo.").max(120),
  sector: z.string().trim().max(120).nullable().optional(),
  department_id: optionalUuid.optional().default(null),
  branch_id: z.string().uuid("Selecione uma filial válida."),
  employment_type: z.enum(["mensalista", "quinzenal", "diarista"]).default("mensalista"),
  monthly_salary: z.coerce.number().min(0).max(999999999).default(0),
  daily_rate: optionalMoney.optional().default(null),
  daily_rate_mode: z.enum(["automatic", "manual"]).default("automatic"),
  pix_key: z.string().trim().max(200).nullable().optional(),
  bank_name: z.string().trim().max(120).nullable().optional(),
  bank_agency: z.string().trim().max(40).nullable().optional(),
  bank_account: z.string().trim().max(80).nullable().optional(),
  bank_account_type: z.string().trim().max(40).nullable().optional(),
  payment_day: z.preprocess(
    (value) => value === "" || value === null || value === undefined ? null : Number(value),
    z.number().int().min(1).max(31).nullable()
  ).optional().default(null),
  pin: z.preprocess(
    (value) => value === "" || value === null ? undefined : value,
    z.string().regex(/^\d{4}$/, "PIN deve conter exatamente 4 dígitos.").optional()
  ),
  active: z.coerce.boolean().default(true),
  admission_date: dateKey,
  termination_date: optionalDateKey.optional().default(null),
  expected_start_time: z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/, "Horário de entrada inválido."),
  expected_end_time: z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/, "Horário de saída inválido."),
  expected_daily_minutes: z.coerce.number().int().min(1).max(960).default(480),
  expected_lunch_minutes: z.coerce.number().int().min(0).max(360).default(60),
  expected_lunch_start_time: z.string().nullable().optional(),
  expected_lunch_end_time: z.string().nullable().optional(),
  work_days: workDays,
  allow_overtime: z.coerce.boolean().default(true),
  overtime_destination: z.enum(["pay", "bank", "split", "approval"]).default("pay"),
  salary_valid_from: optionalDateKey.optional().default(null),
  salary_change_reason: z.string().trim().max(500).nullable().optional()
}).strict();

export const branchMutationSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, "Informe o nome da unidade.").max(180),
  type: z.enum(["matriz", "filial"]).default("filial"),
  address: z.string().trim().min(5, "Informe o endereço da unidade.").max(500),
  latitude: optionalCoordinate(-90, 90, "Latitude"),
  longitude: optionalCoordinate(-180, 180, "Longitude"),
  allowed_radius_meters: z.coerce.number().int().min(10, "O raio mínimo é 10 metros.").max(10000, "O raio máximo é 10.000 metros.").default(900),
  google_maps_url: z.preprocess(
    (value) => value === "" || value === null || value === undefined ? null : value,
    z.string().trim().url("Informe um link válido do Google Maps.").max(1000).nullable()
  ).optional().default(null),
  map_place_id: z.preprocess(
    (value) => value === "" || value === null || value === undefined ? null : value,
    z.string().trim().max(500).nullable()
  ).optional().default(null),
  geofence_enabled: z.coerce.boolean().default(true),
  confirm_geolocation: z.coerce.boolean().default(false),
  active: z.coerce.boolean().default(true)
}).strict().superRefine((value, context) => {
  if (value.geofence_enabled && (value.latitude === null || value.longitude === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["latitude"], message: "Latitude e longitude são obrigatórias quando a geofence está ativa." });
  }
});

export const timeEntryActionSchema = z.enum([
  "start_shift",
  "start_lunch",
  "end_lunch",
  "start_break",
  "end_break",
  "end_shift"
]);

export const manualTimeEntryCreateSchema = z.object({
  employee_id: z.string().uuid(),
  branch_id: z.string().uuid(),
  action: timeEntryActionSchema,
  entry_timestamp: z.string().datetime({ offset: true }),
  adjustment_reason: z.string().trim().min(5, "Informe um motivo com pelo menos 5 caracteres.").max(1000),
  justification_text: z.string().trim().max(2000).nullable().optional()
}).strict();

export const timeEntryAdjustmentSchema = z.object({
  id: z.string().uuid(),
  action: timeEntryActionSchema.optional(),
  entry_timestamp: z.string().datetime({ offset: true }).optional(),
  adjustment_reason: z.string().trim().min(5, "Informe um motivo com pelo menos 5 caracteres.").max(1000),
  justification_text: z.string().trim().max(2000).nullable().optional(),
  review_flags: z.array(z.string().trim().min(1).max(120)).max(30).optional()
}).strict();

export const bulkEmployeeMutationSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
  patch: z.object({
    role: z.string().trim().min(2).max(120).optional(),
    sector: z.string().trim().max(120).nullable().optional(),
    department_id: optionalUuid.optional(),
    branch_id: z.string().uuid().optional(),
    employment_type: z.enum(["mensalista", "quinzenal", "diarista"]).optional(),
    monthly_salary: z.coerce.number().min(0).max(999999999).optional(),
    daily_rate: optionalMoney.optional(),
    daily_rate_mode: z.enum(["automatic", "manual"]).optional(),
    pix_key: z.string().trim().max(200).nullable().optional(),
    bank_name: z.string().trim().max(120).nullable().optional(),
    bank_agency: z.string().trim().max(40).nullable().optional(),
    bank_account: z.string().trim().max(80).nullable().optional(),
    bank_account_type: z.string().trim().max(40).nullable().optional(),
    payment_day: z.preprocess(
      (value) => value === "" || value === null || value === undefined ? null : Number(value),
      z.number().int().min(1).max(31).nullable()
    ).optional(),
    active: z.coerce.boolean().optional(),
    expected_start_time: z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/).optional(),
    expected_end_time: z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/).optional(),
    expected_daily_minutes: z.coerce.number().int().min(1).max(960).optional(),
    expected_lunch_minutes: z.coerce.number().int().min(0).max(360).optional(),
    expected_lunch_start_time: z.string().nullable().optional(),
    expected_lunch_end_time: z.string().nullable().optional(),
    work_days: workDays.optional(),
    allow_overtime: z.coerce.boolean().optional(),
    overtime_destination: z.enum(["pay", "bank", "split", "approval"]).optional()
  }).strict(),
  salary_valid_from: optionalDateKey.optional().default(null),
  salary_change_reason: z.string().trim().max(500).nullable().optional(),
  generatePins: z.boolean().optional().default(false),
  format: z.enum(["json", "pdf", "xlsx"]).optional().default("json")
}).strict();

export const settingsPayloadSchema = z.object({
  late_tolerance_minutes: z.coerce.number().int().min(0).max(240).optional(),
  early_leave_tolerance_minutes: z.coerce.number().int().min(0).max(240).optional(),
  default_radius_meters: z.coerce.number().int().min(10).max(10000).optional(),
  max_gps_accuracy_meters: z.coerce.number().int().min(5).max(5000).optional(),
  overtime_multiplier: z.coerce.number().min(0).max(10).optional(),
  holiday_decision_notification_days: z.coerce.number().int().min(1).max(60).optional(),
  daily_rate_calculation: z.enum(["expected_work_days", "business_days", "fixed_30"]).optional(),
  company_name: z.string().trim().max(200).optional(),
  company_document: z.string().trim().max(100).optional(),
  company_address: z.string().trim().max(500).optional(),
  report_footer: z.string().trim().max(1000).optional(),
  primary_color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  secondary_color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  require_review_on_poor_gps_accuracy: z.boolean().optional(),
  allow_different_branch_with_authorization: z.boolean().optional(),
  allow_outside_radius_review: z.boolean().optional(),
  auto_approve_overtime: z.boolean().optional(),
  google_maps_enabled: z.boolean().optional(),
  block_clock_without_confirmed_branch_gps: z.boolean().optional(),
  block_poor_gps_accuracy: z.boolean().optional(),
  payroll_block_critical_pending: z.boolean().optional(),
  lunch_tolerance_minutes: z.coerce.number().int().min(0).max(240).optional(),
  payroll_pdf_max_detailed_rows: z.coerce.number().int().min(1).max(10000).optional(),
  payroll_pdf_block_rows: z.coerce.number().int().min(1).max(50000).optional()
}).strict();

export function zodErrorMessage(error: z.ZodError) {
  return error.issues.map((issue) => issue.message).join(" ");
}
