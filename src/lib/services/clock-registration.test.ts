import { describe, expect, it } from "vitest";
import { mapClockPersistenceError, resolveClockBranch } from "@/lib/services/clock-registration";

describe("clock registration", () => {
  it("usa a filial da escala publicada quando ela difere da lotação fixa", () => {
    const decision = resolveClockBranch({
      employeeBranchId: "matriz",
      requestedBranchId: "matriz",
      journey: {
        source: "schedule",
        branch_id: "vila-bine",
        schedule_id: "schedule-1",
        expected: true
      }
    });

    expect(decision.requiredBranchId).toBe("vila-bine");
    expect(decision.followsPublishedSchedule).toBe(true);
    expect(decision.branchChangedBySchedule).toBe(true);
  });

  it("mantém a filial selecionada quando não existe escala publicada aplicável", () => {
    const decision = resolveClockBranch({
      employeeBranchId: "vila-bine",
      requestedBranchId: "vila-bine",
      journey: {
        source: "employee_default",
        branch_id: "vila-bine",
        expected: true
      }
    });

    expect(decision.requiredBranchId).toBe("vila-bine");
    expect(decision.followsPublishedSchedule).toBe(false);
  });

  it("traduz falha de migration ausente sem mostrar erro genérico", () => {
    expect(mapClockPersistenceError({
      code: "PGRST202",
      message: "Could not find the function public.register_time_entry_v242"
    })).toEqual({
      status: 503,
      code: "CLOCK_DATABASE_UPDATE_REQUIRED",
      message: "O banco ainda não recebeu a atualização do registro de ponto. Aplique a migration 030 e tente novamente."
    });
  });

  it("traduz restrição nula para revisão do cadastro", () => {
    const result = mapClockPersistenceError({
      code: "23502",
      message: "null value in column expected_start_time violates not-null constraint"
    });
    expect(result.code).toBe("CLOCK_REQUIRED_DATA_MISSING");
    expect(result.status).toBe(409);
  });
});

import { isApproximateLocationWithinBranch } from "@/lib/services/clock-registration";

describe("localização aproximada", () => {
  const base = { inside: false, maxAccuracyMeters: 120, radiusMeters: 900 };
  it("aceita para revisão o computador da loja (1318 m, precisão 50 km)", () => {
    expect(isApproximateLocationWithinBranch({ ...base, distanceMeters: 1318, accuracyMeters: 50000 })).toBe(true);
  });
  it("não aceita GPS preciso fora do raio", () => {
    expect(isApproximateLocationWithinBranch({ ...base, distanceMeters: 1318, accuracyMeters: 20 })).toBe(false);
  });
  it("não aceita posição de outra cidade mesmo com precisão ruim", () => {
    expect(isApproximateLocationWithinBranch({ ...base, distanceMeters: 25000, accuracyMeters: 50000 })).toBe(false);
  });
  it("ignora quando já está dentro do raio", () => {
    expect(isApproximateLocationWithinBranch({ ...base, inside: true, distanceMeters: 10, accuracyMeters: 50000 })).toBe(false);
  });
});
