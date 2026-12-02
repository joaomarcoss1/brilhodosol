import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/permissions";
import { canAccessBranch } from "@/lib/server/branch-permissions";

const schema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(2).max(30),
  name: z.string().trim().min(2).max(100),
  event_type: z.enum(["earning", "discount", "informational"]),
  calculation_type: z.enum(["fixed", "percentage", "quantity", "manual"]),
  percentage: z.coerce.number().min(0).max(1000).nullable().optional(),
  fixed_value: z.coerce.number().min(0).max(100000000).nullable().optional(),
  branch_id: z.preprocess((value) => value === "" ? null : value, z.string().uuid().nullable()).optional(),
  incidence_inss: z.coerce.boolean().default(false),
  incidence_irrf: z.coerce.boolean().default(false),
  incidence_fgts: z.coerce.boolean().default(false),
  esocial_nature_code: z.string().trim().max(20).nullable().optional(),
  effective_from: z.string().date().optional(),
  effective_until: z.string().date().nullable().optional(),
  homologation_status: z.enum(["draft", "homologated", "inactive"]).default("draft"),
  taxable: z.coerce.boolean().default(false),
  active: z.coerce.boolean().default(true)
}).strict();

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.view" });
  if (permissionError) return permissionError;
  let query = auth.supabase.from("payroll_events").select("*").order("active", { ascending: false }).order("code");
  if (request.nextUrl.searchParams.get("status") === "active") query = query.eq("active", true);
  const { data, error } = await query;
  if (error) return fail("Erro ao listar eventos gerenciais.", 500, error.message);
  return ok({ payrollEvents: data || [] });
}

async function save(request: NextRequest, method: "insert" | "update") {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.calculate" });
  if (permissionError) return permissionError;
  const parsed = schema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise os dados do evento: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  if (parsed.data.branch_id && !canAccessBranch(auth.context, parsed.data.branch_id)) return fail("Filial fora do seu escopo.", 403);
  if (parsed.data.homologation_status === "homologated" && auth.context.role !== "master_admin") {
    return fail("Somente o administrador master pode homologar uma rubrica.", 403);
  }
  if (parsed.data.effective_until && parsed.data.effective_from && parsed.data.effective_until < parsed.data.effective_from) {
    return fail("A vigência final não pode ser anterior à inicial.", 400);
  }
  const payload = {
    code: parsed.data.code.toUpperCase().replace(/\s+/g, "_"),
    name: parsed.data.name,
    event_type: parsed.data.event_type,
    calculation_type: parsed.data.calculation_type,
    percentage: parsed.data.percentage ?? null,
    fixed_value: parsed.data.fixed_value ?? null,
    branch_id: parsed.data.branch_id || null,
    incidence_inss: parsed.data.incidence_inss,
    incidence_irrf: parsed.data.incidence_irrf,
    incidence_fgts: parsed.data.incidence_fgts,
    esocial_nature_code: parsed.data.esocial_nature_code || null,
    effective_from: parsed.data.effective_from,
    effective_until: parsed.data.effective_until || null,
    homologation_status: parsed.data.homologation_status,
    taxable: parsed.data.taxable,
    active: parsed.data.active
  };
  if (method === "insert") {
    const { data, error } = await auth.supabase.from("payroll_events").insert({ ...payload, created_by: auth.context.id }).select("*").single();
    if (error) return fail("Erro ao criar evento gerencial.", 500, error.message);
    await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "create", entity: "payroll_events", entityId: data.id, newData: data });
    return ok({ payrollEvent: data });
  }
  if (!parsed.data.id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("payroll_events").select("*").eq("id", parsed.data.id).maybeSingle();
  if (!oldData) return fail("Evento não encontrado.", 404);
  const { data, error } = await auth.supabase.from("payroll_events").update(payload).eq("id", parsed.data.id).select("*").single();
  if (error) return fail("Erro ao atualizar evento gerencial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "update", entity: "payroll_events", entityId: parsed.data.id, oldData, newData: data });
  return ok({ payrollEvent: data });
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
  const permissionError = await requirePermission({ ...auth, permission: "payroll.calculate" });
  if (permissionError) return permissionError;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return fail("ID obrigatório.", 400);
  const { data: oldData } = await auth.supabase.from("payroll_events").select("*").eq("id", id).maybeSingle();
  if (!oldData) return fail("Evento não encontrado.", 404);
  const { data, error } = await auth.supabase.from("payroll_events").update({ active: false }).eq("id", id).select("*").single();
  if (error) return fail("Erro ao desativar evento gerencial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "deactivate", entity: "payroll_events", entityId: id, oldData, newData: data });
  return ok({ payrollEvent: data });
}
