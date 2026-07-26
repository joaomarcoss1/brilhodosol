import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { normalizeMoney } from "@/lib/calculations";
import { writeAuditLog } from "@/lib/server/audit";
import { canAccessBranch, scopeByBranch, canViewFinancialData, maskSensitiveEmployeeFields, financialFieldsInPayload } from "@/lib/server/branch-permissions";
import { fail, ok, readJson } from "@/lib/server/http";
import { hashPin } from "@/lib/server/pin";
import { requirePermission } from "@/lib/server/permissions";
import { employeeMutationSchema, zodErrorMessage } from "@/lib/validation/schemas";


function publicEmployee(employee: any) {
  if (!employee) return null;
  const { pin_hash: _pinHash, ...safe } = employee;
  return { ...safe, has_pin: Boolean(employee.pin_hash) };
}

function parseWorkDays(value: unknown) {
  if (Array.isArray(value)) return value.map(Number);
  if (typeof value === "string") return value.split(",").map((item) => Number(item.trim())).filter((item) => Number.isFinite(item));
  return [1, 2, 3, 4, 5, 6];
}

function employeePayload(body: any, includeFinancial = true) {
  const payload: Record<string, unknown> = {
    registration_code: body.registration_code ? String(body.registration_code).trim() : null,
    full_name: String(body.full_name || "").trim(),
    document: body.document ? String(body.document).trim() : null,
    phone: body.phone ? String(body.phone).trim() : null,
    role: String(body.role || "").trim(),
    sector: body.sector ? String(body.sector).trim() : null,
    department_id: body.department_id || null,
    branch_id: body.branch_id,
    employment_type: body.employment_type || "mensalista",
    active: body.active ?? true,
    admission_date: body.admission_date,
    termination_date: body.termination_date || null,
    expected_start_time: body.expected_start_time || "08:00",
    expected_end_time: body.expected_end_time || "17:00",
    expected_daily_minutes: Number(body.expected_daily_minutes || 480),
    expected_lunch_minutes: Number(body.expected_lunch_minutes || 60),
    expected_lunch_start_time: body.expected_lunch_start_time || null,
    expected_lunch_end_time: body.expected_lunch_end_time || null,
    work_days: parseWorkDays(body.work_days),
    allow_overtime: body.allow_overtime ?? true,
    overtime_destination: body.overtime_destination || "pay"
  };
  if (includeFinancial) {
    payload.monthly_salary = normalizeMoney(body.monthly_salary);
    payload.daily_rate = body.daily_rate === "" || body.daily_rate === null || body.daily_rate === undefined ? null : normalizeMoney(body.daily_rate);
    payload.daily_rate_mode = body.daily_rate_mode || "automatic";
    payload.pix_key = body.pix_key ? String(body.pix_key).trim() : null;
    payload.bank_name = body.bank_name ? String(body.bank_name).trim() : null;
    payload.bank_agency = body.bank_agency ? String(body.bank_agency).trim() : null;
    payload.bank_account = body.bank_account ? String(body.bank_account).trim() : null;
    payload.bank_account_type = body.bank_account_type ? String(body.bank_account_type).trim() : null;
    payload.payment_day = body.payment_day === "" || body.payment_day === null || body.payment_day === undefined ? null : Number(body.payment_day);
  }
  return payload;
}

const employeeInputKeys = new Set([
  "id", "registration_code", "full_name", "document", "phone", "role", "sector",
  "department_id", "branch_id", "employment_type", "monthly_salary", "daily_rate",
  "daily_rate_mode", "pix_key", "bank_name", "bank_agency", "bank_account",
  "bank_account_type", "payment_day", "pin", "active", "admission_date",
  "termination_date", "expected_start_time", "expected_end_time",
  "expected_daily_minutes", "expected_lunch_minutes", "expected_lunch_start_time",
  "expected_lunch_end_time", "work_days", "allow_overtime", "overtime_destination",
  "salary_valid_from", "salary_change_reason"
]);
const harmlessUiKeys = new Set(["branches", "employee_salary_history", "has_pin", "created_at", "updated_at"]);

function parseEmployeeBody(body: Record<string, unknown>):
  | { ok: true; data: z.infer<typeof employeeMutationSchema> }
  | { ok: false; error: string } {
  const unexpected = Object.keys(body).filter((key) => !employeeInputKeys.has(key) && !harmlessUiKeys.has(key));
  if (unexpected.length) {
    return { ok: false, error: `Campos não permitidos: ${unexpected.join(", ")}.` };
  }
  const clean = Object.fromEntries(Object.entries(body).filter(([key]) => employeeInputKeys.has(key)));
  const parsed = employeeMutationSchema.safeParse(clean);
  if (!parsed.success) return { ok: false, error: zodErrorMessage(parsed.error) };
  return { ok: true, data: parsed.data };
}

function initialScheduleRecord(employee: Record<string, any>, adminId: string) {
  const breaks = employee.expected_lunch_start_time && employee.expected_lunch_end_time
    ? [{
        break_type: "main_meal",
        expected_start_time: employee.expected_lunch_start_time,
        expected_end_time: employee.expected_lunch_end_time,
        expected_minutes: Number(employee.expected_lunch_minutes || 60),
        mandatory: true,
        sequence: 1
      }]
    : [];
  return {
    employee_id: "",
    branch_id: employee.branch_id,
    title: "Escala principal",
    work_days: employee.work_days,
    weekday: null,
    specific_date: null,
    expected_start_time: employee.expected_start_time,
    expected_end_time: employee.expected_end_time,
    expected_daily_minutes: employee.expected_daily_minutes,
    expected_lunch_minutes: employee.expected_lunch_minutes,
    expected_lunch_start_time: employee.expected_lunch_start_time || null,
    expected_lunch_end_time: employee.expected_lunch_end_time || null,
    effective_from: employee.admission_date,
    effective_until: null,
    priority: 10,
    notes: "Criada com o cadastro transacional do funcionário.",
    active: true,
    schedule_type: "recurring",
    ends_next_day: false,
    schedule_status: "published",
    origin: "employee_create_v220",
    work_period_reference: employee.admission_date,
    published_at: new Date().toISOString(),
    published_by: adminId,
    breaks
  };
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "employees.view" });
  if (permissionError) return permissionError;
  const branchId = request.nextUrl.searchParams.get("branchId");
  const status = request.nextUrl.searchParams.get("status");
  const role = request.nextUrl.searchParams.get("role");
  const paymentDay = request.nextUrl.searchParams.get("paymentDay");
  const employmentType = request.nextUrl.searchParams.get("employmentType") || request.nextUrl.searchParams.get("employment_type");
  const q = request.nextUrl.searchParams.get("q");
  const page = Math.max(1, Number(request.nextUrl.searchParams.get("page") || 1));
  const pageSize = Math.min(100, Math.max(10, Number(request.nextUrl.searchParams.get("pageSize") || 25)));
  let query = auth.supabase.from("employees").select("*, branches:branches!employees_branch_id_fkey(name), employee_salary_history(*)", { count: "exact" }).order("full_name", { ascending: true });
  query = scopeByBranch(query, auth.context, "branch_id");
  if (branchId) {
    if (!canAccessBranch(auth.context, branchId)) return fail("Você não tem acesso a esta filial.", 403);
    query = query.eq("branch_id", branchId);
  }
  if (status === "active") query = query.eq("active", true);
  if (status === "inactive") query = query.eq("active", false);
  if (role) query = query.ilike("role", `%${role}%`);
  if (paymentDay) query = query.eq("payment_day", Number(paymentDay));
  if (employmentType) query = query.eq("employment_type", employmentType);
  if (q) {
    const safeQ = q.replace(/[,%()]/g, " ").trim();
    if (safeQ) query = query.or(`full_name.ilike.%${safeQ}%,registration_code.ilike.%${safeQ}%,document.ilike.%${safeQ}%`);
  }
  query = query.range((page - 1) * pageSize, page * pageSize - 1);
  const { data, error, count } = await query;
  if (error) return fail("Erro ao listar funcionários.", 500, error.message);
  const canFinancial = canViewFinancialData(auth.context);
  return ok({
    employees: (data || []).map(publicEmployee).map((employee) => canFinancial ? employee : maskSensitiveEmployeeFields(employee, auth.context)),
    pagination: { page, pageSize, total: count || 0, pages: Math.max(1, Math.ceil(Number(count || 0) / pageSize)) }
  });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "employees.create" });
  if (permissionError) return permissionError;
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const parsedBody = parseEmployeeBody(body);
    if (!parsedBody.ok) return fail(parsedBody.error, 400);
    const dataBody = parsedBody.data;
    if (!dataBody.pin) return fail("PIN inicial obrigatório e deve conter exatamente 4 dígitos.", 400);
    const canFinancial = canViewFinancialData(auth.context);
    const financialKeys = financialFieldsInPayload(body);
    if (financialKeys.length) {
      const financialPermissionError = await requirePermission({ ...auth, permission: "financial.edit" });
      if (financialPermissionError) return financialPermissionError;
    }
    const payload: Record<string, unknown> = {
      ...employeePayload(dataBody, canFinancial)
    };
    if (!canAccessBranch(auth.context, String(payload.branch_id || ""))) return fail("Você não tem acesso a esta filial.", 403);
    if (!payload.full_name || !payload.role || !payload.branch_id || !payload.admission_date) {
      return fail("Preencha nome, cargo, filial e admissão.", 400);
    }

    const { data: employeeId, error } = await auth.supabase.rpc("create_employee_v220", {
      employee_record: payload,
      pin_hash_value: await hashPin(dataBody.pin),
      schedule_record: initialScheduleRecord(payload as Record<string, any>, auth.context.id),
      administrator_uuid: auth.context.id
    });
    if (error) return fail("Erro ao criar funcionário de forma transacional.", 500, error.message);
    const { data, error: reloadError } = await auth.supabase
      .from("employees")
      .select("*, branches:branches!employees_branch_id_fkey(name)")
      .eq("id", employeeId)
      .single();
    if (reloadError) return fail("Funcionário criado, mas não foi possível recarregá-lo.", 500, reloadError.message);
    return ok({ employee: publicEmployee(data) });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Erro ao criar funcionário.", 500);
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "employees.update" });
  if (permissionError) return permissionError;
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const parsedBody = parseEmployeeBody(body);
    if (!parsedBody.ok) return fail(parsedBody.error, 400);
    const dataBody = parsedBody.data;
    if (!dataBody.id) return fail("ID do funcionário obrigatório.", 400);
    const { data: oldData, error: oldError } = await auth.supabase.from("employees").select("*").eq("id", dataBody.id).maybeSingle();
    if (oldError || !oldData) return fail("Funcionário não encontrado.", 404, oldError?.message);

    const canFinancial = canViewFinancialData(auth.context);
    const financialKeys = financialFieldsInPayload(body);
    if (financialKeys.length) {
      const financialPermissionError = await requirePermission({ ...auth, permission: "financial.edit" });
      if (financialPermissionError) return financialPermissionError;
    }
    if (dataBody.pin) {
      const pinPermissionError = await requirePermission({ ...auth, permission: "employees.pin_reset" });
      if (pinPermissionError) return pinPermissionError;
    }
    const payload: Record<string, unknown> = employeePayload(dataBody, canFinancial);
    if (!canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a este funcionário.", 403);
    if (!canAccessBranch(auth.context, String(payload.branch_id || oldData.branch_id))) return fail("Você não tem acesso à filial selecionada.", 403);
    const { data: updatedId, error } = await auth.supabase.rpc("update_employee_v220", {
      employee_uuid: dataBody.id,
      employee_patch: payload,
      administrator_uuid: auth.context.id,
      salary_valid_from: dataBody.salary_valid_from || null,
      salary_change_reason: dataBody.salary_change_reason || null,
      pin_hash_value: dataBody.pin ? await hashPin(dataBody.pin) : null
    });
    if (error) return fail("Erro ao atualizar funcionário de forma transacional.", 500, error.message);
    const { data, error: reloadError } = await auth.supabase
      .from("employees")
      .select("*, branches:branches!employees_branch_id_fkey(name)")
      .eq("id", updatedId)
      .single();
    if (reloadError) return fail("Funcionário atualizado, mas não foi possível recarregá-lo.", 500, reloadError.message);
    return ok({ employee: publicEmployee(data) });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Erro ao atualizar funcionário.", 500);
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "employees.terminate" });
  if (permissionError) return permissionError;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return fail("ID do funcionário obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("employees").select("*").eq("id", id).maybeSingle();
  if (oldData && !canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a esta filial.", 403);
  const { data, error } = await auth.supabase.from("employees").update({ active: false }).eq("id", id).select("*").single();
  if (error) return fail("Erro ao desativar funcionário.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "deactivate", entity: "employees", entityId: id, oldData: publicEmployee(oldData), newData: publicEmployee(data) });
  return ok({ employee: publicEmployee(data) });
}
