import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { canAccessBranch, scopeByBranch } from "@/lib/server/branch-permissions";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";
import { journeyWindow } from "@/lib/services/professional-schedule";

const schema = z.object({
  id: z.string().uuid().optional(),
  branch_id: z.string().uuid(),
  department_id: z.string().uuid(),
  weekday: z.coerce.number().int().min(0).max(6),
  start_time: z.string(),
  end_time: z.string(),
  crosses_midnight: z.coerce.boolean().default(false),
  minimum_employees: z.coerce.number().int().min(0).max(1000),
  ideal_employees: z.coerce.number().int().min(0).max(1000),
  effective_from: z.string(),
  effective_until: z.string().nullable().optional(),
  active: z.coerce.boolean().default(true)
});

function validate(input: z.infer<typeof schema>) {
  if (input.ideal_employees < input.minimum_employees) return "A quantidade ideal não pode ser menor que a mínima.";
  if (input.effective_until && input.effective_until < input.effective_from) return "A vigência final não pode ser anterior à inicial.";
  if (journeyWindow(input.start_time, input.end_time, input.crosses_midnight).totalMinutes <= 0) {
    return "A faixa final deve ser posterior à inicial.";
  }
  return null;
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.view" });
  if (permissionError) return permissionError;
  const branchId = request.nextUrl.searchParams.get("branchId");
  if (branchId && !canAccessBranch(auth.context, branchId)) return fail("Você não tem acesso a esta filial.", 403);
  let query = scopeByBranch(
    auth.supabase.from("staffing_requirements").select("*, branches(name), departments(name)").order("weekday").order("start_time"),
    auth.context
  );
  if (branchId) query = query.eq("branch_id", branchId);
  const { data, error } = await query;
  if (error) return fail("Erro ao listar cobertura mínima.", 500, error.message);
  return ok({ staffingRequirements: data || [] });
}

async function save(request: NextRequest, method: "insert" | "update") {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: method === "insert" ? "schedules.create" : "schedules.update" });
  if (permissionError) return permissionError;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise os dados de cobertura: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  if (!canAccessBranch(auth.context, parsed.data.branch_id)) return fail("Você não tem acesso a esta filial.", 403);
  const validationError = validate(parsed.data);
  if (validationError) return fail(validationError, 400);
  const { data: candidates, error: overlapError } = await auth.supabase
    .from("staffing_requirements")
    .select("id,start_time,end_time,crosses_midnight")
    .eq("branch_id", parsed.data.branch_id)
    .eq("department_id", parsed.data.department_id)
    .eq("weekday", parsed.data.weekday)
    .eq("active", true)
    .lte("effective_from", parsed.data.effective_until || "9999-12-31")
    .or(`effective_until.is.null,effective_until.gte.${parsed.data.effective_from}`);
  if (overlapError) return fail("Erro ao validar coberturas existentes.", 500, overlapError.message);
  const inputWindow = journeyWindow(parsed.data.start_time, parsed.data.end_time, parsed.data.crosses_midnight);
  const hasOverlap = (candidates || []).some((row) => {
    if (row.id === parsed.data.id) return false;
    const existingWindow = journeyWindow(row.start_time, row.end_time, row.crosses_midnight);
    return inputWindow.start < existingWindow.end && existingWindow.start < inputWindow.end;
  });
  if (hasOverlap) return fail("Já existe uma exigência de cobertura com faixa e vigência sobrepostas.", 409);
  if (method === "insert") {
    const { id: _id, ...payload } = parsed.data;
    const { data, error } = await auth.supabase.from("staffing_requirements").insert({ ...payload, created_by: auth.context.id }).select("*").single();
    if (error) return fail("Erro ao criar regra de cobertura.", 500, error.message);
    await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "create", entity: "staffing_requirements", entityId: data.id, newData: data });
    return ok({ staffingRequirement: data });
  }
  if (!parsed.data.id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("staffing_requirements").select("*").eq("id", parsed.data.id).maybeSingle();
  if (!oldData) return fail("Regra de cobertura não encontrada.", 404);
  if (!canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a esta regra.", 403);
  const { id, ...payload } = parsed.data;
  const { data, error } = await auth.supabase.from("staffing_requirements").update(payload).eq("id", id).select("*").single();
  if (error) return fail("Erro ao atualizar regra de cobertura.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "update", entity: "staffing_requirements", entityId: id, oldData, newData: data });
  return ok({ staffingRequirement: data });
}

export async function POST(request: NextRequest) {
  return save(request, "insert");
}

export async function PUT(request: NextRequest) {
  return save(request, "update");
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.update" });
  if (permissionError) return permissionError;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("staffing_requirements").select("*").eq("id", id).maybeSingle();
  if (!oldData) return fail("Regra de cobertura não encontrada.", 404);
  if (!canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a esta regra.", 403);
  const { data, error } = await auth.supabase.from("staffing_requirements").update({ active: false }).eq("id", id).select("*").single();
  if (error) return fail("Erro ao desativar regra de cobertura.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "deactivate", entity: "staffing_requirements", entityId: id, oldData, newData: data });
  return ok({ staffingRequirement: data });
}
