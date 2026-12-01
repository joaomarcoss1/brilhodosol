import { describe, expect, it } from "vitest";
import { calculateWorkedMinutes, getNextActions } from "@/lib/calculations";

const valid = (action: any, time: string) => ({
  action,
  status: "valid" as const,
  entry_timestamp: `2026-07-20T${time}:00-03:00`
});

describe("múltiplos intervalos adicionais", () => {
  it("permite iniciar outro intervalo após concluir o anterior", () => {
    const next = getNextActions([
      valid("start_shift", "08:00"),
      valid("start_break", "10:00"),
      valid("end_break", "10:10")
    ]);
    expect(next.allowed).toContain("start_break");
    expect(next.allowed).toContain("start_lunch");
  });

  it("desconta todos os pares de intervalo do total trabalhado", () => {
    const worked = calculateWorkedMinutes([
      valid("start_shift", "08:00"),
      valid("start_break", "10:00"),
      valid("end_break", "10:10"),
      valid("start_lunch", "12:00"),
      valid("end_lunch", "13:00"),
      valid("start_break", "15:00"),
      valid("end_break", "15:15"),
      valid("end_shift", "17:00")
    ] as any);
    expect(worked).toBe(455);
  });
});
