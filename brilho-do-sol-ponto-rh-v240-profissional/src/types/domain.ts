export type AdminRole =
  "master_admin" | "admin" | "admin_geral" | "gerente_filial" | "rh_financeiro";
export type BranchType = "matriz" | "filial";
export type EmploymentType = "mensalista" | "quinzenal" | "diarista";
export type DailyRateMode = "automatic" | "manual";
export type TimeAction =
  "start_shift" | "start_lunch" | "end_lunch" | "start_break" | "end_break" | "end_shift";
export type TimeEntryStatus =
  "valid" | "pending_review" | "adjusted" | "blocked" | "canceled";
export type JustificationStatus = "pending" | "approved" | "rejected";
export type PayrollStatus =
  | "draft"
  | "incomplete_preview"
  | "attendance_pending"
  | "calculated"
  | "checking"
  | "ready"
  | "hr_approved"
  | "financial_approved"
  | "reviewed"
  | "closed"
  | "closed_with_exceptions"
  | "paid"
  | "reopened";
export type PayrollPeriodType = "monthly" | "biweekly" | "daily" | "custom";
export type HolidayType = "holiday" | "day_off" | "no_work";
export type HolidayOperationStatus = "pending" | "open" | "closed";
export type ScheduleStatus = "draft" | "published" | "superseded" | "cancelled";
export type ScheduleType = "recurring" | "specific_date" | "temporary" | "day_off" | "holiday" | "coverage";

export type OccurrenceReviewStatus =
  "pending_review" | "approved" | "rejected" | "adjusted" | "cancelled";

export type MinimalHoliday = {
  id?: string;
  holiday_date: string;
  branch_id: string | null;
  type: HolidayType;
  active: boolean;
  operation_status?: HolidayOperationStatus;
  decision_id?: string | null;
};

export type Branch = {
  id: string;
  name: string;
  type: BranchType;
  address: string;
  latitude: number;
  longitude: number;
  allowed_radius_meters: number;
  google_maps_url?: string | null;
  map_place_id?: string | null;
  geofence_enabled?: boolean;
  geolocation_configured_at?: string | null;
  geolocation_confirmed_at?: string | null;
  geolocation_confirmed_by?: string | null;
  geolocation_status?: "pending" | "confirmed" | "needs_review";
  gps_ready?: boolean;
  last_gps_test_at?: string | null;
  last_inside_radius_test_at?: string | null;
  last_outside_radius_test_at?: string | null;
  employee_count?: number;
  active: boolean;
  created_at: string;
  updated_at: string;
};

export type Employee = {
  id: string;
  registration_code: string | null;
  full_name: string;
  document: string | null;
  phone: string | null;
  role: string;
  sector?: string | null;
  department_id?: string | null;
  branch_id: string;
  employment_type: EmploymentType;
  monthly_salary: number;
  daily_rate: number | null;
  daily_rate_mode: DailyRateMode;
  pix_key: string | null;
  bank_name: string | null;
  bank_agency: string | null;
  bank_account: string | null;
  bank_account_type: string | null;
  pin_hash: string;
  active: boolean;
  admission_date: string;
  termination_date?: string | null;
  expected_start_time: string;
  expected_end_time: string;
  expected_daily_minutes: number;
  expected_lunch_minutes: number;
  expected_lunch_start_time?: string | null;
  expected_lunch_end_time?: string | null;
  schedule_confirmed?: boolean;
  profile_notes?: string | null;
  work_days: number[];
  allow_overtime: boolean;
  overtime_destination?: "pay" | "bank" | "split" | "approval";
  salary_hour_divisor?: number | null;
  salary_day_divisor?: number | null;
  weekly_hours?: number | null;
  monthly_hours?: number | null;
  fgts_rate?: number | null;
  collective_agreement_id?: string | null;
  payroll_rule_set_id?: string | null;
  created_at: string;
  updated_at: string;
};

export type Department = {
  id: string;
  branch_id: string | null;
  name: string;
  code: string | null;
  active: boolean;
};

export type BranchOperatingHour = {
  id: string;
  branch_id: string;
  weekday: number;
  public_open_time: string | null;
  public_close_time: string | null;
  internal_open_time: string | null;
  internal_close_time: string | null;
  crosses_midnight: boolean;
  is_closed: boolean;
  effective_from: string;
  effective_until: string | null;
};

export type ShiftTemplate = {
  id: string;
  name: string;
  code: string;
  branch_id: string | null;
  department_id: string | null;
  start_time: string;
  end_time: string;
  ends_next_day: boolean;
  lunch_start_time: string | null;
  lunch_end_time: string | null;
  lunch_minutes: number;
  daily_minutes: number;
  entry_tolerance_minutes: number;
  exit_tolerance_minutes: number;
  overtime_allowed: boolean;
  effective_from: string;
  effective_until: string | null;
  active: boolean;
};

export type ScheduleBreak = {
  id: string;
  schedule_id: string;
  break_type: string;
  expected_start_time: string | null;
  expected_end_time: string | null;
  expected_minutes: number;
  flexible_start_from: string | null;
  flexible_start_until: string | null;
  mandatory: boolean;
  sequence: number;
};

export type PublicEmployee = Pick<Employee, "id" | "role" | "branch_id"> & {
  registration_code_masked?: string | null;
  display_name: string;
  full_name?: string;
  branch_name?: string;
};

export type TimeEntry = {
  id: string;
  employee_id: string;
  branch_id: string;
  action: TimeAction;
  entry_timestamp: string;
  entry_date: string;
  latitude: number | null;
  longitude: number | null;
  gps_accuracy_meters?: number | null;
  validation_branch_id?: string | null;
  validation_branch_latitude?: number | null;
  validation_branch_longitude?: number | null;
  validation_radius_meters?: number | null;
  distance_meters: number | null;
  inside_allowed_radius: boolean;
  late_minutes: number;
  early_leave_minutes: number;
  required_justification: boolean;
  justification_text: string | null;
  device_info: string | null;
  status: TimeEntryStatus;
  review_flags: string[];
  expected_start_time: string | null;
  expected_end_time: string | null;
  expected_daily_minutes: number | null;
  expected_lunch_minutes: number | null;
  expected_lunch_start_time?: string | null;
  expected_lunch_end_time?: string | null;
  idempotency_key?: string | null;
  applied_schedule_id?: string | null;
  schedule_snapshot?: Record<string, unknown>;
  gps_diagnostic_snapshot?: Record<string, unknown>;
  lunch_variation_minutes?: number;
  schedule_compliance_status?: string;
  occurrence_review_status: OccurrenceReviewStatus;
  occurrence_review_observation: string | null;
  occurrence_reviewed_by: string | null;
  occurrence_reviewed_at: string | null;
  original_entry_id: string | null;
  adjusted_by: string | null;
  adjusted_at: string | null;
  adjustment_reason: string | null;
  created_at: string;
};

export type SystemSettings = {
  late_tolerance_minutes: number;
  early_leave_tolerance_minutes: number;
  default_radius_meters: number;
  overtime_multiplier: number;
  daily_rate_calculation: "expected_work_days" | "business_days" | "fixed_30";
  company_name: string;
  company_document: string;
  company_address: string;
  report_footer: string;
  allow_outside_radius_review?: boolean;
  auto_approve_overtime?: boolean;
  primary_color?: string;
  secondary_color?: string;
  max_gps_accuracy_meters?: number;
  require_review_on_poor_gps_accuracy?: boolean;
  allow_different_branch_with_authorization?: boolean;
  google_maps_enabled?: boolean;
  block_clock_without_confirmed_branch_gps?: boolean;
  block_poor_gps_accuracy?: boolean;
  lunch_tolerance_minutes?: number;
  payroll_block_critical_pending?: boolean;
  payroll_pdf_max_detailed_rows?: number;
  payroll_pdf_block_rows?: number;
  holiday_decision_notification_days?: number;
  default_overtime_destination?: "pay" | "bank" | "split" | "approval";
  hour_bank_expiration_months?: number;
  minimum_rest_minutes?: number;
  max_daily_minutes?: number;
  clock_before_shift_minutes?: number;
  clock_after_shift_minutes?: number;
  clock_outside_window_policy?: "allow" | "review" | "block";
  holiday_overtime_multiplier?: number;
  sunday_overtime_multiplier?: number;
  night_additional_rate?: number;
};

export type PayrollRuleSet = {
  id: string;
  name: string;
  branch_id: string | null;
  collective_agreement_id: string | null;
  effective_from: string;
  effective_until: string | null;
  regular_overtime_multiplier: number;
  holiday_overtime_multiplier: number;
  sunday_overtime_multiplier: number;
  night_additional_rate: number;
  night_start_time: string;
  night_end_time: string;
  night_hour_minutes: number;
  salary_proration_method: "fixed_30" | "calendar_period" | "eligible_days";
  absence_day_divisor: number | null;
  fgts_rate: number;
  status: "draft" | "homologated" | "inactive";
  version: number;
};

export type PayrollLegalBracket = {
  minimum_value: number;
  maximum_value: number | null;
  rate: number;
  deduction: number;
  sequence: number;
};

export type PayrollRubricLine = {
  code: string;
  name: string;
  nature: "earning" | "discount" | "informational";
  quantity: number;
  reference_value: number;
  percentage: number | null;
  calculation_base: number;
  amount: number;
  source_type: string;
  source_id?: string | null;
  rule_version?: string | null;
  incidence_inss?: boolean;
  incidence_irrf?: boolean;
  incidence_fgts?: boolean;
  esocial_nature_code?: string | null;
  calculation_details?: Record<string, unknown>;
};
