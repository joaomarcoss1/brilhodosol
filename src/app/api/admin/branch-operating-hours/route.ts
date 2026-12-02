import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { canAccessBranch, scopeByBranch } from "@/lib/server/branch-permissions";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";
import { journeyWindow } from "@/lib/services/professional-schedule";
import { dateKeyInTimezone } from "@/lib/calculations";

const schema = z.object({
  id: z.string().uuid().optional(),
  branch_id: z.string().uuid(),
  weekday: z.coerce.number().int().min(0).max(6),
  public_open_time: z.string().nullable().optional(),
  public_close_time: z.string().nullable().optional(),
  internal_open_time: z.string().nullable().optional(),
  internal_close_time: z.string().nullable().optional(),
  crosses_midnight: z.coerce.boolean().default(false),
  is_closed: z.coerce.boolean().default(false),
  effective_from: z.string(),
  effective_until: z.string().nullable().optional()
});

function validateHours(input: z.infer<typeof schema>) {
  if (input.effective_until && input.effective_until < input.effective_from) return "A vigência final não pode ser anterior à inicial.";
  if (input.is_closed) return null;
  if (!input.public_open_time || !input.public_close_time || !input.internal_open_time || !input.internal_close_time) {
    return "Informe os horários público e operacional ou marque a filial como fechada.";
  }
  const publicWindow = journeyWindow(input.public_open_time, input.public_close_time, input.crosses_midnight);
  const internalWindow = journeyWindow(input.internal_open_time, input.internal_close_time, input.crosses_midnight);
  if (publicWindow.totalMinutes <= 0 || internalWindow.totalMinutes <= 0) {
    return "O fechamento precisa ser posterior à abertura. Para operação após meia-noite, marque a opção correspondente.";
  }
  if (internalWindow.start > publicWindow.start || internalWindow.end < publicWindow.end) {
    return "O horário operacional interno deve abranger todo o horário público da filial.";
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
    auth.supabase.from("branch_operating_hours").select("*, branches(name)").order("weekday").order("effective_from", { ascending: false }),
    auth.context
  );
  if (branchId) query = query.eq("branch_id", branchId);
  const { data, error } = await query;
  if (error) return fail("Erro ao listar horários da filial.", 500, error.message);
  return ok({ operatingHours: data || [] });
}

async function save(request: NextRequest, method: "insert" | "update") {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "branches.manage" });
  if (permissionError) return permissionError;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise os horários informados: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  if (!canAccessBranch(auth.context, parsed.data.branch_id)) return fail("Você não tem acesso a esta filial.", 403);
  const validationError = validateHours(parsed.data);
  if (validationError) return fail(validationError, 400);
  const { data: overlaps, error: overlapError } = await auth.supabase
    .from("branch_operating_hours")
    .select("id")
    .eq("branch_id", parsed.data.branch_id)
    .eq("weekday", parsed.data.weekday)
    .lte("effective_from", parsed.data.effective_until || "9999-12-31")
    .or(`effective_until.is.null,effective_until.gte.${parsed.data.effective_from}`)
    .limit(2);
  if (overlapError) return fail("Erro ao validar vigências existentes.", 500, overlapError.message);
  if ((overlaps || []).some((row) => row.id !== parsed.data.id)) {
    return fail("Já existe um horário desta filial e dia da semana com vigência sobreposta.", 409);
  }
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
    const { data, error } = await auth.supabase.from("branch_operating_hours").insert({ ...insertPayload, created_by: auth.context.id }).select("*").single();
    if (error) return fail("Erro ao salvar horário da filial.", 500, error.message);
    await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "create", entity: "branch_operating_hours", entityId: data.id, newData: data });
    return ok({ operatingHour: data });
  }
  if (!payload.id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("branch_operating_hours").select("*").eq("id", payload.id).maybeSingle();
  if (!oldData) return fail("Horário não encontrado.", 404);
  if (!canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a este horário.", 403);
  const { id, ...updatePayload } = payload;
  const { data, error } = await auth.supabase.from("branch_operating_hours").update(updatePayload).eq("id", id).select("*").single();
  if (error) return fail("Erro ao atualizar horário da filial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "update", entity: "branch_operating_hours", entityId: id, oldData, newData: data });
  return ok({ operatingHour: data });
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
  const { data: oldData } = await auth.supabase.from("branch_operating_hours").select("*").eq("id", id).maybeSingle();
  if (!oldData) return fail("Horário não encontrado.", 404);
  if (!canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a este horário.", 403);
  const { data, error } = await auth.supabase
    .from("branch_operating_hours")
    .update({ effective_until: dateKeyInTimezone(), updated_by: auth.context.id })
    .eq("id", id)
    .select("*")
    .single();
  if (error) return fail("Erro ao encerrar vigência.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "close_validity", entity: "branch_operating_hours", entityId: id, oldData, newData: data });
  return ok({ operatingHour: data });
}
