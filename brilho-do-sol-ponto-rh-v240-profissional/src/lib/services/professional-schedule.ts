export const WEEKDAY_LABELS = [
  "Domingo",
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado"
] as const;

export type ScheduleBreakInput = {
  break_type?: string;
  expected_start_time?: string | null;
  expected_end_time?: string | null;
  expected_minutes?: number | null;
  flexible_start_from?: string | null;
  flexible_start_until?: string | null;
  mandatory?: boolean;
  sequence?: number;
};

export type ScheduleInput = {
  id?: string;
  employee_id: string;
  branch_id?: string | null;
  department_id?: string | null;
  title?: string;
  work_days?: number[];
  weekday?: number | null;
  specific_date?: string | null;
  expected_start_time: string;
  expected_end_time: string;
  expected_daily_minutes?: number | null;
  expected_lunch_minutes?: number | null;
  expected_lunch_start_time?: string | null;
  expected_lunch_end_time?: string | null;
  effective_from: string;
  effective_until?: string | null;
  ends_next_day?: boolean;
  schedule_type?: string;
  rotation_cycle_days?: number | null;
  rotation_work_days?: number | null;
  rotation_anchor_date?: string | null;
  active?: boolean;
  breaks?: ScheduleBreakInput[];
};

export type ExistingSchedule = Pick<
  ScheduleInput,
  | "id"
  | "employee_id"
  | "branch_id"
  | "department_id"
  | "work_days"
  | "weekday"
  | "specific_date"
  | "expected_start_time"
  | "expected_end_time"
  | "effective_from"
  | "effective_until"
  | "ends_next_day"
  | "rotation_cycle_days"
  | "rotation_work_days"
  | "rotation_anchor_date"
  | "active"
>;

export type ValidationIssue = {
  field: string;
  message: string;
};

function minutes(time: string) {
  const match = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(time);
  if (!match) return Number.NaN;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return Number.NaN;
  return hour * 60 + minute;
}

export function normalizeTime(time: string) {
  return time.slice(0, 5);
}

export function journeyWindow(startTime: string, endTime: string, endsNextDay = false) {
  const start = minutes(startTime);
  let end = minutes(endTime);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return { start: Number.NaN, end: Number.NaN, totalMinutes: Number.NaN };
  }
  if (endsNextDay || end <= start) end += 24 * 60;
  return { start, end, totalMinutes: end - start };
}

function timeInsideJourney(time: string, journeyStart: number, journeyEnd: number) {
  let value = minutes(time);
  if (!Number.isFinite(value)) return Number.NaN;
  if (value < journeyStart && journeyEnd > 24 * 60) value += 24 * 60;
  return value;
}

export function calculateBreakMinutes(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
  endsNextDay = false
) {
  if (!startTime || !endTime) return 0;
  const start = minutes(startTime);
  let end = minutes(endTime);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return Number.NaN;
  if (endsNextDay && end <= start) end += 24 * 60;
  return end - start;
}

export function calculateNetMinutes(input: Pick<
  ScheduleInput,
  "expected_start_time" | "expected_end_time" | "ends_next_day" | "breaks" |
  "expected_lunch_start_time" | "expected_lunch_end_time" | "expected_lunch_minutes"
>) {
  const journey = journeyWindow(input.expected_start_time, input.expected_end_time, input.ends_next_day);
  if (!Number.isFinite(journey.totalMinutes)) return Number.NaN;
  const configuredBreaks = input.breaks?.length
    ? input.breaks.reduce((sum, item) => {
        const calculated = calculateBreakMinutes(item.expected_start_time, item.expected_end_time, input.ends_next_day);
        return sum + (Number.isFinite(calculated) && calculated > 0 ? calculated : Number(item.expected_minutes || 0));
      }, 0)
    : input.expected_lunch_start_time && input.expected_lunch_end_time
      ? calculateBreakMinutes(input.expected_lunch_start_time, input.expected_lunch_end_time, input.ends_next_day)
      : Number(input.expected_lunch_minutes || 0);
  return journey.totalMinutes - configuredBreaks;
}

function dateRangesOverlap(firstStart: string, firstEnd: string | null | undefined, secondStart: string, secondEnd: string | null | undefined) {
  const openEnd = "9999-12-31";
  return firstStart <= (secondEnd || openEnd) && secondStart <= (firstEnd || openEnd);
}

function daySetsOverlap(first: ExistingSchedule | ScheduleInput, second: ExistingSchedule | ScheduleInput) {
  if (first.rotation_cycle_days || second.rotation_cycle_days) return true;
  if (first.specific_date || second.specific_date) {
    if (first.specific_date && second.specific_date) return first.specific_date === second.specific_date;
    const dated = first.specific_date ? first : second;
    const recurring = first.specific_date ? second : first;
    const date = dated.specific_date;
    if (!date || !dateRangesOverlap(date, date, recurring.effective_from, recurring.effective_until)) return false;
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    return recurring.weekday === weekday || recurring.work_days?.includes(weekday) === true;
  }
  const firstDays = first.weekday === null || first.weekday === undefined ? first.work_days || [] : [first.weekday];
  const secondDays = second.weekday === null || second.weekday === undefined ? second.work_days || [] : [second.weekday];
  return firstDays.some((day) => secondDays.includes(day));
}

function timeRangesOverlap(first: ExistingSchedule | ScheduleInput, second: ExistingSchedule | ScheduleInput) {
  const firstWindow = journeyWindow(first.expected_start_time, first.expected_end_time, first.ends_next_day);
  const secondWindow = journeyWindow(second.expected_start_time, second.expected_end_time, second.ends_next_day);
  return firstWindow.start < secondWindow.end && secondWindow.start < firstWindow.end;
}

function scheduleDays(schedule: ExistingSchedule | ScheduleInput) {
  if (schedule.rotation_cycle_days) return [0, 1, 2, 3, 4, 5, 6];
  if (schedule.specific_date) return [new Date(`${schedule.specific_date}T12:00:00Z`).getUTCDay()];
  return schedule.weekday === null || schedule.weekday === undefined ? schedule.work_days || [] : [schedule.weekday];
}

function scheduleWindowsOverlap(first: ExistingSchedule | ScheduleInput, second: ExistingSchedule | ScheduleInput) {
  const firstDays = scheduleDays(first);
  const secondDays = scheduleDays(second);
  if (firstDays.some((day) => secondDays.includes(day)) && timeRangesOverlap(first, second)) return true;

  const firstWindow = journeyWindow(first.expected_start_time, first.expected_end_time, first.ends_next_day);
  const secondWindow = journeyWindow(second.expected_start_time, second.expected_end_time, second.ends_next_day);
  const firstCrosses = firstWindow.end > 24 * 60;
  const secondCrosses = secondWindow.end > 24 * 60;

  if (firstCrosses && firstDays.some((day) => secondDays.includes((day + 1) % 7))) {
    const shiftedSecond = { start: secondWindow.start + 24 * 60, end: secondWindow.end + 24 * 60 };
    if (firstWindow.start < shiftedSecond.end && shiftedSecond.start < firstWindow.end) return true;
  }
  if (secondCrosses && secondDays.some((day) => firstDays.includes((day + 1) % 7))) {
    const shiftedFirst = { start: firstWindow.start + 24 * 60, end: firstWindow.end + 24 * 60 };
    if (secondWindow.start < shiftedFirst.end && shiftedFirst.start < secondWindow.end) return true;
  }
  return false;
}

export function findScheduleConflict(input: ScheduleInput, existing: ExistingSchedule[]) {
  return existing.find((schedule) =>
    schedule.active !== false &&
    schedule.id !== input.id &&
    schedule.employee_id === input.employee_id &&
    dateRangesOverlap(input.effective_from, input.effective_until, schedule.effective_from, schedule.effective_until) &&
    (daySetsOverlap(input, schedule) || scheduleWindowsOverlap(input, schedule)) &&
    scheduleWindowsOverlap(input, schedule)
  );
}

export function validateSchedule(input: ScheduleInput, existing: ExistingSchedule[] = []) {
  const issues: ValidationIssue[] = [];
  const window = journeyWindow(input.expected_start_time, input.expected_end_time, input.ends_next_day);
  if (!input.employee_id) issues.push({ field: "employee_id", message: "Selecione o funcionário da escala." });
  if (!input.effective_from) issues.push({ field: "effective_from", message: "Informe o início da vigência." });
  if (!Number.isFinite(window.totalMinutes)) {
    issues.push({ field: "expected_start_time", message: "Informe horários válidos no formato HH:mm." });
  } else {
    if (window.totalMinutes <= 0) {
      issues.push({ field: "expected_end_time", message: "A saída precisa ser posterior à entrada. Marque “termina no dia seguinte” para jornadas noturnas." });
    }
    if (window.totalMinutes > 24 * 60) {
      issues.push({ field: "expected_end_time", message: "A jornada não pode ultrapassar 24 horas." });
    }
  }
  if (input.effective_until && input.effective_until < input.effective_from) {
    issues.push({ field: "effective_until", message: "O fim da vigência não pode ser anterior ao início." });
  }
  const hasRotation = Boolean(input.rotation_cycle_days || input.rotation_work_days || input.rotation_anchor_date);
  const workDays = input.weekday === null || input.weekday === undefined ? input.work_days || [] : [input.weekday];
  if (!hasRotation && !input.specific_date && input.schedule_type !== "day_off" && workDays.length === 0) {
    issues.push({ field: "work_days", message: "Selecione ao menos um dia da semana." });
  }
  if (workDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    issues.push({ field: "work_days", message: "Há um dia da semana inválido na escala." });
  }
  if (hasRotation) {
    const cycleDays = Number(input.rotation_cycle_days || 0);
    const workCycleDays = Number(input.rotation_work_days || 0);
    if (!Number.isInteger(cycleDays) || cycleDays < 2 || cycleDays > 60) {
      issues.push({ field: "rotation_cycle_days", message: "O ciclo deve ter entre 2 e 60 dias." });
    }
    if (!Number.isInteger(workCycleDays) || workCycleDays < 1 || workCycleDays >= cycleDays) {
      issues.push({ field: "rotation_work_days", message: "Os dias trabalhados do ciclo devem ser menores que o total do ciclo." });
    }
    if (!input.rotation_anchor_date) {
      issues.push({ field: "rotation_anchor_date", message: "Informe a data inicial do ciclo." });
    }
  }

  const breaks = input.breaks?.length
    ? input.breaks
    : input.expected_lunch_start_time || input.expected_lunch_end_time
      ? [{
          break_type: "main_meal",
          expected_start_time: input.expected_lunch_start_time,
          expected_end_time: input.expected_lunch_end_time,
          expected_minutes: input.expected_lunch_minutes
        }]
      : [];
  const normalizedBreaks: Array<{ start: number; end: number; index: number }> = [];
  breaks.forEach((item, index) => {
    if (!item.expected_start_time || !item.expected_end_time) {
      if (item.mandatory !== false) {
        issues.push({ field: `breaks.${index}`, message: `Informe início e fim do intervalo ${index + 1}.` });
      }
      return;
    }
    const start = timeInsideJourney(item.expected_start_time, window.start, window.end);
    let end = timeInsideJourney(item.expected_end_time, window.start, window.end);
    if (end <= start && window.end > 24 * 60) end += 24 * 60;
    if (start < window.start || end > window.end || end <= start) {
      issues.push({ field: `breaks.${index}`, message: `O intervalo ${index + 1} precisa estar inteiramente dentro da jornada.` });
      return;
    }
    normalizedBreaks.push({ start, end, index });
  });
  normalizedBreaks
    .sort((first, second) => first.start - second.start)
    .forEach((item, index, values) => {
      if (index > 0 && item.start < values[index - 1].end) {
        issues.push({ field: `breaks.${item.index}`, message: `O intervalo ${item.index + 1} está sobreposto a outro intervalo.` });
      }
    });

  const netMinutes = calculateNetMinutes(input);
  if (Number.isFinite(netMinutes) && (netMinutes <= 0 || netMinutes > 16 * 60)) {
    issues.push({ field: "expected_daily_minutes", message: "A carga líquida precisa ficar entre 1 minuto e 16 horas." });
  }
  const conflict = findScheduleConflict(input, existing);
  if (conflict) {
    issues.push({
      field: "employee_id",
      message: `Conflito com outra escala do mesmo funcionário (${conflict.specific_date || conflict.effective_from}, ${normalizeTime(conflict.expected_start_time)}–${normalizeTime(conflict.expected_end_time)}).`
    });
  }
  return { valid: issues.length === 0, issues, netMinutes };
}

export function formatWorkDays(days: number[] = []) {
  return days
    .filter((day) => day >= 0 && day <= 6)
    .map((day) => WEEKDAY_LABELS[day])
    .join(", ");
}
