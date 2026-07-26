import { describe, expect, it } from "vitest";
import {
  branchMutationSchema,
  bulkEmployeeMutationSchema,
  employeeMutationSchema,
  manualTimeEntryCreateSchema,
  payrollCreateSchema
} from "@/lib/validation/schemas";

const base = {
  title: "Folha julho",
  period_type: "biweekly" as const,
  start_date: "2026-07-01",
  end_date: "2026-07-15",
  branch_id: null,
  payment_day: null,
  employment_type: "",
  employee_id: null,
  role: "",
  notes: "",
};

describe("validação dos períodos da folha", () => {
  it("aceita a primeira quinzena exata", () => {
    expect(payrollCreateSchema.safeParse(base).success).toBe(true);
  });

  it("aceita a segunda quinzena até o último dia real do mês", () => {
    expect(payrollCreateSchema.safeParse({ ...base, start_date: "2026-02-16", end_date: "2026-02-28" }).success).toBe(true);
  });

  it("rejeita período quinzenal parcial ou atravessando meses", () => {
    expect(payrollCreateSchema.safeParse({ ...base, start_date: "2026-07-16", end_date: "2026-07-30" }).success).toBe(false);
    expect(payrollCreateSchema.safeParse({ ...base, start_date: "2026-07-16", end_date: "2026-08-15" }).success).toBe(false);
  });
});

describe("validação operacional v2.3", () => {
  const branch = {
    name: "Matriz",
    type: "matriz",
    address: "Rua Central, 100",
    latitude: -3.731,
    longitude: -38.526,
    allowed_radius_meters: 900,
    geofence_enabled: true,
    confirm_geolocation: true,
    active: true
  };

  it("rejeita coordenadas e raios fisicamente inválidos", () => {
    expect(branchMutationSchema.safeParse(branch).success).toBe(true);
    expect(branchMutationSchema.safeParse({ ...branch, latitude: -91 }).success).toBe(false);
    expect(branchMutationSchema.safeParse({ ...branch, longitude: 181 }).success).toBe(false);
    expect(branchMutationSchema.safeParse({ ...branch, allowed_radius_meters: 10001 }).success).toBe(false);
  });

  it("não aceita métricas calculadas pelo navegador em um ponto manual", () => {
    expect(manualTimeEntryCreateSchema.safeParse({
      employee_id: "00000000-0000-4000-8000-000000000001",
      branch_id: "00000000-0000-4000-8000-000000000002",
      action: "start_shift",
      entry_timestamp: "2026-07-26T08:00:00-03:00",
      adjustment_reason: "Correção autorizada pelo RH",
      late_minutes: 999
    }).success).toBe(false);
  });
});

describe("validação segura de funcionários", () => {
  const employee = {
    full_name: "Ana Maria",
    role: "Caixa",
    branch_id: "00000000-0000-4000-8000-000000000001",
    employment_type: "mensalista",
    monthly_salary: 2000,
    active: true,
    admission_date: "2026-07-01",
    expected_start_time: "08:00",
    expected_end_time: "17:00",
    expected_daily_minutes: 480,
    expected_lunch_minutes: 60,
    work_days: [1, 2, 3, 4, 5]
  };

  it("trata PIN vazio da edição como manutenção do PIN atual", () => {
    const result = employeeMutationSchema.safeParse({ ...employee, pin: "" });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.pin).toBeUndefined();
  });

  it("rejeita campos não autorizados em alterações individuais e em lote", () => {
    expect(employeeMutationSchema.safeParse({ ...employee, pin_hash: "segredo" }).success).toBe(false);
    expect(bulkEmployeeMutationSchema.safeParse({
      ids: ["00000000-0000-4000-8000-000000000002"],
      patch: { pin_hash: "segredo" }
    }).success).toBe(false);
  });
});
