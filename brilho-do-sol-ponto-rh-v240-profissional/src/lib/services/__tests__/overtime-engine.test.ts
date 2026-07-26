import { describe, expect, it } from "vitest";
import { approvedOvertimeFinancialForDate, approvedOvertimeForDate, resolveSalaryHourDivisor } from "@/lib/services/overtime-engine";

describe("horas extras aprovadas", () => {
  it("soma múltiplas aprovações do mesmo dia", () => {
    expect(approvedOvertimeForDate([
      { id: "a", employee_id: "e", entry_date: "2026-07-01", status: "approved", approved_overtime_minutes: 30 },
      { id: "b", employee_id: "e", entry_date: "2026-07-01", status: "adjusted", approved_overtime_minutes: 45 }
    ], "e", "2026-07-01")).toBe(75);
  });

  it("ignora rejeitados e duplicidade pela chave de origem", () => {
    expect(approvedOvertimeForDate([
      { id: "a", idempotency_key: "same", employee_id: "e", entry_date: "2026-07-01", status: "approved", approved_overtime_minutes: 30 },
      { id: "b", idempotency_key: "same", employee_id: "e", entry_date: "2026-07-01", status: "approved", approved_overtime_minutes: 30 },
      { id: "c", employee_id: "e", entry_date: "2026-07-01", status: "rejected", approved_overtime_minutes: 99 }
    ], "e", "2026-07-01")).toBe(30);
  });

  it("paga somente a metade não enviada ao banco quando o destino é dividido", () => {
    expect(approvedOvertimeForDate([
      { id: "split", employee_id: "e", entry_date: "2026-07-01", status: "approved", destination: "split", approved_overtime_minutes: 61 },
      { id: "bank", employee_id: "e", entry_date: "2026-07-01", status: "approved", destination: "bank", approved_overtime_minutes: 60 }
    ], "e", "2026-07-01")).toBe(31);
  });

  it("usa o divisor contratual explícito e conserva a origem para auditoria", () => {
    expect(resolveSalaryHourDivisor({ salary_hour_divisor: 200, monthly_hours: 220, expected_daily_minutes: 480 })).toEqual({ divisor: 200, source: "contract" });
  });

  it("divide também o valor aprovado quando metade vai para o banco", () => {
    const result = approvedOvertimeFinancialForDate([
      { id: "split-value", employee_id: "e", entry_date: "2026-07-01", status: "approved", destination: "split", approved_overtime_minutes: 60, approved_amount: 90 }
    ], "e", "2026-07-01");
    expect(result.minutes).toBe(30);
    expect(result.amount).toBe(45);
  });
});
