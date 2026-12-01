import { decimal, moneyNumber, percent } from "@/lib/services/money";
import type { PayrollLegalBracket, PayrollRubricLine } from "@/types/domain";

export type LegalTable = {
  id: string;
  table_type: string;
  name: string;
  version: string;
  status: string;
  competence_start: string;
  competence_end?: string | null;
  source_url?: string | null;
  metadata?: Record<string, unknown>;
  payroll_legal_brackets?: PayrollLegalBracket[];
};

export function progressiveContribution(baseInput: number, brackets: PayrollLegalBracket[]) {
  const base = decimal(baseInput);
  let contribution = decimal(0);
  const applied: Array<Record<string, number | null>> = [];
  const ordered = [...brackets].sort((a, b) => a.sequence - b.sequence);

  for (const bracket of ordered) {
    const minimum = decimal(bracket.minimum_value);
    const maximum = bracket.maximum_value === null ? base : decimal(bracket.maximum_value);
    const lowerBoundary = bracket.sequence === 1 ? minimum : minimum.minus(0.01);
    const taxable = DecimalMax(0, DecimalMin(base, maximum).minus(lowerBoundary));
    if (taxable.lte(0)) continue;
    const amount = taxable.mul(percent(bracket.rate));
    contribution = contribution.plus(amount);
    applied.push({
      minimum: minimum.toNumber(),
      maximum: bracket.maximum_value,
      rate: bracket.rate,
      taxable: moneyNumber(taxable),
      amount: moneyNumber(amount)
    });
  }

  return {
    amount: moneyNumber(contribution),
    applied
  };
}

export function bracketTax(baseInput: number, brackets: PayrollLegalBracket[]) {
  const base = decimal(baseInput);
  const bracket = [...brackets]
    .sort((a, b) => a.sequence - b.sequence)
    .find((item) => base.gte(item.minimum_value) && (item.maximum_value === null || base.lte(item.maximum_value)));
  if (!bracket) return { amount: 0, bracket: null };
  const amount = DecimalMax(0, base.mul(percent(bracket.rate)).minus(bracket.deduction));
  return {
    amount: moneyNumber(amount),
    bracket
  };
}

export function calculateIrrf(params: {
  taxableBase: number;
  inssAmount: number;
  dependentCount?: number;
  legalDeductions?: number;
  table: LegalTable;
}) {
  const metadata = params.table.metadata || {};
  const dependentDeduction = decimal(Number(metadata.dependent_deduction || 0)).mul(params.dependentCount || 0);
  const legalBase = DecimalMax(
    0,
    decimal(params.taxableBase)
      .minus(params.inssAmount)
      .minus(dependentDeduction)
      .minus(params.legalDeductions || 0)
  );
  const simplifiedDeduction = decimal(Number(metadata.simplified_deduction || 0));
  const simplifiedBase = DecimalMax(0, decimal(params.taxableBase).minus(simplifiedDeduction));
  const useSimplified = simplifiedBase.lt(legalBase);
  const selectedBase = useSimplified ? simplifiedBase : legalBase;
  const calculated = bracketTax(selectedBase.toNumber(), params.table.payroll_legal_brackets || []);
  let amount = decimal(calculated.amount);

  const reduction = (metadata.reduction_rules || {}) as Record<string, unknown>;
  const grossTaxable = decimal(params.taxableBase);
  const zeroUntil = decimal(Number(reduction.zero_until || 0));
  const transitionUntil = decimal(Number(reduction.transition_until || 0));
  if (zeroUntil.gt(0) && grossTaxable.lte(zeroUntil)) {
    amount = decimal(0);
  } else if (transitionUntil.gt(0) && grossTaxable.lte(transitionUntil)) {
    const reductionAmount = decimal(Number(reduction.transition_fixed || 0))
      .minus(grossTaxable.mul(Number(reduction.transition_factor || 0)));
    amount = DecimalMax(0, amount.minus(DecimalMax(0, reductionAmount)));
  }

  return {
    amount: moneyNumber(amount),
    calculationBase: moneyNumber(selectedBase),
    method: useSimplified ? "simplified" : "legal_deductions",
    dependentDeduction: moneyNumber(dependentDeduction),
    bracket: calculated.bracket
  };
}

export function buildLegalDeductions(params: {
  earningLines: PayrollRubricLine[];
  tables: LegalTable[];
  dependentCount?: number;
  fgtsRateOverride?: number | null;
}) {
  const inssTable = params.tables.find((table) => table.table_type === "inss_employee" && table.status === "homologated");
  const irrfTable = params.tables.find((table) => table.table_type === "irrf_monthly" && table.status === "homologated");
  const fgtsTable = params.tables.find((table) => table.table_type === "fgts" && table.status === "homologated");
  const inssBase = moneyNumber(params.earningLines
    .filter((line) => line.incidence_inss)
    .reduce((total, line) => total.plus(line.amount), decimal(0)));
  const irrfGrossBase = moneyNumber(params.earningLines
    .filter((line) => line.incidence_irrf)
    .reduce((total, line) => total.plus(line.amount), decimal(0)));
  const fgtsBase = moneyNumber(params.earningLines
    .filter((line) => line.incidence_fgts)
    .reduce((total, line) => total.plus(line.amount), decimal(0)));

  const inss = inssTable
    ? progressiveContribution(inssBase, inssTable.payroll_legal_brackets || [])
    : { amount: 0, applied: [] };
  const irrf = irrfTable
    ? calculateIrrf({
        taxableBase: irrfGrossBase,
        inssAmount: inss.amount,
        dependentCount: params.dependentCount,
        table: irrfTable
      })
    : { amount: 0, calculationBase: 0, method: "missing_table", dependentDeduction: 0, bracket: null };
  const fgtsRate = Number(
    params.fgtsRateOverride
      ?? fgtsTable?.metadata?.rate
      ?? fgtsTable?.payroll_legal_brackets?.[0]?.rate
      ?? 0
  );
  const fgtsAmount = fgtsTable ? moneyNumber(decimal(fgtsBase).mul(percent(fgtsRate))) : 0;

  const lines: PayrollRubricLine[] = [];
  if (inssTable && inss.amount > 0) {
    lines.push({
      code: "INSS",
      name: "Contribuição previdenciária",
      nature: "discount",
      quantity: 1,
      reference_value: inssBase,
      percentage: null,
      calculation_base: inssBase,
      amount: inss.amount,
      source_type: "legal_table",
      source_id: inssTable.id,
      rule_version: inssTable.version,
      incidence_inss: false,
      incidence_irrf: false,
      incidence_fgts: false,
      calculation_details: { progressive_brackets: inss.applied }
    });
  }
  if (irrfTable && irrf.amount > 0) {
    lines.push({
      code: "IRRF",
      name: "Imposto de renda retido",
      nature: "discount",
      quantity: 1,
      reference_value: irrf.calculationBase,
      percentage: null,
      calculation_base: irrf.calculationBase,
      amount: irrf.amount,
      source_type: "legal_table",
      source_id: irrfTable.id,
      rule_version: irrfTable.version,
      incidence_inss: false,
      incidence_irrf: false,
      incidence_fgts: false,
      calculation_details: { method: irrf.method, bracket: irrf.bracket }
    });
  }
  if (fgtsTable && fgtsAmount > 0) {
    lines.push({
      code: "FGTS",
      name: "Depósito de FGTS",
      nature: "informational",
      quantity: 1,
      reference_value: fgtsBase,
      percentage: fgtsRate,
      calculation_base: fgtsBase,
      amount: fgtsAmount,
      source_type: "legal_table",
      source_id: fgtsTable.id,
      rule_version: fgtsTable.version,
      incidence_inss: false,
      incidence_irrf: false,
      incidence_fgts: false,
      calculation_details: { employer_deposit: true }
    });
  }

  return {
    lines,
    inssBase,
    inssAmount: inss.amount,
    irrfBase: irrf.calculationBase,
    irrfAmount: irrf.amount,
    fgtsBase,
    fgtsAmount,
    missingTables: [
      !inssTable ? "inss_employee" : null,
      !irrfTable ? "irrf_monthly" : null,
      !fgtsTable ? "fgts" : null
    ].filter(Boolean) as string[],
    tablesSnapshot: params.tables.map((table) => ({
      id: table.id,
      type: table.table_type,
      version: table.version,
      status: table.status,
      source_url: table.source_url
    }))
  };
}

function DecimalMin(left: ReturnType<typeof decimal>, right: ReturnType<typeof decimal>) {
  return left.lte(right) ? left : right;
}

function DecimalMax(left: number | ReturnType<typeof decimal>, right: number | ReturnType<typeof decimal>) {
  const first = decimal(left);
  const second = decimal(right);
  return first.gte(second) ? first : second;
}
