import { describe, expect, it } from "vitest";
import { dateKeyInTimezone, minutesSinceMidnight } from "@/lib/calculations";

describe("fuso operacional America/Fortaleza", () => {
  it("mantém a data local antes da virada em UTC", () => {
    const instant = new Date("2026-07-27T00:30:00.000Z");
    expect(dateKeyInTimezone(instant)).toBe("2026-07-26");
    expect(minutesSinceMidnight(instant)).toBe(21 * 60 + 30);
  });
});
