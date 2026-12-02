import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { canAccessBranch, scopeNullableBranchQuery } from "@/lib/server/branch-permissions";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";

const ruleSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(3).max(120),
  branch_id: z.string().uuid().nullable().optional(),
  collective_agreement_id: z.string().uuid().nullable().optional(),
  effective_from: z.string().date(),
  effective_until: z.string().date().nullable().optional(),
  regular_overtime_multiplier: z.coerce.number().min(1).max(10),
  holiday_overtime_multiplier: z.coerce.number().min(1).max(10),
  sunday_overtime_multiplier: z.coerce.number().min(1).max(10),
  night_additional_rate: z.coerce.number().min(0).max(1000),
  night_start_time: z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/),
  night_end_time: z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/),
  night_hour_minutes: z.coerce.number().min(1).max(60),
  salary_proration_method: z.enum(["fixed_30", "calendar_period", "eligible_days"]),
  absence_day_divisor: z.coerce.number().positive().max(366).nullable().optional(),
  fgts_rate: z.coerce.number().min(0).max(100),
  status: z.enum(["draft", "homologated", "inactive"]).default("draft"),
  version: z.coerce.number().int().positive().default(1)
}).strict();

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.view" });
  if (permissionError) return permissionError;
  let query = scopeNullableBranchQuery(
    auth.supabase.from("payroll_rule_sets").select("*, branches(name), collective_agreements(name)").order("effective_from", { ascending: false }),
    auth.context,
    "branch_id"
  );
  if (request.nextUrl.searchParams.get("status")) query = query.eq("status", request.nextUrl.searchParams.get("status"));
  const { data, error } = await query;
  if (error) return fail("Erro ao carregar regras da folha.", 500, error.message);
  return ok({ ruleSets: data || [] });
}

async function save(request: NextRequest, method: "insert" | "update") {
  const auth = await requireAdmin(request, ["master_admin", "rh_financeiro"]);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.calculate" });
  if (permissionError) return permissionError;
  const parsed = ruleSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise as regras da folha: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  if (parsed.data.branch_id && !canAccessBranch(auth.context, parsed.data.branch_id)) return fail("Filial fora do seu escopo.", 403);
  if (parsed.data.status === "homologated" && auth.context.role !== "master_admin") {
    return fail("Somente o administrador master pode homologar regras financeiras.", 403);
  }
  if (parsed.data.effective_until && parsed.data.effective_until < parsed.data.effective_from) {
    return fail("Vigência final inválida.", 400);
  }
  const { id, ...input } = parsed.data;
  const payload = {
    ...input,
    branch_id: input.branch_id || null,
    collective_agreement_id: input.collective_agreement_id || null,
    effective_until: input.effective_until || null,
    homologated_by: input.status === "homologated" ? auth.context.id : null,
    homologated_at: input.status === "homologated" ? new Date().toISOString() : null
  };
  if (input.status === "homologated" && method === "update") {
    let overlapQuery = auth.supabase
      .from("payroll_rule_sets")
      .select("id,name,version")
      .eq("status", "homologated")
      .lte("effective_from", input.effective_until || "9999-12-31")
      .or(`effective_until.is.null,effective_until.gte.${input.effective_from}`);
    overlapQuery = input.branch_id
      ? overlapQuery.eq("branch_id", input.branch_id)
      : overlapQuery.is("branch_id", null);
    if (id) overlapQuery = overlapQuery.neq("id", id);
    const { data: overlapping, error: overlapError } = await overlapQuery.limit(1);
    if (overlapError) return fail("Erro ao validar vigência da regra.", 500, overlapError.message);
    if (overlapping?.length) {
      return fail(`Já existe uma regra homologada sobreposta neste escopo: ${overlapping[0].name} v${overlapping[0].version}. Encerre a vigência anterior.`, 409);
    }
  }
  if (method === "insert") {
    const { data, error } = await auth.supabase.rpc("create_payroll_rule_version_v240", {
      administrator_uuid: auth.context.id,
      rule_record: { ...payload, change_reason: "Criação de nova versão por vigência" }
    });
    if (error) return fail("Erro ao criar regra.", 500, error.message);
    await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "create", entity: "payroll_rule_sets", entityId: data.id, newData: data });
    return ok({ ruleSet: data });
  }
  if (!id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("payroll_rule_sets").select("*").eq("id", id).maybeSingle();
  if (!oldData) return fail("Regra não encontrada.", 404);
  if (oldData.status === "homologated") {
    return fail("Regra homologada é imutável. Crie uma nova versão com nova vigência.", 409);
  }
  const { data, error } = await auth.supabase.from("payroll_rule_sets").update(payload).eq("id", id).select("*").single();
  if (error) return fail("Erro ao atualizar regra.", 500, error.message);
  await auth.supabase.from("payroll_rule_versions").upsert({
    rule_set_id: data.id,
    version: data.version,
    snapshot: data,
    change_reason: "Atualização da regra",
    created_by: auth.context.id
  }, { onConflict: "rule_set_id,version" });
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "update", entity: "payroll_rule_sets", entityId: data.id, oldData, newData: data });
  return ok({ ruleSet: data });
}

export async function POST(request: NextRequest) {
  return save(request, "insert");
}

export async function PUT(request: NextRequest) {
  return save(request, "update");
}
