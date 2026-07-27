import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function read(path) {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function verifyPolicies(sql, filename) {
  const policies = [...sql.matchAll(/create\s+policy\s+"([^"]+)"/gi)].map((match) => match[1]);
  const hasVersionSweep = /from\s+pg_policies[\s\S]*policyname\s+like\s+'v017 %'[\s\S]*drop policy if exists/gi.test(sql);
  for (const policy of policies) {
    if (policy.startsWith("v017 ") && hasVersionSweep) continue;
    const escaped = policy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert(new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+"${escaped}"`, "i").test(sql), `${filename}: policy ${policy} não possui DROP POLICY IF EXISTS.`);
  }
}

const v17Path = "supabase/migrations/016_v017_seguranca_final_homologacao_producao.sql";
const v19Path = "supabase/migrations/018_v019_holiday_operations_payroll_hardening.sql";
const v20Path = "supabase/migrations/019_professional_scheduling_operations.sql";
const v21Path = "supabase/migrations/020_v021_professional_integrity.sql";
const v22Path = "supabase/migrations/021_v220_integridade_escalas_performance.sql";
const v23Path = "supabase/migrations/022_v230_atomicidade_homologacao.sql";
const v24SchemaPath = "supabase/migrations/023_v240_folha_profissional_schema.sql";
const v24PayrollPath = "supabase/migrations/024_v240_folha_transacional.sql";
const v24ContractPath = "supabase/migrations/025_v240_regras_contratuais.sql";
const v24LedgerPath = "supabase/migrations/026_v240_banco_horas_ledger.sql";
const v24AdjustmentPath = "supabase/migrations/027_v240_ajuste_folha_transacional.sql";
const v24RuleVersionPath = "supabase/migrations/028_v240_versionamento_regras_folha.sql";
const v241PayrollFixPath = "supabase/migrations/029_v241_corrige_closure_checklist_folha.sql";
const v242ClockIntegrityPath = "supabase/migrations/030_v242_integridade_escala_registro_ponto.sql";
const v17 = read(v17Path);
const v19 = read(v19Path);
const v20 = read(v20Path);
const v21 = read(v21Path);
const v22 = read(v22Path);
const v23 = read(v23Path);
const v24Schema = read(v24SchemaPath);
const v24Payroll = read(v24PayrollPath);
const v24Contract = read(v24ContractPath);
const v24Ledger = read(v24LedgerPath);
const v24Adjustment = read(v24AdjustmentPath);
const v24RuleVersion = read(v24RuleVersionPath);
const v241PayrollFix = read(v241PayrollFixPath);
const v242ClockIntegrity = read(v242ClockIntegrityPath);

verifyPolicies(v17, v17Path);
verifyPolicies(v19, v19Path);
verifyPolicies(v20, v20Path);
verifyPolicies(v21, v21Path);
verifyPolicies(v22, v22Path);
verifyPolicies(v23, v23Path);
assert(/create\s+table\s+if\s+not\s+exists\s+public\.holiday_operation_decisions/i.test(v19), "v019 deve criar holiday_operation_decisions de forma idempotente.");
assert(/add\s+column\s+if\s+not\s+exists\s+termination_date/i.test(v19), "v019 deve adicionar termination_date com IF NOT EXISTS.");
assert(/create\s+unique\s+index\s+if\s+not\s+exists\s+uq_holiday_operation_decision_scope/i.test(v19), "v019 deve possuir índice único idempotente para decisões.");
assert(!/\bpin_hash\b|\bpin_code\b|add\s+column\s+if\s+not\s+exists\s+pin\b/i.test(v19), "A migration v019 não pode alterar PIN ou pin_hash.");
assert(/create\s+table\s+if\s+not\s+exists\s+public\.branch_operating_hours/i.test(v20), "A v020 deve criar horários de filial.");
assert(/create\s+table\s+if\s+not\s+exists\s+public\.shift_templates/i.test(v20), "A v020 deve criar modelos de turno.");
assert(/create\s+or\s+replace\s+function\s+public\.approve_shift_request_v020/i.test(v20), "A v020 deve aplicar aprovações de troca de forma transacional.");
assert(!/\bdelete\s+from\b|\btruncate\b|\bdrop\s+table\b|\bdrop\s+column\b/i.test(v20), "A migration v020 não pode apagar dados ou estruturas.");
assert(!/\bpin_hash\b|\bpin_code\b|alter\s+table\s+public\.employees\s+.*\bpin\b/i.test(v20), "A migration v020 não pode alterar PIN ou pin_hash.");
assert(/create\s+or\s+replace\s+function\s+public\.replace_payroll_items_v021/i.test(v21), "A v021 deve substituir a folha de forma transacional.");
assert(/create\s+or\s+replace\s+function\s+public\.save_work_schedule_v021/i.test(v21), "A v021 deve salvar escala e intervalos de forma transacional.");
assert(/revoke\s+all\s+on\s+function\s+public\.approve_shift_request_v020/i.test(v21), "A v021 deve revogar execução pública dos RPCs SECURITY DEFINER.");
assert(!/\b(delete\s+from|truncate)\s+public\.(employees|time_entries|employee_salary_history|payroll_periods)\b/i.test(v21), "A v021 não pode apagar funcionários, pontos, salários ou períodos de folha.");
assert(!/\bdrop\s+(table|column)\b/i.test(v21), "A v021 não pode remover tabelas ou colunas.");
assert(!/\bpin_hash\b|\bpin_code\b|alter\s+table\s+public\.employees\s+.*\bpin\b/i.test(v21), "A v021 não pode alterar PIN ou pin_hash.");
assert(/^\s*begin\s*;/im.test(v22) && /^\s*commit\s*;/im.test(v22), "A v2.2 deve executar dentro de uma transação explícita.");
assert(/migration 020/i.test(v22), "A v2.2 deve verificar sua migration predecessora.");
assert(/create\s+or\s+replace\s+function\s+public\.create_employee_v220/i.test(v22), "A v2.2 deve criar funcionário de forma transacional.");
assert(/create\s+or\s+replace\s+function\s+public\.update_employee_v220/i.test(v22), "A v2.2 deve atualizar funcionário e histórico salarial de forma transacional.");
assert(/create\s+or\s+replace\s+function\s+public\.bulk_update_employees_v220/i.test(v22), "A v2.2 deve aplicar alterações em lote de forma transacional.");
assert(/create\s+or\s+replace\s+function\s+public\.adjust_time_entry_v220/i.test(v22), "A v2.2 deve ajustar pontos de forma transacional.");
assert(/create\s+or\s+replace\s+function\s+public\.save_work_schedule_v220/i.test(v22), "A v2.2 deve versionar escalas publicadas.");
assert(/create\s+or\s+replace\s+function\s+public\.save_flexible_week_v220/i.test(v22), "A v2.2 deve salvar a semana flexível de forma transacional.");
assert(/rotation_cycle_days/i.test(v22) && /rotation_anchor_date/i.test(v22), "A v2.2 deve oferecer ciclos de revezamento.");
assert(/applied_schedule_id/i.test(v22) && /schedule_snapshot/i.test(v22), "A v2.2 deve registrar a escala efetivamente aplicada ao ponto.");
assert(!/\b(delete\s+from|truncate)\s+public\.(employees|time_entries|employee_salary_history|payroll_periods|branches)\b/i.test(v22), "A v2.2 não pode apagar funcionários, pontos, salários, folhas ou filiais.");
assert(!/\bdrop\s+(table|column)\b/i.test(v22), "A v2.2 não pode remover tabelas ou colunas.");
assert(!/\bupdate\s+public\.branches\b/i.test(v22), "A v2.2 não pode alterar a matriz, filiais ou suas coordenadas GPS.");
assert(/latitude[\s\S]*longitude[\s\S]*radius_meters/i.test(v22), "A v2.2 deve documentar a preservação dos dados de geolocalização.");
assert(/revoke\s+all\s+on\s+function\s+public\.save_flexible_week_v220/i.test(v22), "A v2.2 deve revogar execução pública dos RPCs SECURITY DEFINER.");
assert(/^\s*begin\s*;/im.test(v23) && /^\s*commit\s*;/im.test(v23), "A v2.3 deve executar dentro de uma transação explícita.");
assert(/create\s+or\s+replace\s+function\s+public\.register_time_entry_v230/i.test(v23), "A v2.3 deve registrar o ponto de forma atômica.");
assert(/pg_advisory_xact_lock/i.test(v23), "A v2.3 deve serializar batidas concorrentes.");
assert(/create\s+or\s+replace\s+function\s+public\.create_manual_time_entry_v230/i.test(v23), "A v2.3 deve criar pontos manuais com auditoria transacional.");
assert(/create\s+or\s+replace\s+function\s+public\.adjust_time_entry_v230/i.test(v23), "A v2.3 deve serializar ajustes concorrentes.");
assert(/create\s+or\s+replace\s+function\s+public\.apply_employee_import_v230/i.test(v23), "A v2.3 deve aplicar importações com rollback integral.");
assert(/employees_document_unique_v230/i.test(v23), "A v2.3 deve proteger documentos futuros contra duplicidade concorrente.");
assert(/not\s+valid/i.test(v23), "As novas restrições de GPS devem preservar as linhas antigas.");
assert(!/\b(delete\s+from|truncate)\s+public\.(employees|time_entries|employee_salary_history|payroll_periods|branches)\b/i.test(v23), "A v2.3 não pode apagar funcionários, pontos, salários, folhas ou filiais.");
assert(!/\bdrop\s+(table|column)\b/i.test(v23), "A v2.3 não pode remover tabelas ou colunas.");
assert(!/\bupdate\s+public\.branches\b/i.test(v23), "A v2.3 não pode alterar endereços nem coordenadas GPS existentes.");
for (const [filename, sql] of [
  [v24SchemaPath, v24Schema],
  [v24PayrollPath, v24Payroll],
  [v24ContractPath, v24Contract],
  [v24LedgerPath, v24Ledger],
  [v24AdjustmentPath, v24Adjustment],
  [v24RuleVersionPath, v24RuleVersion]
]) {
  assert(/^\s*begin\s*;/im.test(sql) && /^\s*commit\s*;/im.test(sql), `${filename}: a migration v2.4 deve ser transacional.`);
  assert(!/\btruncate\b|\bdrop\s+(table|column)\b/i.test(sql), `${filename}: não pode truncar nem remover tabelas/colunas.`);
  assert(!/\b(delete\s+from|update)\s+public\.(time_entries|employee_salary_history|branches)\b/i.test(sql), `${filename}: não pode apagar/alterar pontos, salários ou filiais existentes.`);
  assert(!/\bpin_hash\b|\bpin_code\b/i.test(sql), `${filename}: não pode acessar PIN ou pin_hash.`);
}
for (const [filename, sql] of [
  [v24SchemaPath, v24Schema],
  [v24PayrollPath, v24Payroll],
  [v24LedgerPath, v24Ledger],
  [v24AdjustmentPath, v24Adjustment],
  [v24RuleVersionPath, v24RuleVersion]
]) {
  assert(!/\b(delete\s+from|update)\s+public\.employees\b/i.test(sql), `${filename}: a migration não pode alterar funcionários existentes.`);
}
assert(/create\s+table\s+if\s+not\s+exists\s+public\.payroll_item_rubrics/i.test(v24Schema), "A v2.4 deve criar rubricas explicáveis.");
assert(/'draft'/i.test(v24Schema) && /requires_accounting_approval/i.test(v24Schema), "Tabelas legais devem nascer em rascunho para homologação contábil.");
assert(/where\s+payroll_period_id\s*=\s*payroll_uuid/i.test(v24Payroll), "A substituição da folha deve limitar deletes ao período recalculado.");
assert(/pg_advisory_xact_lock/i.test(v24Payroll), "A folha v2.4 deve serializar recálculos concorrentes.");
assert(/if\s+saved_rule\.status\s*=\s*'homologated'/i.test(v24Contract), "Rascunho contratual não pode alterar a regra vigente.");
assert(/before\s+update\s+or\s+delete\s+on\s+public\.hour_bank_movements/i.test(v24Ledger), "Banco de horas deve ser um livro-razão imutável.");
assert(/apply_payroll_adjustment_v240/i.test(v24Adjustment) && /payroll_item_rubrics/i.test(v24Adjustment), "Ajustes devem gerar rubrica auditável e transacional.");
assert(/'2\.4\.0'/i.test(v24Adjustment), "A release 2.4.0 deve ser registrada.");
assert(/create\s+or\s+replace\s+function\s+public\.create_payroll_rule_version_v240/i.test(v24RuleVersion), "Novas regras devem versionar e encerrar a vigência anterior de forma transacional.");
assert(/effective_until\s*=\s*starts_on\s*-\s*1/i.test(v24RuleVersion), "A nova regra deve encerrar a anterior sem apagar histórico.");
for (const [filename, sql] of [
  [v241PayrollFixPath, v241PayrollFix],
  [v242ClockIntegrityPath, v242ClockIntegrity]
]) {
  assert(/^\s*begin\s*;/im.test(sql) && /^\s*commit\s*;/im.test(sql), `${filename}: o hotfix deve ser transacional.`);
  assert(!/\btruncate\b|\bdrop\s+(table|column)\b/i.test(sql), `${filename}: não pode truncar nem remover tabelas/colunas.`);
  assert(!/\b(delete\s+from|update)\s+public\.(employees|time_entries|employee_salary_history|branches)\b/i.test(sql), `${filename}: não pode apagar/alterar funcionários, pontos, salários ou filiais.`);
  assert(!/\bpin_hash\b|\bpin_code\b/i.test(sql), `${filename}: não pode acessar PIN ou pin_hash.`);
}
assert(/create\s+or\s+replace\s+function\s+public\.replace_payroll_v240/i.test(v241PayrollFix), "A v2.4.1 deve corrigir a folha transacional.");
assert(/closure_checklist[\s\S]*coalesce/i.test(v241PayrollFix), "A v2.4.1 deve normalizar o checklist obrigatório.");
assert(/create\s+or\s+replace\s+function\s+public\.register_time_entry_v242/i.test(v242ClockIntegrity), "A v2.4.2 deve registrar o ponto de forma atômica.");
assert(/employee_branch_authorizations[\s\S]*work_schedules/i.test(v242ClockIntegrity), "A v2.4.2 deve aceitar autorização explícita ou escala publicada.");
assert(/pg_advisory_xact_lock/i.test(v242ClockIntegrity), "A v2.4.2 deve serializar batidas concorrentes.");

console.log("Migrations até v2.4.2 verificadas: escala/filial/ponto integrados e funcionários, salários, pontos, PINs, filiais e GPS preservados.");
