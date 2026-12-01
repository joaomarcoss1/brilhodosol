import { decimal, moneyNumber, percent } from "@/lib/services/money";
import type { PayrollRubricLine } from "@/types/domain";

export type PayrollEventDefinition = {
  id: string;
  code: string;
  name: string;
  event_type: "earning" | "discount" | "informational";
  calculation_type: "fixed" | "percentage" | "quantity" | "formula" | "manual";
  percentage?: number | null;
  fixed_value?: number | null;
  formula?: string | null;
  incidence_inss?: boolean;
  incidence_irrf?: boolean;
  incidence_fgts?: boolean;
  esocial_nature_code?: string | null;
};

export function calculatePayrollEventValue(params: {
  event: PayrollEventDefinition;
  quantity?: number;
  referenceValue?: number;
  manualValue?: number;
}) {
  const quantity = decimal(params.quantity ?? 1);
  const reference = decimal(params.referenceValue ?? 0);
  let value = decimal(params.manualValue ?? 0);

  if (params.event.calculation_type === "fixed") {
    value = decimal(params.event.fixed_value || 0).mul(quantity);
  } else if (params.event.calculation_type === "percentage") {
    value = reference.mul(percent(params.event.percentage || 0)).mul(quantity);
  } else if (params.event.calculation_type === "quantity") {
    value = reference.mul(quantity);
  } else if (params.event.calculation_type === "manual") {
    value = decimal(params.manualValue || 0);
  } else {
    throw new Error("Fórmulas personalizadas precisam ser homologadas antes do uso.");
  }

  return moneyNumber(value.abs());
}

export function eventEntryToRubricLine(entry: any): PayrollRubricLine {
  const event = entry.payroll_events as PayrollEventDefinition;
  return {
    code: event.code,
    name: event.name,
    nature: event.event_type,
    quantity: Number(entry.quantity || 1),
    reference_value: Number(entry.reference_value || 0),
    percentage: event.percentage === null || event.percentage === undefined ? null : Number(event.percentage),
    calculation_base: Number(entry.reference_value || 0),
    amount: moneyNumber(entry.calculated_value || 0),
    source_type: "payroll_event",
    source_id: entry.id,
    rule_version: entry.calculation_snapshot?.version || "v2.4.0",
    incidence_inss: Boolean(event.incidence_inss),
    incidence_irrf: Boolean(event.incidence_irrf),
    incidence_fgts: Boolean(event.incidence_fgts),
    esocial_nature_code: event.esocial_nature_code || null,
    calculation_details: entry.calculation_snapshot || {}
  };
}

export function sumRubrics(lines: PayrollRubricLine[]) {
  const earnings = lines
    .filter((line) => line.nature === "earning")
    .reduce((total, line) => total.plus(line.amount), decimal(0));
  const discounts = lines
    .filter((line) => line.nature === "discount")
    .reduce((total, line) => total.plus(line.amount), decimal(0));
  return {
    earnings: moneyNumber(earnings),
    discounts: moneyNumber(discounts),
    net: moneyNumber(earnings.minus(discounts))
  };
}
