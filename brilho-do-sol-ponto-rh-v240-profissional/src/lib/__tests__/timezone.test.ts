import { describe, expect, it } from "vitest";
import { dateKeyInTimezone, minutesSinceMidnight } from "@/lib/calculations";

describe("fuso operacional America/Fortaleza", () => {
  it("mantém a data local antes da virada em UTC", () => {
    const instant = new Date("2026-07-27T00:30:00.000Z");
    expect(dateKeyInTimezone(instant)).toBe("2026-07-26");
    expect(minutesSinceMidnight(instant)).toBe(21 * 60 + 30);
  });
});

describe("minutos desde a meia-noite", () => {
  it("retorna 0..59 entre 00:00 e 00:59 locais (nunca 24h)", () => {
    expect(minutesSinceMidnight(new Date("2026-12-01T03:10:00.000Z"))).toBe(10);
  });
});

import { getNextActionsForJourney } from "@/lib/calculations";

describe("próximo ponto recomendado conforme a escala", () => {
  const started = [{ action: "start_shift" as const, status: "valid" as const, entry_timestamp: "2026-12-01T16:00:00Z" }];
  it("jornada sem almoço recomenda encerrar o expediente", () => {
    const next = getNextActionsForJourney(started, { expected_lunch_minutes: 0 });
    expect(next.recommended).toBe("end_shift");
    expect(next.allowed).toContain("start_lunch");
  });
  it("jornada com almoço continua recomendando o almoço", () => {
    expect(getNextActionsForJourney(started, { expected_lunch_minutes: 120 }).recommended).toBe("start_lunch");
  });
});
