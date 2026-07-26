import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { canAccessBranch, assertEmployeeInScope } from "@/lib/server/branch-permissions";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";
import { calculateNetMinutes } from "@/lib/services/professional-schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timeKey = z.string().regex(/^\d{2}:\d{2}$/);
const dailyRuleSchema = z.object({
  weekday: z.coerce.number().int().min(0).max(6),
  day_off: z.coerce.boolean().default(false),
  title: z.string().trim().max(100).optional(),
  start_time: timeKey.default("08:00"),
  end_time: timeKey.default("17:00"),
  ends_next_day: z.coerce.boolean().default(false),
  lunch_start_time: z.union([timeKey, z.literal(""), z.null()]).optional(),
  lunch_end_time: z.union([timeKey, z.literal(""), z.null()]).optional(),
  lunch_minutes: z.coerce.number().int().min(0).max(360).default(60)
}).strict();

const flexibleWeekSchema = z.object({
  employee_id: z.string().uuid(),
  branch_id: z.string().uuid(),
  effective_from: dateKey,
  effective_until: z.union([dateKey, z.literal(""), z.null()]).optional(),
  schedule_status: z.enum(["draft", "published"]).default("draft"),
  replace_existing: z.coerce.boolean().default(true),
  change_reason: z.string().trim().min(5).max(500),
  rules: z.array(dailyRuleSchema).min(1).max(7)
}).strict().superRefine((value, context) => {
  if (value.effective_until && value.effective_until < value.effective_from) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["effective_until"], message: "A data final deve ser posterior à inicial." });
  }
  if (new Set(value.rules.map((rule) => rule.weekday)).size !== value.rules.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["rules"], message: "Há dias repetidos na semana flexível." });
  }
  value.rules.forEach((rule, index) => {
    if (rule.day_off) return;
    if (Boolean(rule.lunch_start_time) !== Boolean(rule.lunch_end_time)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["rules", index], message: "Informe início e fim do intervalo." });
    }
    const net = calculateNetMinutes({
      expected_start_time: rule.start_time,
      expected_end_time: rule.end_time,
      ends_next_day: rule.ends_next_day,
      expected_lunch_start_time: rule.lunch_start_time || null,
      expected_lunch_end_time: rule.lunch_end_time || null,
      expected_lunch_minutes: rule.lunch_minutes
    });
    if (!Number.isFinite(net) || net < 1 || net > 960) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["rules", index], message: "A carga líquida do dia deve ficar entre 1 minuto e 16 horas." });
    }
  });
});

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const createPermission = await requirePermission({ ...auth, permission: "schedules.create" });
  if (createPermission) return createPermission;
  const raw = await readJson<unknown>(request);
  const parsed = flexibleWeekSchema.safeParse(raw);
  if (!parsed.success) return fail(parsed.error.issues.map((issue) => issue.message).join(" "), 400);
  const body = parsed.data;
  if (body.schedule_status === "published") {
    const publishPermission = await requirePermission({ ...auth, permission: "schedules.publish" });
    if (publishPermission) return publishPermission;
  }
  if (body.replace_existing) {
    const updatePermission = await requirePermission({ ...auth, permission: "schedules.update" });
    if (updatePermission) return updatePermission;
  }
  const employeeScope = await assertEmployeeInScope({
    supabase: auth.supabase,
    context: auth.context,
    employeeId: body.employee_id
  });
  if (employeeScope) return employeeScope;
  if (!canAccessBranch(auth.context, body.branch_id)) return fail("Filial fora do seu escopo.", 403);

  const rules = body.rules.map((rule) => ({
    ...rule,
    expected_daily_minutes: rule.day_off ? 1 : calculateNetMinutes({
      expected_start_time: rule.start_time,
      expected_end_time: rule.end_time,
      ends_next_day: rule.ends_next_day,
      expected_lunch_start_time: rule.lunch_start_time || null,
      expected_lunch_end_time: rule.lunch_end_time || null,
      expected_lunch_minutes: rule.lunch_minutes
    })
  }));
  const { data, error } = await auth.supabase.rpc("save_flexible_week_v220", {
    employee_uuid: body.employee_id,
    branch_uuid: body.branch_id,
    effective_from_value: body.effective_from,
    effective_until_value: body.effective_until || null,
    schedule_status_value: body.schedule_status,
    rules,
    administrator_uuid: auth.context.id,
    replace_existing: body.replace_existing,
    change_reason_value: body.change_reason
  });
  if (error) return fail("A semana flexível não foi salva; nenhuma regra foi aplicada.", 500, error.message);
  return ok({ scheduleIds: data || [], count: Array.isArray(data) ? data.length : 0 });
}
