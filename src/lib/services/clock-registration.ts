import type { ExpectedJourney } from "@/lib/services/schedule-engine";

export type ClockBranchDecision = {
  requestedBranchId: string;
  requiredBranchId: string;
  followsPublishedSchedule: boolean;
  branchChangedBySchedule: boolean;
};

export function resolveClockBranch(params: {
  employeeBranchId: string;
  requestedBranchId?: string | null;
  journey: Pick<ExpectedJourney, "source" | "branch_id" | "schedule_id" | "expected">;
}): ClockBranchDecision {
  const requestedBranchId = params.requestedBranchId || params.employeeBranchId;
  const followsPublishedSchedule = Boolean(
    params.journey.source === "schedule" &&
    params.journey.schedule_id &&
    params.journey.expected &&
    params.journey.branch_id
  );
  const requiredBranchId = followsPublishedSchedule
    ? params.journey.branch_id
    : requestedBranchId;

  return {
    requestedBranchId,
    requiredBranchId,
    followsPublishedSchedule,
    branchChangedBySchedule: requiredBranchId !== requestedBranchId
  };
}

export type ClockPersistenceError = {
  status: number;
  code: string;
  message: string;
};

export function mapClockPersistenceError(error: { code?: string | null; message?: string | null }): ClockPersistenceError {
  const code = String(error.code || "");
  const message = String(error.message || "");

  if (code === "23505" || /já existe|idempotência|fora de ordem/i.test(message)) {
    return {
      status: 409,
      code: "CLOCK_ALREADY_REGISTERED",
      message: /fora de ordem/i.test(message)
        ? "Esse tipo de ponto não é o próximo esperado para a jornada."
        : "Este ponto já foi registrado hoje."
    };
  }
  if (/sem autorização para esta filial/i.test(message)) {
    return {
      status: 409,
      code: "CLOCK_BRANCH_NOT_AUTHORIZED",
      message: "A filial da escala ainda não está autorizada para este funcionário. Revise e publique novamente a escala."
    };
  }
  if (/data do ponto não corresponde/i.test(message)) {
    return {
      status: 409,
      code: "CLOCK_DATE_MISMATCH",
      message: "O horário do aparelho não corresponde à data da jornada. Ative data e hora automáticas e tente novamente."
    };
  }
  if (/folha|competência.*fechad/i.test(message)) {
    return {
      status: 409,
      code: "CLOCK_PERIOD_CLOSED",
      message: "A competência correspondente está fechada. O gerente deve reabrir o período ou lançar um ajuste."
    };
  }
  if (["PGRST202", "42883"].includes(code) || /register_time_entry_v242|function .* does not exist|schema cache/i.test(message)) {
    return {
      status: 503,
      code: "CLOCK_DATABASE_UPDATE_REQUIRED",
      message: "O banco ainda não recebeu a atualização do registro de ponto. Aplique a migration 030 e tente novamente."
    };
  }
  if (["42703", "42P01", "PGRST204"].includes(code) || /column .* does not exist|relation .* does not exist/i.test(message)) {
    return {
      status: 503,
      code: "CLOCK_DATABASE_SCHEMA_OUTDATED",
      message: "A estrutura do banco está desatualizada para esta versão. Confira as migrations pendentes."
    };
  }
  if (code === "23502" || /null value in column/i.test(message)) {
    return {
      status: 409,
      code: "CLOCK_REQUIRED_DATA_MISSING",
      message: "Há uma informação obrigatória ausente no cadastro ou na escala. Peça ao gerente para revisar o funcionário."
    };
  }
  if (code === "23514" || /violates check constraint/i.test(message)) {
    return {
      status: 409,
      code: "CLOCK_INVALID_DATA",
      message: "A escala contém uma configuração incompatível com o registro de ponto. Peça ao gerente para revisá-la."
    };
  }

  return {
    status: 500,
    code: "CLOCK_PERSISTENCE_FAILED",
    message: "O servidor não conseguiu concluir o registro. Nenhum ponto duplicado foi criado; tente novamente em alguns instantes."
  };
}

export const APPROXIMATE_LOCATION_MAX_UNCERTAINTY_METERS = 3000;

/**
 * Localização imprecisa (computador sem GPS, "localização precisa" desligada,
 * posição por Wi-Fi/IP) cuja margem de erro alcança o raio da filial.
 * Nesses casos o ponto é aceito em revisão do RH em vez de bloqueado.
 * A margem considerada é limitada a 3 km para não aceitar outra cidade.
 */
export function isApproximateLocationWithinBranch(params: {
  inside: boolean;
  distanceMeters: number;
  accuracyMeters: number | null;
  maxAccuracyMeters: number;
  radiusMeters: number;
}) {
  if (params.inside || !params.accuracyMeters) return false;
  if (params.accuracyMeters <= params.maxAccuracyMeters) return false;
  const uncertainty = Math.min(params.accuracyMeters, APPROXIMATE_LOCATION_MAX_UNCERTAINTY_METERS);
  return params.distanceMeters - uncertainty <= params.radiusMeters;
}
