import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { canAccessBranch, scopeNullableBranchQuery } from "@/lib/server/branch-permissions";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";
import { calculateNetMinutes, validateSchedule } from "@/lib/services/professional-schedule";

const schema = z.object({
  id: z.string().uuid().optional(),
  duplicate: z.coerce.boolean().optional(),
  name: z.string().trim().min(2).max(100),
  code: z.string().trim().min(2).max(30),
  branch_id: z.string().uuid().nullable().optional(),
  department_id: z.string().uuid().nullable().optional(),
  start_time: z.string(),
  end_time: z.string(),
  ends_next_day: z.coerce.boolean().default(false),
  lunch_start_time: z.string().nullable().optional(),
  lunch_end_time: z.string().nullable().optional(),
  lunch_minutes: z.coerce.number().int().min(0).max(360).default(60),
  entry_tolerance_minutes: z.coerce.number().int().min(0).max(240).default(15),
  exit_tolerance_minutes: z.coerce.number().int().min(0).max(240).default(15),
  overtime_allowed: z.coerce.boolean().default(true),
  effective_from: z.string(),
  effective_until: z.string().nullable().optional(),
  active: z.coerce.boolean().default(true)
});

function templatePayload(input: z.infer<typeof schema>) {
  const validation = validateSchedule({
    employee_id: "template",
    branch_id: input.branch_id,
    department_id: input.department_id,
    title: input.name,
    work_days: [1],
    expected_start_time: input.start_time,
    expected_end_time: input.end_time,
    expected_lunch_start_time: input.lunch_start_time,
    expected_lunch_end_time: input.lunch_end_time,
    expected_lunch_minutes: input.lunch_minutes,
    effective_from: input.effective_from,
    effective_until: input.effective_until,
    ends_next_day: input.ends_next_day,
    active: input.active
  });
  return {
    validation,
    payload: {
      name: input.name,
      code: input.code.toUpperCase().replace(/\s+/g, "-"),
      branch_id: input.branch_id || null,
      department_id: input.department_id || null,
      start_time: input.start_time,
      end_time: input.end_time,
      ends_next_day: input.ends_next_day,
      lunch_start_time: input.lunch_start_time || null,
      lunch_end_time: input.lunch_end_time || null,
      lunch_minutes: input.lunch_minutes,
      daily_minutes: calculateNetMinutes({
        expected_start_time: input.start_time,
        expected_end_time: input.end_time,
        expected_lunch_start_time: input.lunch_start_time,
        expected_lunch_end_time: input.lunch_end_time,
        expected_lunch_minutes: input.lunch_minutes,
        ends_next_day: input.ends_next_day
      }),
      entry_tolerance_minutes: input.entry_tolerance_minutes,
      exit_tolerance_minutes: input.exit_tolerance_minutes,
      overtime_allowed: input.overtime_allowed,
      effective_from: input.effective_from,
      effective_until: input.effective_until || null,
      active: input.active
    }
  };
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.view" });
  if (permissionError) return permissionError;
  const branchId = request.nextUrl.searchParams.get("branchId");
  if (branchId && !canAccessBranch(auth.context, branchId)) return fail("Você não tem acesso a esta filial.", 403);
  let query = scopeNullableBranchQuery(
    auth.supabase.from("shift_templates").select("*, branches(name), departments(name)").order("active", { ascending: false }).order("name"),
    auth.context
  );
  if (branchId) query = query.or(`branch_id.is.null,branch_id.eq.${branchId}`);
  if (request.nextUrl.searchParams.get("status") === "active") query = query.eq("active", true);
  const { data, error } = await query;
  if (error) return fail("Erro ao listar modelos de turno.", 500, error.message);
  return ok({ shiftTemplates: data || [] });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.create" });
  if (permissionError) return permissionError;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise os dados do turno: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  if (parsed.data.branch_id && !canAccessBranch(auth.context, parsed.data.branch_id)) return fail("Você não tem acesso a esta filial.", 403);
  const { validation, payload } = templatePayload(parsed.data);
  if (!validation.valid) return fail(`O modelo de turno é inválido: ${validation.issues.map((issue) => issue.message).join(" ")}`, 400);
  const finalPayload = parsed.data.duplicate ? { ...payload, code: `${payload.code}-COPIA` } : payload;
  const { data, error } = await auth.supabase.from("shift_templates").insert({ ...finalPayload, created_by: auth.context.id, updated_by: auth.context.id }).select("*").single();
  if (error) return fail("Erro ao criar modelo de turno.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: parsed.data.duplicate ? "duplicate" : "create", entity: "shift_templates", entityId: data.id, newData: data });
  return ok({ shiftTemplate: data });
}

export async function PUT(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.update" });
  if (permissionError) return permissionError;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success || !parsed.data.id) return fail("Revise os dados do turno.", 400);
  const { data: oldData } = await auth.supabase.from("shift_templates").select("*").eq("id", parsed.data.id).maybeSingle();
  if (!oldData) return fail("Modelo de turno não encontrado.", 404);
  if (oldData.branch_id && !canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a este turno.", 403);
  const { validation, payload } = templatePayload(parsed.data);
  if (!validation.valid) return fail(`O modelo de turno é inválido: ${validation.issues.map((issue) => issue.message).join(" ")}`, 400);
  const { data, error } = await auth.supabase.from("shift_templates").update({ ...payload, updated_by: auth.context.id }).eq("id", parsed.data.id).select("*").single();
  if (error) return fail("Erro ao atualizar modelo de turno.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "update", entity: "shift_templates", entityId: parsed.data.id, oldData, newData: data });
  return ok({ shiftTemplate: data });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.update" });
  if (permissionError) return permissionError;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("shift_templates").select("*").eq("id", id).maybeSingle();
  if (!oldData) return fail("Modelo de turno não encontrado.", 404);
  if (oldData.branch_id && !canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a este turno.", 403);
  const { data, error } = await auth.supabase.from("shift_templates").update({ active: false, updated_by: auth.context.id }).eq("id", id).select("*").single();
  if (error) return fail("Erro ao desativar modelo de turno.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "deactivate", entity: "shift_templates", entityId: id, oldData, newData: data });
  return ok({ shiftTemplate: data });
}
