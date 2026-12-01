import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";

const homologationSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["draft", "homologated", "inactive"]),
  confirmation: z.literal("CONFIRMO A VALIDAÇÃO CONTÁBIL")
}).strict();

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.view" });
  if (permissionError) return permissionError;
  const { data, error } = await auth.supabase
    .from("payroll_legal_tables")
    .select("*, payroll_legal_brackets(*)")
    .order("competence_start", { ascending: false })
    .order("sequence", { referencedTable: "payroll_legal_brackets", ascending: true });
  if (error) return fail("Erro ao carregar parâmetros legais.", 500, error.message);
  return ok({ legalTables: data || [] });
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAdmin(request, ["master_admin"]);
  if ("error" in auth) return auth.error;
  const parsed = homologationSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) {
    return fail("Confirme explicitamente a validação contábil dos parâmetros.", 400);
  }
  const { data: oldData, error: oldError } = await auth.supabase
    .from("payroll_legal_tables")
    .select("*, payroll_legal_brackets(*)")
    .eq("id", parsed.data.id)
    .maybeSingle();
  if (oldError || !oldData) return fail("Tabela legal não encontrada.", 404, oldError?.message);
  if (parsed.data.status === "homologated") {
    const overlapQuery = auth.supabase
      .from("payroll_legal_tables")
      .select("id,name,version")
      .eq("table_type", oldData.table_type)
      .eq("status", "homologated")
      .neq("id", oldData.id)
      .lte("competence_start", oldData.competence_end || "9999-12-31")
      .or(`competence_end.is.null,competence_end.gte.${oldData.competence_start}`);
    const { data: overlapping, error: overlapError } = await overlapQuery.limit(1);
    if (overlapError) return fail("Erro ao validar sobreposição da tabela legal.", 500, overlapError.message);
    if (overlapping?.length) {
      return fail(`Já existe uma tabela homologada e vigente para ${oldData.table_type}: ${overlapping[0].name} (${overlapping[0].version}). Inative ou encerre a vigência anterior.`, 409);
    }
  }

  const payload = {
    status: parsed.data.status,
    homologated_by: parsed.data.status === "homologated" ? auth.context.id : null,
    homologated_at: parsed.data.status === "homologated" ? new Date().toISOString() : null
  };
  const { data, error } = await auth.supabase
    .from("payroll_legal_tables")
    .update(payload)
    .eq("id", parsed.data.id)
    .select("*, payroll_legal_brackets(*)")
    .single();
  if (error) return fail("Erro ao homologar parâmetros legais.", 500, error.message);
  await writeAuditLog({
    supabase: auth.supabase,
    context: auth.context,
    action: `legal_table_${parsed.data.status}`,
    entity: "payroll_legal_tables",
    entityId: data.id,
    oldData,
    newData: data
  });
  return ok({ legalTable: data });
}
