import { NextRequest } from "next/server";
import { actionLabels } from "@/lib/constants";
import {
  calculateDistanceMeters,
  getNextActions,
  getNextActionsForJourney,
  isOutOfOrder,
  parseTimeToMinutes
} from "@/lib/calculations";
import { isApproximateLocationWithinBranch, mapClockPersistenceError, resolveClockBranch } from "@/lib/services/clock-registration";
import { computeEarlyLeaveFromJourney, computeLateFromJourney } from "@/lib/services/schedule-engine";
import { loadClockContext } from "@/lib/server/clock-context";
import { getSupabaseAdmin } from "@/lib/server/db";
import { fail, ok, readJson } from "@/lib/server/http";
import { assertPin, getGenericPinErrorMessage, getPinBlockMessage, isPinTemporarilyBlocked, recordPinAttempt, verifyPin } from "@/lib/server/pin";
import { getSystemSettings } from "@/lib/server/settings";
import type { TimeAction } from "@/types/domain";
import type { SupabaseClient } from "@supabase/supabase-js";

const actions = ["start_shift", "start_lunch", "end_lunch", "start_break", "end_break", "end_shift"];

const CLOCK_RATE_LIMIT_WINDOW_MS = 2 * 60 * 1000;
const CLOCK_RATE_LIMIT_MAX = 5;

function clientIp(request: NextRequest) {
  return (request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || "unknown").split(",")[0].trim();
}

async function checkClockRateLimit(supabase: SupabaseClient, request: NextRequest, employeeId: string) {
  const since = new Date(Date.now() - CLOCK_RATE_LIMIT_WINDOW_MS).toISOString();
  const { count, error } = await supabase
    .from("pin_attempt_logs")
    .select("id", { count: "exact", head: true })
    .eq("employee_id", employeeId)
    .eq("ip_address", clientIp(request))
    .in("reason", ["clock_register", "invalid_pin_register"])
    .gte("created_at", since);
  // Se a consulta de controle falhar, o ponto não pode ser recusado por isso:
  // o bloqueio por PIN incorreto continua ativo logo em seguida.
  if (error) {
    console.error("[clock-register] Falha ao consultar limite de tentativas", { message: error.message });
    return null;
  }
  if (Number(count || 0) >= CLOCK_RATE_LIMIT_MAX) {
    return fail("Muitas tentativas de registro. Aguarde alguns minutos e tente novamente.", 429);
  }
  return null;
}

function hhmm(time?: string | null) {
  return time ? String(time).slice(0, 5) : null;
}

function justificationMessage(params: {
  lateMinutes: number;
  earlyLeaveMinutes: number;
  lunchVariationMinutes: number;
  status: string;
  journey: { expected_start_time?: string | null; expected_end_time?: string | null; expected_lunch_start_time?: string | null; expected_lunch_end_time?: string | null; expected_lunch_minutes?: number | null };
}) {
  const { journey } = params;
  if (params.lateMinutes > 0) {
    return `Entrada ${params.lateMinutes} min depois do horário da escala (${hhmm(journey.expected_start_time) || "previsto"}). Escreva o motivo para registrar.`;
  }
  if (params.earlyLeaveMinutes > 0) {
    return `Saída ${params.earlyLeaveMinutes} min antes do horário da escala (${hhmm(journey.expected_end_time) || "previsto"}). Escreva o motivo para registrar.`;
  }
  const minutes = params.lunchVariationMinutes;
  switch (params.status) {
    case "lunch_early":
      return `Saída para o almoço ${minutes} min antes do previsto (${hhmm(journey.expected_lunch_start_time) || "escala"}). Escreva o motivo para registrar.`;
    case "lunch_late":
      return `Retorno do almoço ${minutes} min depois do previsto (${hhmm(journey.expected_lunch_end_time) || "escala"}). Escreva o motivo para registrar.`;
    case "lunch_long":
      return `Almoço ${minutes} min maior que o previsto (${journey.expected_lunch_minutes || 0} min). Escreva o motivo para registrar.`;
    case "break_early":
    case "break_late":
    case "break_long":
      return `Pausa fora do previsto na escala (${minutes} min). Escreva o motivo para registrar.`;
    default:
      return `Ocorrência de ${minutes} min em relação à escala. Escreva o motivo para registrar.`;
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await readJson<{
      employeeId?: string;
      branchId?: string;
      pin?: string;
      action?: TimeAction;
      latitude?: number;
      longitude?: number;
      justificationText?: string;
      deviceInfo?: string;
      gpsAccuracyMeters?: number;
      idempotencyKey?: string;
    }>(request);

    const employeeId = body.employeeId;
    const action = body.action;
    const pin = assertPin(body.pin);
    if (!employeeId) return fail("Selecione um funcionário.", 400);
    const supabase = getSupabaseAdmin();
    const rateLimitError = await checkClockRateLimit(supabase, request, employeeId);
    if (rateLimitError) return rateLimitError;
    if (!action || !actions.includes(action)) return fail("Ação de ponto inválida.", 400);
    if (!Number.isFinite(body.latitude) || !Number.isFinite(body.longitude)) {
      return fail("Não foi possível capturar sua localização. Ative o GPS e tente novamente.", 400);
    }

    const settings = await getSystemSettings(supabase);
    const { data: employee, error: employeeError } = await supabase
      .from("employees")
      .select("*, branches(*)")
      .eq("id", employeeId)
      .eq("active", true)
      .maybeSingle();

    if (employeeError) return fail("Erro ao validar funcionário.", 500, employeeError.message);
    if (!employee) return fail("Funcionário ativo não encontrado.", 404);
    if (await isPinTemporarilyBlocked({ supabase, employeeId: employee.id, maxFailures: 5 })) {
      return fail(getPinBlockMessage(), 429);
    }
    const validPin = await verifyPin(pin, employee.pin_hash);
    await recordPinAttempt({
      supabase,
      employeeId: employee.id,
      headers: request.headers,
      deviceInfo: request.headers.get("user-agent"),
      success: validPin,
      reason: validPin ? "clock_register" : "invalid_pin_register"
    });
    if (!validPin) return fail(getGenericPinErrorMessage(), 401);

    // Toda recusa depois do PIN validado fica registrada com um código, para o RH
    // conseguir ver no log por que um funcionário não conseguiu bater o ponto.
    const reject = async (code: string, message: string, status: number, details?: unknown) => {
      await recordPinAttempt({
        supabase,
        employeeId: employee.id,
        attemptedName: code,
        headers: request.headers,
        deviceInfo: request.headers.get("user-agent"),
        success: true,
        reason: "clock_rejected"
      });
      return fail(message, status, details, { code });
    };

    const context = await loadClockContext({
      supabase,
      employee: employee as any
    });
    const {
      today,
      timestamp,
      workPeriodReference,
      journey,
      registeredMinutesNow
    } = context;
    const branchDecision = resolveClockBranch({
      employeeBranchId: employee.branch_id,
      requestedBranchId: body.branchId,
      journey
    });
    const selectedBranchId = branchDecision.requiredBranchId;

    if (selectedBranchId !== employee.branch_id && !branchDecision.followsPublishedSchedule) {
      if (settings.allow_different_branch_with_authorization === false) {
        return reject("BRANCH_DIFFERENT_DISABLED", "Ponto em filial diferente está desativado nas configurações.", 403);
      }
      const { data: authorization, error: authError } = await supabase
        .from("employee_branch_authorizations")
        .select("id")
        .eq("employee_id", employee.id)
        .eq("branch_id", selectedBranchId)
        .eq("active", true)
        .lte("starts_on", today)
        .gte("ends_on", today)
        .limit(1)
        .maybeSingle();

      if (authError) return reject("BRANCH_AUTH_QUERY_FAILED", "Erro ao validar autorização temporária de filial.", 500, authError.message);
      if (!authorization) return reject("BRANCH_NOT_AUTHORIZED", "Você não está autorizado a bater ponto nesta filial hoje.", 403);
    }

    const { data: scheduledBranch, error: branchError } = await supabase
      .from("branches")
      .select("*")
      .eq("id", selectedBranchId)
      .eq("active", true)
      .maybeSingle();
    if (branchError) return reject("BRANCH_QUERY_FAILED", "Erro ao buscar a filial definida para o ponto.", 500, branchError.message);
    let branch = scheduledBranch;
    if (!branch?.active) return reject("BRANCH_INACTIVE", "Filial inativa ou não encontrada.", 404);

    if (branch.geofence_enabled === false) return reject("BRANCH_GEOFENCE_DISABLED", "Esta filial está sem geofence ativa. Peça ao RH para configurar a localização no mapa.", 409);
    if (!Number.isFinite(Number(branch.latitude)) || !Number.isFinite(Number(branch.longitude))) {
      return reject("BRANCH_WITHOUT_GPS", "Filial sem geolocalização configurada. Configure no mapa antes de permitir pontos.", 409);
    }
    if (settings.block_clock_without_confirmed_branch_gps !== false) {
      const branchGpsReady = Boolean((branch as any).gps_ready) || (branch as any).geolocation_status === "confirmed";
      if (!branchGpsReady) {
        return reject("BRANCH_GPS_NOT_CONFIRMED", "A localização desta filial ainda não foi confirmada pelo RH. Valide a unidade no painel Filiais antes de liberar o ponto.", 409);
      }
    }
    let distance = calculateDistanceMeters(Number(body.latitude), Number(body.longitude), Number(branch.latitude), Number(branch.longitude));
    let allowedRadius = Number(branch.allowed_radius_meters || settings.default_radius_meters || 900);
    let inside = distance <= allowedRadius;
    // Se a escala manda o funcionário para outra filial, mas ele está dentro do
    // raio da filial do próprio cadastro, o ponto é aceito na filial do cadastro
    // e enviado para revisão. Antes ele era recusado e ficava sem registro.
    let branchDivergesFromSchedule = false;
    if (!inside && branch.id !== employee.branch_id) {
      const { data: homeBranch } = await supabase
        .from("branches")
        .select("*")
        .eq("id", employee.branch_id)
        .eq("active", true)
        .maybeSingle();
      const homeHasGps =
        homeBranch &&
        homeBranch.geofence_enabled !== false &&
        Number.isFinite(Number(homeBranch.latitude)) &&
        Number.isFinite(Number(homeBranch.longitude)) &&
        (settings.block_clock_without_confirmed_branch_gps === false ||
          Boolean((homeBranch as any).gps_ready) ||
          (homeBranch as any).geolocation_status === "confirmed");
      if (homeHasGps) {
        const homeDistance = calculateDistanceMeters(Number(body.latitude), Number(body.longitude), Number(homeBranch.latitude), Number(homeBranch.longitude));
        const homeRadius = Number(homeBranch.allowed_radius_meters || settings.default_radius_meters || 900);
        if (homeDistance <= homeRadius) {
          branch = homeBranch;
          distance = homeDistance;
          allowedRadius = homeRadius;
          inside = true;
          branchDivergesFromSchedule = true;
        }
      }
    }
    const gpsAccuracy = Number.isFinite(Number(body.gpsAccuracyMeters)) ? Math.round(Number(body.gpsAccuracyMeters)) : null;
    const maxAccuracy = Number(settings.max_gps_accuracy_meters || 100);
    const poorAccuracy = Boolean(gpsAccuracy && gpsAccuracy > maxAccuracy);
    // Localização aproximada (computador sem GPS, "localização precisa" desligada,
    // posição por Wi-Fi/IP): se a margem de erro informada pelo aparelho alcança
    // o raio da filial, o ponto é aceito e vai para revisão do RH, conforme a
    // configuração "GPS impreciso → revisão". O limite evita aceitar posições de
    // outra cidade.
    const approximateLocation = isApproximateLocationWithinBranch({
      inside,
      distanceMeters: distance,
      accuracyMeters: gpsAccuracy,
      maxAccuracyMeters: maxAccuracy,
      radiusMeters: allowedRadius
    });
    const deviceInfo = body.deviceInfo || request.headers.get("user-agent") || "dispositivo não identificado";
    const weekday = new Date(`${workPeriodReference}T12:00:00Z`).getUTCDay();
    const [{ data: operationException, error: exceptionError }, { data: operationHours, error: operationHoursError }] = await Promise.all([
      supabase
        .from("branch_operating_exceptions")
        .select("is_closed,internal_open_time,internal_close_time,crosses_midnight")
        .eq("branch_id", branch.id)
        .eq("exception_date", workPeriodReference)
        .maybeSingle(),
      supabase
        .from("branch_operating_hours")
        .select("is_closed,internal_open_time,internal_close_time,crosses_midnight")
        .eq("branch_id", branch.id)
        .eq("weekday", weekday)
        .lte("effective_from", workPeriodReference)
        .or(`effective_until.is.null,effective_until.gte.${workPeriodReference}`)
        .order("effective_from", { ascending: false })
        .limit(1)
        .maybeSingle()
    ]);
    if (exceptionError || operationHoursError) return reject("BRANCH_HOURS_QUERY_FAILED", "Erro ao validar o horário operacional da filial.", 500, exceptionError?.message || operationHoursError?.message);
    const branchOperation = operationException || operationHours;
    if (action === "start_shift" && branchOperation?.is_closed) {
      return reject("BRANCH_CLOSED", "A filial está marcada como fechada nesta data. Solicite ao gestor uma correção de escala antes de iniciar a jornada.", 409);
    }
    const journeyStartMinutes = parseTimeToMinutes(journey.expected_start_time);
    const journeyEndMinutes = parseTimeToMinutes(journey.expected_end_time) + (journey.ends_next_day ? 24 * 60 : 0);
    const registeredJourneyMinutes = registeredMinutesNow +
      (journey.ends_next_day && registeredMinutesNow < journeyStartMinutes ? 24 * 60 : 0);
    const outsideClockWindow =
      journey.expected &&
      (
        registeredJourneyMinutes < journeyStartMinutes - Number(settings.clock_before_shift_minutes || 120) ||
        registeredJourneyMinutes > journeyEndMinutes + Number(settings.clock_after_shift_minutes || 120)
      );
    let outsideBranchOperation = false;
    if (branchOperation && !branchOperation.is_closed && branchOperation.internal_open_time && branchOperation.internal_close_time) {
      const operationStart = parseTimeToMinutes(branchOperation.internal_open_time);
      const operationEnd = parseTimeToMinutes(branchOperation.internal_close_time) + (branchOperation.crosses_midnight ? 24 * 60 : 0);
      const operationRegistered = registeredMinutesNow + (branchOperation.crosses_midnight && registeredMinutesNow < operationStart ? 24 * 60 : 0);
      outsideBranchOperation = operationRegistered < operationStart || operationRegistered > operationEnd;
    }
    if (outsideClockWindow && settings.clock_outside_window_policy === "block") {
      return reject("OUTSIDE_CLOCK_WINDOW", "O registro está fora da janela autorizada para esta jornada. Procure o gerente para solicitar uma exceção.", 403);
    }

    const todayEntries = context.entries;

    const normalizedIdempotencyKey = body.idempotencyKey && /^[a-zA-Z0-9:_-]{12,120}$/.test(body.idempotencyKey) ? body.idempotencyKey : null;
    if (normalizedIdempotencyKey) {
      const { data: repeatedEntry, error: repeatedError } = await supabase
        .from("time_entries")
        .select("*")
        .eq("idempotency_key", normalizedIdempotencyKey)
        .maybeSingle();
      if (repeatedError) return reject("IDEMPOTENCY_QUERY_FAILED", "Erro ao verificar tentativa de ponto.", 500, repeatedError.message);
      if (repeatedEntry) {
        return ok({
          entry: repeatedEntry,
          confirmation: "Este ponto já havia sido recebido. Mantivemos o primeiro registro para evitar duplicidade.",
          distanceMeters: repeatedEntry.distance_meters,
          radiusMeters: repeatedEntry.validation_radius_meters,
          accuracyMeters: repeatedEntry.gps_accuracy_meters,
          insideAllowedRadius: repeatedEntry.inside_allowed_radius,
          status: repeatedEntry.status,
          next: getNextActionsForJourney(todayEntries || [], journey)
        });
      }
    }

    const repeatedBreakAction = action === "start_break" || action === "end_break";
    const duplicatedAction = !repeatedBreakAction && (todayEntries || []).find((entry: any) => entry.action === action && ["valid", "pending_review", "adjusted"].includes(entry.status));
    if (duplicatedAction) {
      return reject("ALREADY_REGISTERED", "Este ponto já foi registrado hoje.", 409);
    }
    const completedBreaks = (todayEntries || []).filter((entry: any) => entry.action === "end_break" && ["valid", "pending_review", "adjusted"].includes(entry.status)).length;
    const plannedAdditionalBreaks = journey.schedule_breaks.filter((item) => item.break_type !== "main_meal").length;
    const maximumAdditionalBreaks = plannedAdditionalBreaks || 1;
    if (action === "start_break" && completedBreaks >= maximumAdditionalBreaks) {
      return reject("BREAKS_EXHAUSTED", "Todos os intervalos adicionais previstos para esta jornada já foram registrados.", 409);
    }
    const breakSequence = action === "start_break" || action === "end_break" ? completedBreaks + 1 : null;

    const baseEntry = {
      employee_id: employee.id,
      branch_id: branch.id,
      action,
      entry_timestamp: timestamp,
      entry_date: workPeriodReference,
      work_period_reference: workPeriodReference,
      latitude: body.latitude,
      longitude: body.longitude,
      distance_meters: distance,
      inside_allowed_radius: inside,
      device_info: deviceInfo,
      idempotency_key: normalizedIdempotencyKey,
      gps_diagnostic_snapshot: {
        branch_id: branch.id,
        branch_name: branch.name,
        branch_latitude: Number(branch.latitude),
        branch_longitude: Number(branch.longitude),
        radius_meters: allowedRadius,
        distance_meters: distance,
        gps_accuracy_meters: gpsAccuracy,
        inside_allowed_radius: inside,
        max_accuracy_meters: maxAccuracy,
        gps_ready: Boolean((branch as any).gps_ready) || (branch as any).geolocation_status === "confirmed"
      },
      ip_address: request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || null,
      gps_accuracy_meters: gpsAccuracy,
      validation_branch_id: branch.id,
      validation_branch_latitude: Number(branch.latitude),
      validation_branch_longitude: Number(branch.longitude),
      validation_radius_meters: allowedRadius,
      validation_notes: poorAccuracy ? `Precisão GPS acima do limite configurado (${gpsAccuracy}m > ${maxAccuracy}m).` : null,
      expected_start_time: journey.expected_start_time,
      expected_end_time: journey.expected_end_time,
      expected_daily_minutes: journey.expected_daily_minutes,
      expected_lunch_minutes: journey.expected_lunch_minutes,
      expected_lunch_start_time: journey.expected_lunch_start_time || null,
      expected_lunch_end_time: journey.expected_lunch_end_time || null,
      applied_schedule_id: journey.schedule_id || null,
      schedule_snapshot: {
        schedule_id: journey.schedule_id || null,
        source: journey.source,
        branch_id: journey.branch_id,
        work_period_reference: workPeriodReference,
        expected: journey.expected,
        expected_start_time: journey.expected_start_time,
        expected_end_time: journey.expected_end_time,
        expected_daily_minutes: journey.expected_daily_minutes,
        expected_lunch_minutes: journey.expected_lunch_minutes,
        expected_lunch_start_time: journey.expected_lunch_start_time || null,
        expected_lunch_end_time: journey.expected_lunch_end_time || null,
        ends_next_day: journey.ends_next_day,
        entry_tolerance_minutes: journey.entry_tolerance_minutes ?? null,
        exit_tolerance_minutes: journey.exit_tolerance_minutes ?? null,
        overtime_allowed: journey.overtime_allowed ?? null,
        breaks: journey.schedule_breaks
      },
      break_sequence: breakSequence
    };

    if (poorAccuracy && settings.block_poor_gps_accuracy === true) {
      await supabase.from("time_entries").insert({
        ...baseEntry,
        status: "blocked",
        occurrence_review_status: "rejected",
        review_flags: ["gps_impreciso", "poor_gps_accuracy"],
        schedule_compliance_status: "blocked"
      });
      return reject("GPS_POOR_ACCURACY", `A precisão do GPS está acima do limite permitido (${gpsAccuracy}m > ${maxAccuracy}m). Ative alta precisão e tente novamente.`, 403);
    }

    if (!inside && !approximateLocation && !settings.allow_outside_radius_review) {
      await supabase.from("time_entries").insert({
        ...baseEntry,
        status: "blocked",
        occurrence_review_status: "rejected",
        review_flags: ["ponto_fora_do_raio", "outside_radius"],
        schedule_compliance_status: "blocked"
      });
      return reject("OUTSIDE_RADIUS", `Você está a ${distance}m da filial ${branch.name}. O raio permitido é ${allowedRadius}m.`, 403);
    }

    if (isOutOfOrder(action, todayEntries || [])) {
      await supabase.from("time_entries").insert({
        ...baseEntry,
        status: "blocked",
        occurrence_review_status: "rejected",
        review_flags: ["ponto_fora_de_ordem"],
        schedule_compliance_status: "blocked"
      });
      const next = getNextActions(todayEntries || []);
      return reject(
        "OUT_OF_ORDER",
        next.recommended
          ? `Ação fora de ordem. Próximo ponto esperado: ${actionLabels[next.recommended]}.`
          : "O expediente de hoje já foi encerrado.",
        409
      );
    }

    let lateMinutes = 0;
    let earlyLeaveMinutes = 0;
    const reviewFlags: string[] = inside
      ? []
      : approximateLocation
        ? ["localizacao_aproximada"]
        : ["ponto_fora_do_raio", "outside_radius"];
    if (poorAccuracy) reviewFlags.push("gps_impreciso", "poor_gps_accuracy");
    if (outsideClockWindow) reviewFlags.push("fora_da_janela_da_escala");
    if (outsideBranchOperation) reviewFlags.push("fora_horario_operacional_filial");
    if (branchDivergesFromSchedule) reviewFlags.push("filial_divergente_da_escala");
    const registeredMinutes = registeredMinutesNow;
    if (action === "start_shift") {
      lateMinutes = computeLateFromJourney(journey, registeredMinutes, Number(journey.entry_tolerance_minutes ?? settings.late_tolerance_minutes ?? 15));
      if (lateMinutes > 0) reviewFlags.push("atraso_com_justificativa");
    }
    if (action === "end_shift") {
      earlyLeaveMinutes = computeEarlyLeaveFromJourney(journey, registeredMinutes, Number(journey.exit_tolerance_minutes ?? settings.early_leave_tolerance_minutes ?? 15));
      if (earlyLeaveMinutes > 0) reviewFlags.push("saida_antecipada_com_justificativa");
    }

    let lunchVariationMinutes = 0;
    let scheduleComplianceStatus: "not_evaluated" | "ok" | "late" | "early_leave" | "lunch_early" | "lunch_late" | "lunch_long" | "break_early" | "break_late" | "break_long" | "journey_incomplete" = "not_evaluated";
    const lunchTolerance = Number(settings.lunch_tolerance_minutes || settings.late_tolerance_minutes || 15);
    if (action === "start_shift" && lateMinutes > 0) scheduleComplianceStatus = "late";
    if (action === "end_shift" && earlyLeaveMinutes > 0) scheduleComplianceStatus = "early_leave";
    if (action === "start_lunch" && journey.expected_lunch_start_time) {
      const expectedLunchStart = parseTimeToMinutes(journey.expected_lunch_start_time);
      const earlyLunch = expectedLunchStart - registeredMinutes;
      if (earlyLunch > lunchTolerance) {
        lunchVariationMinutes = earlyLunch;
        scheduleComplianceStatus = "lunch_early";
        reviewFlags.push("saida_almoco_antecipada");
      }
    }
    if (action === "end_lunch" && journey.expected_lunch_end_time) {
      const expectedLunchEnd = parseTimeToMinutes(journey.expected_lunch_end_time);
      const lateLunchReturn = registeredMinutes - expectedLunchEnd;
      if (lateLunchReturn > lunchTolerance) {
        lunchVariationMinutes = lateLunchReturn;
        scheduleComplianceStatus = "lunch_late";
        reviewFlags.push("retorno_almoco_atrasado");
      }
      const lunchStart = (todayEntries || []).find((entry: any) => entry.action === "start_lunch" && ["valid", "pending_review", "adjusted"].includes(entry.status));
      if (lunchStart?.entry_timestamp && journey.expected_lunch_minutes) {
        const lunchDuration = Math.max(0, Math.round(
          (new Date(timestamp).getTime() - new Date(lunchStart.entry_timestamp).getTime()) / 60000
        ));
        const lunchOver = lunchDuration - Number(journey.expected_lunch_minutes || 0);
        if (lunchOver > lunchTolerance) {
          lunchVariationMinutes = Math.max(lunchVariationMinutes, lunchOver);
          scheduleComplianceStatus = "lunch_long";
          reviewFlags.push("intervalo_maior_que_previsto");
        }
      }
    }
    const plannedBreak = breakSequence
      ? journey.schedule_breaks
          .filter((item) => item.break_type !== "main_meal")
          .find((item) => Number(item.sequence || 0) === breakSequence)
      : null;
    if (action === "start_break" && plannedBreak) {
      const expectedStart = plannedBreak.expected_start_time
        ? parseTimeToMinutes(plannedBreak.expected_start_time)
        : plannedBreak.flexible_start_from
          ? parseTimeToMinutes(plannedBreak.flexible_start_from)
          : null;
      const latestStart = plannedBreak.flexible_start_until
        ? parseTimeToMinutes(plannedBreak.flexible_start_until)
        : expectedStart;
      if (expectedStart !== null && expectedStart - registeredMinutes > lunchTolerance) {
        lunchVariationMinutes = expectedStart - registeredMinutes;
        scheduleComplianceStatus = "break_early";
        reviewFlags.push("pausa_adicional_antecipada");
      } else if (latestStart !== null && registeredMinutes - latestStart > lunchTolerance) {
        lunchVariationMinutes = registeredMinutes - latestStart;
        scheduleComplianceStatus = "break_late";
        reviewFlags.push("pausa_adicional_atrasada");
      }
    }
    if (action === "end_break" && plannedBreak) {
      const breakStart = [...(todayEntries || [])].reverse().find((entry: any) =>
        entry.action === "start_break" &&
        Number(entry.break_sequence || 0) === breakSequence &&
        ["valid", "pending_review", "adjusted"].includes(entry.status)
      );
      if (breakStart?.entry_timestamp) {
        const duration = Math.max(0, Math.round((new Date(timestamp).getTime() - new Date(breakStart.entry_timestamp).getTime()) / 60000));
        const excess = duration - Number(plannedBreak.expected_minutes || 0);
        if (excess > lunchTolerance) {
          lunchVariationMinutes = excess;
          scheduleComplianceStatus = "break_long";
          reviewFlags.push("pausa_adicional_maior_que_previsto");
        }
      }
    }
    if (scheduleComplianceStatus === "not_evaluated") scheduleComplianceStatus = reviewFlags.length ? "ok" : "ok";

    const needsJustification = lateMinutes > 0 || earlyLeaveMinutes > 0 || ["lunch_early", "lunch_late", "lunch_long", "break_early", "break_late", "break_long"].includes(scheduleComplianceStatus);
    const needsReview =
      needsJustification ||
      !inside ||
      (poorAccuracy && Boolean(settings.require_review_on_poor_gps_accuracy)) ||
      (outsideClockWindow && settings.clock_outside_window_policy === "review") ||
      outsideBranchOperation ||
      branchDivergesFromSchedule;
    if (needsJustification && !body.justificationText?.trim()) {
      return ok(
        {
          requiresJustification: true,
          reason: lateMinutes > 0 ? "late" : earlyLeaveMinutes > 0 ? "early_leave" : scheduleComplianceStatus,
          lateMinutes,
          earlyLeaveMinutes,
          lunchVariationMinutes,
          message: justificationMessage({
            lateMinutes,
            earlyLeaveMinutes,
            lunchVariationMinutes,
            status: scheduleComplianceStatus,
            journey
          })
        },
        { status: 202 }
      );
    }

    const finalEntryRecord = {
        ...baseEntry,
        late_minutes: lateMinutes,
        early_leave_minutes: earlyLeaveMinutes,
        lunch_variation_minutes: lunchVariationMinutes,
        schedule_compliance_status: scheduleComplianceStatus,
        required_justification: needsJustification,
        justification_text: body.justificationText?.trim() || null,
        status: needsReview ? "pending_review" : "valid",
        occurrence_review_status: needsReview ? "pending_review" : "approved",
        review_flags: reviewFlags
      };
    const { data: registration, error: insertError } = await supabase.rpc("register_time_entry_v242", {
      entry_record: finalEntryRecord
    });

    if (insertError) {
      const mappedError = mapClockPersistenceError(insertError);
      console.error("[clock-register] Falha transacional", {
        code: insertError.code,
        message: insertError.message,
        employeeId: employee.id,
        branchId: branch.id,
        scheduleId: journey.schedule_id || null,
        action
      });
      return reject(mappedError.code, mappedError.message, mappedError.status, insertError.message);
    }
    const entryId = registration?.entry_id;
    const { data: entry, error: reloadError } = await supabase
      .from("time_entries")
      .select("*")
      .eq("id", entryId)
      .single();
    if (reloadError || !entry) return fail("O ponto foi recebido, mas não pôde ser recarregado.", 500, reloadError?.message);

    const { data: refreshedEntries } = await supabase
      .from("time_entries")
      .select("*")
      .eq("employee_id", employee.id)
      .eq("entry_date", workPeriodReference)
      .order("entry_timestamp", { ascending: true });

    return ok({
      entry,
      confirmation: registration?.repeated
        ? "Este ponto já havia sido recebido. Mantivemos o primeiro registro."
        : !inside ? `${actionLabels[action]} registrado e enviado para revisão.` : `${actionLabels[action]} registrado com sucesso.`,
      distanceMeters: distance,
      radiusMeters: allowedRadius,
      accuracyMeters: gpsAccuracy,
      insideAllowedRadius: inside,
      approximateLocation,
      status: entry.status,
      next: getNextActionsForJourney(refreshedEntries || [], journey),
      branch: {
        id: branch.id,
        name: branch.name,
        selectedFromSchedule: branchDecision.followsPublishedSchedule,
        automaticallyAdjusted: branchDecision.branchChangedBySchedule
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro inesperado.";
    if (/PIN válido|Corpo JSON inválido/i.test(message)) return fail(message, 400);
    console.error("[clock-register] Falha inesperada", { message });
    return fail(
      "O serviço de ponto encontrou uma instabilidade antes de concluir o registro. Tente novamente; se persistir, informe o gerente.",
      500,
      message,
      { code: "CLOCK_UNEXPECTED_FAILURE" }
    );
  }
}
