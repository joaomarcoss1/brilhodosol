import { describe, expect, it } from "vitest";
import {
  calculateNetMinutes,
  findScheduleConflict,
  formatWorkDays,
  journeyWindow,
  validateSchedule,
  type ScheduleInput
} from "@/lib/services/professional-schedule";
import { computeEarlyLeaveFromJourney, resolveExpectedJourney } from "@/lib/services/schedule-engine";

const base: ScheduleInput = {
  employee_id: "employee-1",
  branch_id: "branch-1",
  work_days: [1, 2, 3, 4, 5, 6],
  expected_start_time: "08:00",
  expected_end_time: "17:00",
  expected_lunch_start_time: "12:00",
  expected_lunch_end_time: "13:00",
  expected_lunch_minutes: 60,
  effective_from: "2026-07-01",
  active: true
};

describe("professional schedule domain", () => {
  it("calcula jornada líquida com almoço", () => {
    expect(calculateNetMinutes(base)).toBe(480);
  });

  it("calcula jornada noturna sem interpretar a saída como anterior", () => {
    expect(journeyWindow("22:00", "06:00", true).totalMinutes).toBe(480);
    expect(validateSchedule({
      ...base,
      expected_start_time: "22:00",
      expected_end_time: "06:00",
      expected_lunch_start_time: "02:00",
      expected_lunch_end_time: "03:00",
      ends_next_day: true
    }).valid).toBe(true);
  });

  it("mantém referência da jornada noturna no dia de início", () => {
    const journey = resolveExpectedJourney({
      employee: {
        id: "employee-1",
        branch_id: "branch-1",
        work_days: [1],
        expected_start_time: "08:00",
        expected_end_time: "17:00",
        expected_daily_minutes: 480,
        expected_lunch_minutes: 60,
        expected_lunch_start_time: "12:00",
        expected_lunch_end_time: "13:00"
      },
      dateKey: "2026-07-20",
      schedules: [{
        ...base,
        id: "night",
        employee_id: "employee-1",
        branch_id: "branch-1",
        work_days: [1, 2, 3, 4, 5, 6],
        expected_start_time: "22:00",
        expected_end_time: "06:00",
        expected_daily_minutes: 420,
        expected_lunch_minutes: 60,
        effective_from: "2026-07-01",
        active: true,
        ends_next_day: true,
        schedule_type: "recurring"
      }]
    });
    expect(journey.ends_next_day).toBe(true);
    expect(journey.date).toBe("2026-07-20");
    expect(computeEarlyLeaveFromJourney(journey, 5 * 60, 15)).toBe(60);
    expect(computeEarlyLeaveFromJourney(journey, 6 * 60, 15)).toBe(0);
  });

  it("ignora escala em rascunho no ponto e na folha", () => {
    const journey = resolveExpectedJourney({
      employee: {
        id: "employee-1",
        branch_id: "branch-1",
        work_days: [1],
        expected_start_time: "08:00",
        expected_end_time: "17:00",
        expected_daily_minutes: 480,
        expected_lunch_minutes: 60,
        expected_lunch_start_time: "12:00",
        expected_lunch_end_time: "13:00"
      },
      dateKey: "2026-07-20",
      schedules: [{
        ...base,
        expected_start_time: "05:00",
        expected_end_time: "12:00",
        expected_daily_minutes: 360,
        expected_lunch_minutes: 60,
        work_days: [1],
        active: true,
        schedule_type: "recurring",
        schedule_status: "draft"
      }]
    });
    expect(journey.source).toBe("employee_default");
    expect(journey.expected_start_time).toBe("08:00");
  });

  it("folga publicada torna o dia não trabalhável", () => {
    const journey = resolveExpectedJourney({
      employee: {
        id: "employee-1",
        branch_id: "branch-1",
        work_days: [1],
        expected_start_time: "08:00",
        expected_end_time: "17:00",
        expected_daily_minutes: 480,
        expected_lunch_minutes: 60,
        expected_lunch_start_time: "12:00",
        expected_lunch_end_time: "13:00"
      },
      dateKey: "2026-07-20",
      schedules: [{
        ...base,
        specific_date: "2026-07-20",
        expected_daily_minutes: 480,
        expected_lunch_minutes: 60,
        work_days: [1],
        active: true,
        schedule_type: "day_off",
        schedule_status: "published"
      }]
    });
    expect(journey.source).toBe("schedule");
    expect(journey.expected).toBe(false);
  });

  it("folga explícita prevalece sobre escala recorrente mesmo com prioridade numérica menor", () => {
    const employee = {
      id: "employee-1",
      branch_id: "branch-1",
      work_days: [1],
      expected_start_time: "08:00",
      expected_end_time: "17:00",
      expected_daily_minutes: 480,
      expected_lunch_minutes: 60,
      expected_lunch_start_time: "12:00",
      expected_lunch_end_time: "13:00"
    };
    const schedules = [
      {
        ...base,
        id: "regular",
        employee_id: employee.id,
        work_days: [1],
        expected_daily_minutes: 480,
        expected_lunch_minutes: 60,
        priority: 999,
        active: true,
        schedule_type: "recurring" as const,
        schedule_status: "published" as const
      },
      {
        ...base,
        id: "day-off",
        employee_id: employee.id,
        specific_date: "2026-07-20",
        work_days: [1],
        expected_daily_minutes: 0,
        expected_lunch_minutes: 0,
        priority: 1,
        active: true,
        schedule_type: "day_off" as const,
        schedule_status: "published" as const
      }
    ];
    const journey = resolveExpectedJourney({ employee, dateKey: "2026-07-20", schedules });
    expect(journey.schedule_id).toBe("day-off");
    expect(journey.expected).toBe(false);
  });

  it("cobertura publicada prevalece sobre recorrência e usa a filial temporária", () => {
    const employee = {
      id: "employee-1",
      branch_id: "branch-1",
      work_days: [1],
      expected_start_time: "08:00",
      expected_end_time: "17:00",
      expected_daily_minutes: 480,
      expected_lunch_minutes: 60,
      expected_lunch_start_time: "12:00",
      expected_lunch_end_time: "13:00"
    };
    const schedules = [
      { ...base, id: "regular", employee_id: employee.id, work_days: [1], expected_daily_minutes: 480, expected_lunch_minutes: 60, active: true, schedule_type: "recurring" as const, schedule_status: "published" as const },
      { ...base, id: "coverage", employee_id: employee.id, branch_id: "branch-2", specific_date: "2026-07-20", work_days: [1], expected_start_time: "10:00", expected_end_time: "19:00", expected_daily_minutes: 480, expected_lunch_minutes: 60, active: true, schedule_type: "coverage" as const, schedule_status: "published" as const }
    ];
    const journey = resolveExpectedJourney({ employee, dateKey: "2026-07-20", schedules });
    expect(journey.schedule_id).toBe("coverage");
    expect(journey.branch_id).toBe("branch-2");
    expect(journey.expected_start_time).toBe("10:00");
  });

  it("aplica ciclo 12x36 a partir da data âncora", () => {
    const schedules = [{
      ...base,
      id: "rotation-12x36",
      work_days: [],
      expected_daily_minutes: 660,
      expected_lunch_minutes: 60,
      active: true,
      schedule_type: "recurring" as const,
      schedule_status: "published" as const,
      rotation_cycle_days: 2,
      rotation_work_days: 1,
      rotation_anchor_date: "2026-07-20"
    }];
    const employee = {
      id: "employee-1",
      branch_id: "branch-1",
      work_days: [1, 2, 3, 4, 5],
      expected_start_time: "08:00",
      expected_end_time: "17:00",
      expected_daily_minutes: 480,
      expected_lunch_minutes: 60,
      expected_lunch_start_time: "12:00",
      expected_lunch_end_time: "13:00"
    };
    expect(resolveExpectedJourney({ employee, dateKey: "2026-07-20", schedules }).expected).toBe(true);
    const offDay = resolveExpectedJourney({ employee, dateKey: "2026-07-21", schedules });
    expect(offDay.expected).toBe(false);
    expect(offDay.reason).toContain("revezamento");
    expect(resolveExpectedJourney({ employee, dateKey: "2026-07-22", schedules }).expected).toBe(true);
    expect(resolveExpectedJourney({ employee, dateKey: "2026-07-13", schedules }).source).toBe("employee_default");
  });

  it("resolve horários diferentes em dias diferentes da semana", () => {
    const employee = {
      id: "employee-1",
      branch_id: "branch-1",
      work_days: [1, 2],
      expected_start_time: "08:00",
      expected_end_time: "17:00",
      expected_daily_minutes: 480,
      expected_lunch_minutes: 60,
      expected_lunch_start_time: "12:00",
      expected_lunch_end_time: "13:00"
    };
    const schedules = [
      {
        ...base,
        id: "monday",
        weekday: 1,
        work_days: [1],
        expected_start_time: "07:00",
        expected_end_time: "16:00",
        expected_daily_minutes: 480,
        expected_lunch_minutes: 60,
        active: true,
        schedule_status: "published" as const,
        schedule_type: "recurring" as const
      },
      {
        ...base,
        id: "tuesday",
        weekday: 2,
        work_days: [2],
        expected_start_time: "10:00",
        expected_end_time: "19:00",
        expected_daily_minutes: 480,
        expected_lunch_minutes: 60,
        active: true,
        schedule_status: "published" as const,
        schedule_type: "recurring" as const
      }
    ];
    expect(resolveExpectedJourney({ employee, dateKey: "2026-07-20", schedules }).expected_start_time).toBe("07:00");
    expect(resolveExpectedJourney({ employee, dateKey: "2026-07-21", schedules }).expected_start_time).toBe("10:00");
  });

  it("rejeita intervalo fora da jornada", () => {
    const result = validateSchedule({
      ...base,
      expected_lunch_start_time: "18:00",
      expected_lunch_end_time: "19:00"
    });
    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes("dentro da jornada"))).toBe(true);
  });

  it("rejeita dois intervalos sobrepostos", () => {
    const result = validateSchedule({
      ...base,
      breaks: [
        { expected_start_time: "10:00", expected_end_time: "10:20", expected_minutes: 20 },
        { expected_start_time: "10:10", expected_end_time: "10:30", expected_minutes: 20 }
      ]
    });
    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes("sobreposto"))).toBe(true);
  });

  it("rejeita ciclo de revezamento incompleto ou inválido", () => {
    const result = validateSchedule({
      ...base,
      work_days: [],
      rotation_cycle_days: 1,
      rotation_work_days: 1
    });
    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.field === "rotation_cycle_days")).toBe(true);
    expect(result.issues.some((issue) => issue.field === "rotation_work_days")).toBe(true);
    expect(result.issues.some((issue) => issue.field === "rotation_anchor_date")).toBe(true);
  });

  it("detecta conflito de funcionário no mesmo período", () => {
    const conflict = findScheduleConflict(base, [{
      ...base,
      id: "existing",
      expected_start_time: "07:00",
      expected_end_time: "12:00"
    }]);
    expect(conflict?.id).toBe("existing");
  });

  it("detecta conflito entre jornada noturna e escala da manhã seguinte", () => {
    const conflict = findScheduleConflict({
      ...base,
      work_days: [1],
      expected_start_time: "22:00",
      expected_end_time: "06:00",
      ends_next_day: true
    }, [{
      ...base,
      id: "morning",
      work_days: [2],
      expected_start_time: "05:00",
      expected_end_time: "09:00"
    }]);
    expect(conflict?.id).toBe("morning");
  });

  it("não cria conflito entre funcionários diferentes", () => {
    const conflict = findScheduleConflict(base, [{
      ...base,
      id: "existing",
      employee_id: "employee-2"
    }]);
    expect(conflict).toBeUndefined();
  });

  it("exibe nomes compreensíveis dos dias", () => {
    expect(formatWorkDays([1, 3, 6])).toBe("Segunda-feira, Quarta-feira, Sábado");
  });
});
