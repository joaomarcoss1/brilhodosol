import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { writeAuditLog } from "@/lib/server/audit";
import { assertCanAccessBranch } from "@/lib/server/branch-permissions";
import { fail, ok, readJson } from "@/lib/server/http";

const adjustmentSchema = z.object({
  id: z.string().uuid(),
  adjustment_amount: z.coerce.number().finite().min(-1_000_000).max(1_000_000).refine((value) => Math.abs(value) >= 0.01, "O ajuste deve ser diferente de zero."),
  adjustment_reason: z.string().trim().min(12, "Informe uma justificativa com pelo menos 12 caracteres.").max(1000),
  notes: z.string().trim().max(2000).optional().default("")
}).strict();

export async function PATCH(request: NextRequest) {
  const auth = await requireAdmin(request, ["master_admin", "rh_financeiro"]);
  if ("error" in auth) return auth.error;
  const parsed = adjustmentSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(`Revise os dados do ajuste: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`, 400);
  const body = parsed.data;

  const { data: oldData, error: oldError } = await auth.supabase
    .from("payroll_items")
    .select("*, payroll_periods(status,title)")
    .eq("id", body.id)
    .maybeSingle();
  if (oldError || !oldData) return fail("Item de folha não encontrado.", 404, oldError?.message);
  const branchCheck = assertCanAccessBranch(auth.context, oldData.branch_id);
  if (branchCheck) return branchCheck;

  const { data, error } = await auth.supabase.rpc("apply_payroll_adjustment_v240", {
    payroll_item_uuid: body.id,
    administrator_uuid: auth.context.id,
    adjustment_amount: body.adjustment_amount,
    adjustment_reason: body.adjustment_reason,
    adjustment_notes: body.notes || null
  });
  if (error) return fail("Erro ao aplicar ajuste financeiro.", 409, error.message);

  await writeAuditLog({
    supabase: auth.supabase,
    context: auth.context,
    action: "manual_payroll_rubric_adjustment",
    entity: "payroll_items",
    entityId: body.id,
    oldData,
    newData: { item: data, amount: body.adjustment_amount, reason: body.adjustment_reason }
  });
  return ok({ item: data });
}
