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
  exception_date: z.string(),
  public_open_time: z.string().nullable().optional(),
  public_close_time: z.string().nullable().optional(),
  internal_open_time: z.string().nullable().optional(),
  internal_close_time: z.string().nullable().optional(),
  crosses_midnight: z.coerce.boolean().default(false),
  is_closed: z.coerce.boolean().default(false),
  reason: z.string().trim().min(3).max(500)
});

function validationError(input: z.infer<typeof schema>) {
  if (input.is_closed) return null;
  if (!input.public_open_time || !input.public_close_time || !input.internal_open_time || !input.internal_close_time) {
    return "Informe todos os horários ou marque a filial como fechada.";
  }
  if (journeyWindow(input.public_open_time, input.public_close_time, input.crosses_midnight).totalMinutes <= 0) return "Horário público inválido.";
  if (journeyWindow(input.internal_open_time, input.internal_close_time, input.crosses_midnight).totalMinutes <= 0) return "Horário operacional inválido.";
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
    auth.supabase.from("branch_operating_exceptions").select("*, branches(name)").order("exception_date", { ascending: false }).limit(500),
    auth.context
  );
  if (branchId) query = query.eq("branch_id", branchId);
  const { data, error } = await query;
  if (error) return fail("Erro ao listar horários especiais.", 500, error.message);
  return ok({ operatingExceptions: data || [] });
}

async function save(request: NextRequest, method: "insert" | "update") {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "branches.manage" });
  if (permissionError) return permissionError;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise o horário especial: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  if (!canAccessBranch(auth.context, parsed.data.branch_id)) return fail("Você não tem acesso a esta filial.", 403);
  const invalid = validationError(parsed.data);
  if (invalid) return fail(invalid, 400);
  const payload = {
    ...parsed.data,
    public_open_time: parsed.data.is_closed ? null : parsed.data.public_open_time,
    public_close_time: parsed.data.is_closed ? null : parsed.data.public_close_time,
    internal_open_time: parsed.data.is_closed ? null : parsed.data.internal_open_time,
    internal_close_time: parsed.data.is_closed ? null : parsed.data.internal_close_time,
    updated_by: auth.context.id
  };
  if (method === "insert") {
    const { id: _id, ...insertPayload } = payload;
    const { data, error } = await auth.supabase.from("branch_operating_exceptions").insert({ ...insertPayload, created_by: auth.context.id }).select("*").single();
    if (error) return fail("Erro ao criar horário especial.", 500, error.message);
    await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "create", entity: "branch_operating_exceptions", entityId: data.id, newData: data });
    return ok({ operatingException: data });
  }
  if (!payload.id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("branch_operating_exceptions").select("*").eq("id", payload.id).maybeSingle();
  if (!oldData) return fail("Horário especial não encontrado.", 404);
  if (!canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a este horário.", 403);
  const { id, ...updatePayload } = payload;
  const { data, error } = await auth.supabase.from("branch_operating_exceptions").update(updatePayload).eq("id", id).select("*").single();
  if (error) return fail("Erro ao atualizar horário especial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "update", entity: "branch_operating_exceptions", entityId: id, oldData, newData: data });
  return ok({ operatingException: data });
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
  const permissionError = await requirePermission({ ...auth, permission: "branches.manage" });
  if (permissionError) return permissionError;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("branch_operating_exceptions").select("*").eq("id", id).maybeSingle();
  if (!oldData) return fail("Horário especial não encontrado.", 404);
  if (!canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a este horário.", 403);
  const { error } = await auth.supabase.from("branch_operating_exceptions").delete().eq("id", id);
  if (error) return fail("Erro ao remover horário especial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "delete", entity: "branch_operating_exceptions", entityId: id, oldData });
  return ok({ removed: true });
}
