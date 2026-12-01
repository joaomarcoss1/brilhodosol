import { describe, expect, it } from "vitest";
import { buildLegalDeductions, calculateIrrf, progressiveContribution, type LegalTable } from "@/lib/services/payroll-legal-engine";

const inssBrackets = [
  { minimum_value: 0, maximum_value: 1621, rate: 7.5, deduction: 0, sequence: 1 },
  { minimum_value: 1621.01, maximum_value: 2902.84, rate: 9, deduction: 0, sequence: 2 },
  { minimum_value: 2902.85, maximum_value: 4354.27, rate: 12, deduction: 0, sequence: 3 },
  { minimum_value: 4354.28, maximum_value: 8475.55, rate: 14, deduction: 0, sequence: 4 }
];

const irrfTable: LegalTable = {
  id: "irrf-2026",
  table_type: "irrf_monthly",
  name: "IRRF 2026",
  version: "RFB-2026",
  status: "homologated",
  competence_start: "2026-01-01",
  metadata: {
    dependent_deduction: 189.59,
    simplified_deduction: 607.2,
    reduction_rules: { zero_until: 5000, transition_until: 7350, transition_fixed: 978.62, transition_factor: 0.133145 }
  },
  payroll_legal_brackets: [
    { minimum_value: 0, maximum_value: 2428.8, rate: 0, deduction: 0, sequence: 1 },
    { minimum_value: 2428.81, maximum_value: 2826.65, rate: 7.5, deduction: 182.16, sequence: 2 },
    { minimum_value: 2826.66, maximum_value: 3751.05, rate: 15, deduction: 394.16, sequence: 3 },
    { minimum_value: 3751.06, maximum_value: 4664.68, rate: 22.5, deduction: 675.49, sequence: 4 },
    { minimum_value: 4664.69, maximum_value: null, rate: 27.5, deduction: 908.73, sequence: 5 }
  ]
};

describe("motor legal versionado v2.4", () => {
  it("calcula o INSS progressivamente por faixa sem acumular arredondamento intermediário", () => {
    expect(progressiveContribution(3000, inssBrackets).amount).toBe(248.6);
  });

  it("aplica a redução mensal do IRRF 2026 até zerar o imposto em R$ 5 mil", () => {
    expect(calculateIrrf({ taxableBase: 5000, inssAmount: 0, table: irrfTable }).amount).toBe(0);
  });

  it("trata FGTS como custo informativo do empregador e não como desconto do empregado", () => {
    const result = buildLegalDeductions({
      earningLines: [{
        code: "SALARIO_BASE",
        name: "Salário",
        nature: "earning",
        quantity: 1,
        reference_value: 3000,
        percentage: null,
        calculation_base: 3000,
        amount: 3000,
        source_type: "test",
        incidence_inss: true,
        incidence_irrf: true,
        incidence_fgts: true
      }],
      tables: [
        { id: "inss", table_type: "inss_employee", name: "INSS", version: "2026", status: "homologated", competence_start: "2026-01-01", payroll_legal_brackets: inssBrackets },
        irrfTable,
        { id: "fgts", table_type: "fgts", name: "FGTS", version: "2026", status: "homologated", competence_start: "2026-01-01", metadata: { rate: 8 } }
      ]
    });
    expect(result.inssAmount).toBe(248.6);
    expect(result.fgtsAmount).toBe(240);
    expect(result.lines.find((line) => line.code === "FGTS")?.nature).toBe("informational");
  });

  it("nunca usa tabela em rascunho silenciosamente", () => {
    const result = buildLegalDeductions({ earningLines: [], tables: [{ ...irrfTable, status: "draft" }] });
    expect(result.missingTables).toEqual(["inss_employee", "irrf_monthly", "fgts"]);
  });

  it("permite alíquota contratual de FGTS sem assumir 8% para todas as categorias", () => {
    const result = buildLegalDeductions({
      earningLines: [{ code: "BASE", name: "Base", nature: "earning", quantity: 1, reference_value: 3000, percentage: null, calculation_base: 3000, amount: 3000, source_type: "test", incidence_fgts: true }],
      tables: [{ id: "fgts", table_type: "fgts", name: "FGTS", version: "2026", status: "homologated", competence_start: "2026-01-01", metadata: { rate: 8 } }],
      fgtsRateOverride: 2
    });
    expect(result.fgtsAmount).toBe(60);
  });
});
