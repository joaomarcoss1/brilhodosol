import { NextRequest } from "next/server";
import { actionLabels } from "@/lib/constants";
import { getNextActionsForJourney } from "@/lib/calculations";
import { loadClockContext } from "@/lib/server/clock-context";
import { getSupabaseAdmin } from "@/lib/server/db";
import { fail, ok, readJson } from "@/lib/server/http";
import { assertPin, getGenericPinErrorMessage, getPinBlockMessage, isPinTemporarilyBlocked, recordPinAttempt, verifyPin } from "@/lib/server/pin";

export async function POST(request: NextRequest) {
  try {
    const body = await readJson<{ employeeId?: string; pin?: string }>(request);
    const employeeId = body.employeeId;
    const pin = assertPin(body.pin);
    if (!employeeId) return fail("Selecione um funcionário.", 400);

    const supabase = getSupabaseAdmin();
    const { data: employee, error: employeeError } = await supabase
      .from("employees")
      .select("id, full_name, role, pin_hash, branch_id, work_days, expected_start_time, expected_end_time, expected_daily_minutes, expected_lunch_minutes, expected_lunch_start_time, expected_lunch_end_time, branches(id,name)")
      .eq("id", employeeId)
      .eq("active", true)
      .maybeSingle();

    if (employeeError) return fail("Erro ao validar funcionário.", 500, employeeError.message);
    if (!employee) return fail("Funcionário ativo não encontrado.", 404);
    if (await isPinTemporarilyBlocked({ supabase, employeeId: employee.id })) {
      return fail(getPinBlockMessage(), 429);
    }
    const validPin = await verifyPin(pin, employee.pin_hash);
    await recordPinAttempt({
      supabase,
      employeeId: employee.id,
      headers: request.headers,
      deviceInfo: request.headers.get("user-agent"),
      success: validPin,
      reason: validPin ? "clock_state" : "invalid_pin_state"
    });
    if (!validPin) return fail(getGenericPinErrorMessage(), 401);

    const context = await loadClockContext({
      supabase,
      employee: employee as any
    });
    const scheduledBranchId =
      context.journey.source === "schedule" &&
      context.journey.expected &&
      context.journey.schedule_id
        ? context.journey.branch_id
        : employee.branch_id;
    const homeBranch = employee.branches as any;
    let clockBranch = homeBranch?.id === scheduledBranchId ? homeBranch : null;
    if (!clockBranch) {
      const { data: resolvedBranch, error: branchError } = await supabase
        .from("branches")
        .select("id,name,active")
        .eq("id", scheduledBranchId)
        .maybeSingle();
      if (branchError) return fail("Erro ao identificar a filial da escala.", 500, branchError.message);
      clockBranch = resolvedBranch;
    }
    if (!clockBranch?.active && clockBranch?.active !== undefined) {
      return fail("A filial definida na escala está inativa. Procure o gerente.", 409);
    }

    const next = getNextActionsForJourney(context.entries || [], context.journey);
    return ok({
      employee: {
        id: employee.id,
        full_name: employee.full_name,
        role: employee.role,
        branch_id: employee.branch_id,
        branch_name: (employee.branches as any)?.name
      },
      today: context.today,
      workPeriodReference: context.workPeriodReference,
      entries: context.entries || [],
      next,
      nextLabel: next.recommended ? actionLabels[next.recommended] : "Dia finalizado",
      clockBranch: {
        id: scheduledBranchId,
        name: clockBranch?.name || "Filial da escala",
        source: context.journey.source,
        scheduleId: context.journey.schedule_id || null,
        automaticallySelected: scheduledBranchId !== employee.branch_id
      },
      journey: {
        source: context.journey.source,
        scheduleId: context.journey.schedule_id || null,
        branchId: context.journey.branch_id,
        expected: context.journey.expected,
        expectedStartTime: context.journey.expected_start_time,
        expectedEndTime: context.journey.expected_end_time
      }
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Erro inesperado.", 500);
  }
}
