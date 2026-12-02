import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { canAccessBranch, scopeNullableBranchQuery } from "@/lib/server/branch-permissions";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";

const schema = z.object({
  id: z.string().uuid().optional(),
  branch_id: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(2).max(80),
  code: z.string().trim().max(30).nullable().optional(),
  active: z.coerce.boolean().default(true)
});

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.view" });
  if (permissionError) return permissionError;
  const branchId = request.nextUrl.searchParams.get("branchId");
  if (branchId && !canAccessBranch(auth.context, branchId)) return fail("Você não tem acesso a esta filial.", 403);
  let query = scopeNullableBranchQuery(
    auth.supabase.from("departments").select("*, branches(name)").order("name"),
    auth.context
  );
  if (branchId) query = query.or(`branch_id.is.null,branch_id.eq.${branchId}`);
  if (request.nextUrl.searchParams.get("status") === "active") query = query.eq("active", true);
  const { data, error } = await query;
  if (error) return fail("Erro ao listar setores.", 500, error.message);
  return ok({ departments: data || [] });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.create" });
  if (permissionError) return permissionError;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise os dados do setor: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  if (parsed.data.branch_id && !canAccessBranch(auth.context, parsed.data.branch_id)) return fail("Você não tem acesso a esta filial.", 403);
  const { data, error } = await auth.supabase.from("departments").insert({ ...parsed.data, created_by: auth.context.id }).select("*").single();
  if (error) return fail("Erro ao criar setor.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "create", entity: "departments", entityId: data.id, newData: data });
  return ok({ department: data });
}

export async function PUT(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.update" });
  if (permissionError) return permissionError;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success || !parsed.data.id) return fail("Revise os dados do setor.", 400);
  const { data: oldData } = await auth.supabase.from("departments").select("*").eq("id", parsed.data.id).maybeSingle();
  if (!oldData) return fail("Setor não encontrado.", 404);
  if (oldData.branch_id && !canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a este setor.", 403);
  if (parsed.data.branch_id && !canAccessBranch(auth.context, parsed.data.branch_id)) return fail("Você não tem acesso a esta filial.", 403);
  const { id, ...payload } = parsed.data;
  const { data, error } = await auth.supabase.from("departments").update(payload).eq("id", id).select("*").single();
  if (error) return fail("Erro ao atualizar setor.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "update", entity: "departments", entityId: id, oldData, newData: data });
  return ok({ department: data });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "schedules.update" });
  if (permissionError) return permissionError;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("departments").select("*").eq("id", id).maybeSingle();
  if (!oldData) return fail("Setor não encontrado.", 404);
  if (oldData.branch_id && !canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a este setor.", 403);
  const { data, error } = await auth.supabase.from("departments").update({ active: false }).eq("id", id).select("*").single();
  if (error) return fail("Erro ao desativar setor.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "deactivate", entity: "departments", entityId: id, oldData, newData: data });
  return ok({ department: data });
}
