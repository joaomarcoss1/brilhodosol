import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { assertEmployeeInScope } from "@/lib/server/branch-permissions";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";

const schema = z.object({
  employee_id: z.string().uuid(),
  payroll_rule_set_id: z.string().uuid().nullable().optional(),
  collective_agreement_id: z.string().uuid().nullable().optional(),
  salary_hour_divisor: z.coerce.number().positive().max(1000),
  salary_day_divisor: z.coerce.number().positive().max(366).default(30),
  weekly_hours: z.coerce.number().positive().max(168).nullable().optional(),
  monthly_hours: z.coerce.number().positive().max(744).nullable().optional(),
  fgts_rate: z.coerce.number().min(0).max(100).nullable().optional(),
  effective_from: z.string().date(),
  effective_until: z.string().date().nullable().optional(),
  status: z.enum(["draft", "homologated"]).default("homologated"),
  change_reason: z.string().trim().min(8).max(500)
}).strict();

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.view" });
  if (permissionError) return permissionError;
  const employeeId = request.nextUrl.searchParams.get("employeeId");
  if (!employeeId) return fail("Informe o funcionário.", 400);
  const scopeError = await assertEmployeeInScope({ supabase: auth.supabase, context: auth.context, employeeId });
  if (scopeError) return scopeError;
  const { data, error } = await auth.supabase
    .from("employee_contract_rules")
    .select("*, payroll_rule_sets(name), collective_agreements(name)")
    .eq("employee_id", employeeId)
    .order("version", { ascending: false });
  if (error) return fail("Erro ao carregar regras contratuais.", 500, error.message);
  return ok({ contractRules: data || [] });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request, ["master_admin", "rh_financeiro"]);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "financial.edit" });
  if (permissionError) return permissionError;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) {
    return fail(`Revise o divisor e a vigência: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  }
  if (parsed.data.status === "homologated" && auth.context.role !== "master_admin") {
    return fail("Somente o administrador master pode homologar o divisor. Salve como rascunho para revisão.", 403);
  }
  const scopeError = await assertEmployeeInScope({
    supabase: auth.supabase,
    context: auth.context,
    employeeId: parsed.data.employee_id
  });
  if (scopeError) return scopeError;
  const { data, error } = await auth.supabase.rpc("save_employee_contract_rule_v240", {
    employee_uuid: parsed.data.employee_id,
    administrator_uuid: auth.context.id,
    rule_record: parsed.data
  });
  if (error) return fail("Não foi possível versionar a regra contratual.", 500, error.message);
  return ok({ contractRule: data });
}
