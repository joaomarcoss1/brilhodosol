import { NextRequest } from "next/server";
import { dateKeyInTimezone, normalizeMoney } from "@/lib/calculations";
import { detectOvertimeCandidates } from "@/lib/services/overtime-engine";
import { fetchScheduleContext } from "@/lib/services/schedule-engine";
import { requireAdmin } from "@/lib/server/auth";
import { writeAuditLog } from "@/lib/server/audit";
import { fail, ok, readJson } from "@/lib/server/http";
import { getSystemSettings } from "@/lib/server/settings";
import { canAccessBranch, scopeByBranch } from "@/lib/server/branch-permissions";
import { requirePermission } from "@/lib/server/permissions";


export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request, ["master_admin", "rh_financeiro"]);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "payroll.view" });
  if (permissionError) return permissionError;
  const params = request.nextUrl.searchParams;
  let query = scopeByBranch(auth.supabase
    .from("overtime_reviews")
    .select("*, employees(full_name, role), branches:branches!overtime_reviews_branch_id_fkey(name)")
    .order("entry_date", { ascending: false })
    .limit(600), auth.context, "branch_id");
  if (params.get("status")) query = query.eq("status", params.get("status"));
  if (params.get("branchId")) {
    if (!canAccessBranch(auth.context, params.get("branchId"))) return fail("Você não tem acesso a esta filial.", 403);
    query = query.eq("branch_id", params.get("branchId"));
  }
  if (params.get("employeeId")) query = query.eq("employee_id", params.get("employeeId"));
  if (params.get("startDate")) query = query.gte("entry_date", params.get("startDate"));
  if (params.get("endDate")) query = query.lte("entry_date", params.get("endDate"));
  const { data, error } = await query;
  if (error) return fail("Erro ao listar horas extras.", 500, error.message);
  return ok({ reviews: data || [] });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request, ["master_admin", "rh_financeiro"]);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "overtime.review" });
  if (permissionError) return permissionError;
  const body = await readJson<any>(request);
  const startDate = body.startDate || new Date().toISOString().slice(0, 8) + "01";
  const endDate = body.endDate || dateKeyInTimezone();
  try {
    let employeesQuery = scopeByBranch(auth.supabase.from("employees").select("*, branches:branches!employees_branch_id_fkey(name)").eq("active", true), auth.context, "branch_id");
    if (body.branchId) {
      if (!canAccessBranch(auth.context, body.branchId)) return fail("Você não tem acesso a esta filial.", 403);
      employeesQuery = employeesQuery.eq("branch_id", body.branchId);
    }
    if (body.employeeId) employeesQuery = employeesQuery.eq("id", body.employeeId);
    const { data: employees, error: employeesError } = await employeesQuery;
    if (employeesError) throw new Error(employeesError.message);
    const employeeIds = (employees || []).map((employee: any) => employee.id);
    const branchIds = [...new Set((employees || []).map((employee: any) => employee.branch_id))];
    const { schedules, holidays } = await fetchScheduleContext({ supabase: auth.supabase, employeeIds, startDate, endDate });
    const [{ data: entries, error: entriesError }, { data: existing, error: existingError }, { data: ruleSets, error: rulesError }] = await Promise.all([
      auth.supabase.from("time_entries").select("*").in("employee_id", employeeIds).gte("entry_date", startDate).lte("entry_date", endDate),
      auth.supabase.from("overtime_reviews").select("employee_id,entry_date").in("employee_id", employeeIds).gte("entry_date", startDate).lte("entry_date", endDate),
      auth.supabase.from("payroll_rule_sets").select("*").eq("status", "homologated").lte("effective_from", endDate)
        .or(`effective_until.is.null,effective_until.gte.${startDate}`)
        .or(branchIds.length ? `branch_id.is.null,branch_id.in.(${branchIds.join(",")})` : "branch_id.is.null")
        .order("effective_from", { ascending: false })
    ]);
    if (entriesError) throw new Error(entriesError.message);
    if (existingError) throw new Error(existingError.message);
    if (rulesError) throw new Error(rulesError.message);
    const settings = await getSystemSettings(auth.supabase);
    const rows = (employees || []).flatMap((employee: any) => {
      const ruleSet = (ruleSets || []).find((rule: any) => rule.id === employee.payroll_rule_set_id)
        || (ruleSets || []).find((rule: any) => rule.branch_id === employee.branch_id)
        || (ruleSets || []).find((rule: any) => !rule.branch_id)
        || null;
      return detectOvertimeCandidates({
        employee,
        entries: (entries || []).filter((entry: any) => entry.employee_id === employee.id),
        schedules,
        holidays,
        settings,
        ruleSet
      });
    });
    const toInsert = rows.filter(
      (row: any) => !(existing || []).some((item: any) => item.employee_id === row.employee_id && item.entry_date === row.entry_date)
    );
    if (toInsert.length) {
      const { error } = await auth.supabase.from("overtime_reviews").insert(
        toInsert.map((row: any) => ({
          employee_id: row.employee_id,
          branch_id: row.branch_id,
          entry_date: row.entry_date,
          worked_minutes: row.worked_minutes,
          expected_minutes: row.expected_minutes,
          calculated_overtime_minutes: row.calculated_overtime_minutes,
          overtime_minutes: row.calculated_overtime_minutes,
          approved_overtime_minutes: row.approved_overtime_minutes,
          overtime_amount: row.estimated_amount,
          calculated_amount: row.estimated_amount,
          approved_amount: settings.auto_approve_overtime ? row.estimated_amount : null,
          category: row.category,
          multiplier: row.multiplier,
          rule_set_id: row.schedule_snapshot?.rule_set_id || null,
          rule_version: row.schedule_snapshot?.rule_version || null,
          schedule_snapshot: row.schedule_snapshot,
          status: settings.auto_approve_overtime ? "approved" : "pending"
        }))
      );
      if (error) throw new Error(error.message);
    }
    await writeAuditLog({
      supabase: auth.supabase,
      context: auth.context,
      action: "detect_overtime",
      entity: "overtime_reviews",
      newData: { startDate, endDate, created: toInsert.length }
    });
    return ok({ created: toInsert.length, detected: rows.length });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Erro ao detectar horas extras.", 500);
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAdmin(request, ["master_admin", "rh_financeiro"]);
  if ("error" in auth) return auth.error;
  const permissionError = await requirePermission({ ...auth, permission: "overtime.review" });
  if (permissionError) return permissionError;
  const body = await readJson<any>(request);
  if (!body.id || !["pending", "approved", "rejected", "adjusted"].includes(body.status)) {
    return fail("Informe revisão e status válido.", 400);
  }
  const { data: oldData, error: oldError } = await auth.supabase.from("overtime_reviews").select("*").eq("id", body.id).maybeSingle();
  if (oldError || !oldData) return fail("Revisão de hora extra não encontrada.", 404, oldError?.message);
  if (oldData.branch_id && !canAccessBranch(auth.context, oldData.branch_id)) return fail("Você não tem acesso a esta revisão.", 403);
  const approvedMinutes =
    body.status === "approved" || body.status === "adjusted"
      ? Number(body.approved_overtime_minutes ?? oldData.calculated_overtime_minutes ?? oldData.overtime_minutes ?? 0)
      : 0;
  const calculatedAmount = normalizeMoney(oldData.calculated_amount ?? oldData.overtime_amount ?? 0);
  const approvedAmount =
    body.status === "approved" || body.status === "adjusted"
      ? normalizeMoney(body.approved_amount ?? body.overtime_amount ?? oldData.approved_amount ?? calculatedAmount)
      : 0;
  const amountChanged = Math.abs(approvedAmount - calculatedAmount) > 0.01;
  const overrideReason = String(body.amount_override_reason || body.reviewed_observation || "").trim();
  if (amountChanged && overrideReason.length < 8) {
    return fail("Informe uma justificativa com pelo menos 8 caracteres para alterar o valor calculado.", 400);
  }
  const settings = await getSystemSettings(auth.supabase);
  const destination = ["pay", "bank", "split"].includes(body.destination)
    ? body.destination
    : oldData.destination || settings.default_overtime_destination || "pay";
  const payload = {
    status: body.status,
    approved_overtime_minutes: approvedMinutes,
    overtime_minutes: Number(body.overtime_minutes ?? oldData.overtime_minutes ?? 0),
    overtime_amount: normalizeMoney(body.overtime_amount ?? oldData.overtime_amount ?? 0),
    approved_amount: approvedAmount,
    calculated_amount: calculatedAmount,
    amount_override_reason: amountChanged ? overrideReason : null,
    category: body.category || oldData.category || "regular_overtime",
    multiplier: Number(body.multiplier ?? oldData.multiplier ?? settings.overtime_multiplier ?? 1.5),
    destination,
    admin_observation: body.admin_observation || body.reviewed_observation || null,
    reviewed_observation: body.reviewed_observation || body.admin_observation || null,
    reviewed_by: auth.context.userId,
    reviewed_at: new Date().toISOString()
  };
  const { data, error } = await auth.supabase.from("overtime_reviews").update(payload).eq("id", body.id).select("*").single();
  if (error) return fail("Erro ao revisar hora extra.", 500, error.message);
  const bankMinutes = ["approved", "adjusted"].includes(body.status) && ["bank", "split"].includes(destination)
    ? destination === "split" ? Math.floor(approvedMinutes / 2) : approvedMinutes
    : 0;
  let linkedMovementId: string | null = oldData.hour_bank_movement_id || null;
  let oldMovement: any = null;
  if (linkedMovementId) {
    const { data: movement, error: movementReadError } = await auth.supabase
      .from("hour_bank_movements")
      .select("id,minutes,source_key,approval_status")
      .eq("id", linkedMovementId)
      .maybeSingle();
    if (movementReadError) return fail("Não foi possível conferir o lançamento anterior do banco de horas.", 500, movementReadError.message);
    oldMovement = movement;
  }

  const previousAlreadyMatches = Boolean(
    oldMovement
    && Number(oldMovement.minutes) === bankMinutes
    && bankMinutes > 0
    && ["approved", "adjusted"].includes(body.status)
  );

  if (oldMovement && !previousAlreadyMatches && Number(oldMovement.minutes) !== 0) {
    const { error: reverseError } = await auth.supabase
      .from("hour_bank_movements")
      .insert({
        employee_id: oldData.employee_id,
        branch_id: oldData.branch_id,
        movement_date: oldData.entry_date,
        minutes: -Number(oldMovement.minutes),
        movement_type: "reversal",
        origin: "overtime_review_reversal",
        reason: `Estorno do crédito anterior após revisão para ${destination}/${body.status}`,
        approval_status: "approved",
        approved_by: auth.context.id,
        approved_at: new Date().toISOString(),
        source_key: `overtime-review:${oldData.id}:reversal:${oldMovement.id}`,
        reversal_of_id: oldMovement.id,
        metadata: { overtime_review_id: oldData.id, previous_movement_id: oldMovement.id },
        created_by: auth.context.id
      });
    if (reverseError && reverseError.code !== "23505") {
      return fail("A revisão foi atualizada, mas o crédito anterior não pôde ser estornado.", 500, reverseError.message);
    }
    linkedMovementId = null;
  }

  if (bankMinutes > 0 && !previousAlreadyMatches) {
    const expiresAt = new Date(`${oldData.entry_date}T12:00:00Z`);
    expiresAt.setUTCMonth(expiresAt.getUTCMonth() + Number(settings.hour_bank_expiration_months || 6));
    const sourceKey = `overtime-review:${oldData.id}:credit:${bankMinutes}:${destination}`;
    const { data: movement, error: movementError } = await auth.supabase
      .from("hour_bank_movements")
      .upsert({
        employee_id: oldData.employee_id,
        branch_id: oldData.branch_id,
        movement_date: oldData.entry_date,
        minutes: bankMinutes,
        movement_type: "overtime_credit",
        origin: "overtime_review",
        reason: "Hora extra aprovada para banco de horas",
        expires_on: expiresAt.toISOString().slice(0, 10),
        approval_status: "approved",
        approved_by: auth.context.id,
        approved_at: new Date().toISOString(),
        source_key: sourceKey,
        metadata: { overtime_review_id: oldData.id, destination, approved_minutes: approvedMinutes },
        created_by: auth.context.id
      }, { onConflict: "source_key", ignoreDuplicates: true })
      .select("id")
      .maybeSingle();
    if (movementError) return fail("A hora extra foi revisada, mas não foi possível sincronizar o banco de horas.", 500, movementError.message);
    if (movement?.id) linkedMovementId = movement.id;
    else {
      const { data: existingMovement } = await auth.supabase.from("hour_bank_movements").select("id").eq("source_key", sourceKey).maybeSingle();
      linkedMovementId = existingMovement?.id || null;
    }
  }
  const { error: linkError } = await auth.supabase
    .from("overtime_reviews")
    .update({ hour_bank_movement_id: bankMinutes > 0 ? linkedMovementId : null })
    .eq("id", body.id);
  if (linkError) return fail("A revisão foi salva, mas o vínculo do banco de horas não pôde ser atualizado.", 500, linkError.message);
  await writeAuditLog({
    supabase: auth.supabase,
    context: auth.context,
    action: `overtime_${body.status}`,
    entity: "overtime_reviews",
    entityId: data.id,
    oldData,
    newData: data
  });
  return ok({ review: data });
}
