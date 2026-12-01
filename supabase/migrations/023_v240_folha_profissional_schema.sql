-- v2.4.0 — Estrutura profissional de folha, rubricas e regras versionadas.
-- MIGRAÇÃO INCREMENTAL E NÃO DESTRUTIVA.
-- Não remove, recria, trunca nem atualiza funcionários, salários, pontos,
-- escalas, folhas históricas, filiais, endereços ou coordenadas GPS.

begin;

do $$
begin
  if to_regclass('public.system_releases') is null
    or not exists (select 1 from public.system_releases where version = '2.3.0')
  then
    raise exception 'Pré-requisito ausente: aplique primeiro a migration 022_v230_atomicidade_homologacao.sql';
  end if;
end $$;

alter type public.payroll_status add value if not exists 'attendance_pending';
alter type public.payroll_status add value if not exists 'calculated';
alter type public.payroll_status add value if not exists 'hr_approved';
alter type public.payroll_status add value if not exists 'financial_approved';

create table if not exists public.collective_agreements (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  registration_number text,
  description text,
  source_url text,
  effective_from date not null,
  effective_until date,
  status text not null default 'draft'
    check (status in ('draft', 'homologated', 'inactive')),
  homologated_by uuid references public.admin_users(id) on delete set null,
  homologated_at timestamptz,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (effective_until is null or effective_until >= effective_from)
);

create table if not exists public.payroll_rule_sets (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  branch_id uuid references public.branches(id) on delete set null,
  collective_agreement_id uuid references public.collective_agreements(id) on delete set null,
  effective_from date not null,
  effective_until date,
  regular_overtime_multiplier numeric(8,4) not null default 1.5,
  holiday_overtime_multiplier numeric(8,4) not null default 2,
  sunday_overtime_multiplier numeric(8,4) not null default 2,
  night_additional_rate numeric(8,4) not null default 20,
  night_start_time time not null default '22:00',
  night_end_time time not null default '05:00',
  night_hour_minutes numeric(8,2) not null default 52.5,
  fgts_rate numeric(8,4) not null default 8 check (fgts_rate >= 0 and fgts_rate <= 100),
  salary_proration_method text not null default 'calendar_period'
    check (salary_proration_method in ('fixed_30', 'calendar_period', 'eligible_days')),
  absence_day_divisor numeric(8,2),
  status text not null default 'draft'
    check (status in ('draft', 'homologated', 'inactive')),
  version integer not null default 1 check (version > 0),
  rules jsonb not null default '{}'::jsonb,
  homologated_by uuid references public.admin_users(id) on delete set null,
  homologated_at timestamptz,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (effective_until is null or effective_until >= effective_from),
  check (regular_overtime_multiplier >= 1),
  check (holiday_overtime_multiplier >= 1),
  check (sunday_overtime_multiplier >= 1),
  check (night_additional_rate >= 0),
  check (night_hour_minutes > 0 and night_hour_minutes <= 60)
);

create unique index if not exists uq_payroll_rule_sets_scope_version
  on public.payroll_rule_sets (
    coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(collective_agreement_id, '00000000-0000-0000-0000-000000000000'::uuid),
    effective_from,
    version
  );
create index if not exists idx_payroll_rule_sets_effective
  on public.payroll_rule_sets(status, effective_from, effective_until, branch_id);

create table if not exists public.payroll_rule_versions (
  id uuid primary key default gen_random_uuid(),
  rule_set_id uuid not null references public.payroll_rule_sets(id) on delete cascade,
  version integer not null check (version > 0),
  snapshot jsonb not null,
  change_reason text not null,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (rule_set_id, version)
);

create table if not exists public.employee_contract_rules (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  payroll_rule_set_id uuid references public.payroll_rule_sets(id) on delete set null,
  collective_agreement_id uuid references public.collective_agreements(id) on delete set null,
  salary_hour_divisor numeric(8,2) not null check (salary_hour_divisor > 0),
  salary_day_divisor numeric(8,2) not null default 30 check (salary_day_divisor > 0),
  weekly_hours numeric(8,2) check (weekly_hours > 0),
  monthly_hours numeric(8,2) check (monthly_hours > 0),
  fgts_rate numeric(8,4) check (fgts_rate >= 0 and fgts_rate <= 100),
  effective_from date not null,
  effective_until date,
  version integer not null default 1 check (version > 0),
  status text not null default 'homologated'
    check (status in ('draft', 'homologated', 'inactive')),
  change_reason text not null,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (effective_until is null or effective_until >= effective_from),
  unique (employee_id, version)
);
create index if not exists idx_employee_contract_rules_effective
  on public.employee_contract_rules(employee_id, status, effective_from, effective_until);

alter table public.employees
  add column if not exists salary_hour_divisor numeric(8,2),
  add column if not exists salary_day_divisor numeric(8,2),
  add column if not exists weekly_hours numeric(8,2),
  add column if not exists monthly_hours numeric(8,2),
  add column if not exists fgts_rate numeric(8,4),
  add column if not exists collective_agreement_id uuid references public.collective_agreements(id) on delete set null,
  add column if not exists payroll_rule_set_id uuid references public.payroll_rule_sets(id) on delete set null;

alter table public.payroll_rule_sets
  add column if not exists fgts_rate numeric(8,4) not null default 8;

alter table public.employee_contract_rules
  add column if not exists fgts_rate numeric(8,4);

alter table public.employee_salary_history
  add column if not exists salary_hour_divisor numeric(8,2),
  add column if not exists salary_day_divisor numeric(8,2),
  add column if not exists weekly_hours numeric(8,2),
  add column if not exists monthly_hours numeric(8,2),
  add column if not exists payroll_rule_set_id uuid references public.payroll_rule_sets(id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'employees_salary_divisors_v240'
      and conrelid = 'public.employees'::regclass
  ) then
    alter table public.employees
      add constraint employees_salary_divisors_v240
      check (
        (salary_hour_divisor is null or salary_hour_divisor > 0)
        and (salary_day_divisor is null or salary_day_divisor > 0)
        and (weekly_hours is null or weekly_hours > 0)
        and (monthly_hours is null or monthly_hours > 0)
        and (fgts_rate is null or (fgts_rate >= 0 and fgts_rate <= 100))
      ) not valid;
  end if;
end $$;

create table if not exists public.payroll_legal_tables (
  id uuid primary key default gen_random_uuid(),
  table_type text not null
    check (table_type in ('inss_employee', 'irrf_monthly', 'fgts', 'salary_family', 'minimum_wage', 'employer_charge', 'other')),
  name text not null,
  competence_start date not null,
  competence_end date,
  version text not null,
  source_url text not null,
  published_at date,
  status text not null default 'draft'
    check (status in ('draft', 'homologated', 'inactive')),
  metadata jsonb not null default '{}'::jsonb,
  checksum text,
  homologated_by uuid references public.admin_users(id) on delete set null,
  homologated_at timestamptz,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (competence_end is null or competence_end >= competence_start),
  unique (table_type, competence_start, version)
);

create table if not exists public.payroll_legal_brackets (
  id uuid primary key default gen_random_uuid(),
  legal_table_id uuid not null references public.payroll_legal_tables(id) on delete cascade,
  minimum_value numeric(14,2) not null default 0,
  maximum_value numeric(14,2),
  rate numeric(10,6) not null default 0,
  deduction numeric(14,2) not null default 0,
  fixed_value numeric(14,2),
  sequence integer not null check (sequence > 0),
  metadata jsonb not null default '{}'::jsonb,
  check (maximum_value is null or maximum_value >= minimum_value),
  unique (legal_table_id, sequence)
);

create index if not exists idx_payroll_legal_tables_effective
  on public.payroll_legal_tables(table_type, status, competence_start, competence_end);

create table if not exists public.payroll_rubrics (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  description text,
  nature text not null check (nature in ('earning', 'discount', 'informational')),
  calculation_type text not null
    check (calculation_type in ('fixed', 'percentage', 'quantity', 'formula', 'manual')),
  fixed_value numeric(14,2),
  percentage numeric(10,6),
  formula text,
  incidence_inss boolean not null default false,
  incidence_irrf boolean not null default false,
  incidence_fgts boolean not null default false,
  esocial_nature_code text,
  branch_id uuid references public.branches(id) on delete set null,
  collective_agreement_id uuid references public.collective_agreements(id) on delete set null,
  effective_from date not null default current_date,
  effective_until date,
  priority integer not null default 100,
  rounding_scale integer not null default 2 check (rounding_scale between 0 and 6),
  active boolean not null default true,
  homologation_status text not null default 'draft'
    check (homologation_status in ('draft', 'homologated', 'inactive')),
  created_by uuid references public.admin_users(id) on delete set null,
  homologated_by uuid references public.admin_users(id) on delete set null,
  homologated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (effective_until is null or effective_until >= effective_from)
);

create unique index if not exists uq_payroll_rubrics_scope_code
  on public.payroll_rubrics (
    code,
    coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid),
    effective_from
  );

alter table public.payroll_events
  add column if not exists branch_id uuid references public.branches(id) on delete set null,
  add column if not exists formula text,
  add column if not exists incidence_inss boolean not null default false,
  add column if not exists incidence_irrf boolean not null default false,
  add column if not exists incidence_fgts boolean not null default false,
  add column if not exists esocial_nature_code text,
  add column if not exists effective_from date not null default current_date,
  add column if not exists effective_until date,
  add column if not exists homologation_status text not null default 'draft';

alter table public.payroll_event_entries
  add column if not exists status text not null default 'approved',
  add column if not exists approved_by uuid references public.admin_users(id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists calculation_snapshot jsonb not null default '{}'::jsonb;

alter table public.overtime_reviews
  add column if not exists category text not null default 'regular_overtime',
  add column if not exists multiplier numeric(8,4),
  add column if not exists calculated_amount numeric(14,2),
  add column if not exists approved_amount numeric(14,2),
  add column if not exists amount_override_reason text,
  add column if not exists rule_set_id uuid references public.payroll_rule_sets(id) on delete set null,
  add column if not exists rule_version integer,
  add column if not exists schedule_snapshot jsonb not null default '{}'::jsonb;

alter table public.payroll_items
  add column if not exists gross_earnings numeric(14,2) not null default 0,
  add column if not exists total_discounts numeric(14,2) not null default 0,
  add column if not exists inss_base numeric(14,2) not null default 0,
  add column if not exists inss_amount numeric(14,2) not null default 0,
  add column if not exists irrf_base numeric(14,2) not null default 0,
  add column if not exists irrf_amount numeric(14,2) not null default 0,
  add column if not exists fgts_base numeric(14,2) not null default 0,
  add column if not exists fgts_amount numeric(14,2) not null default 0,
  add column if not exists employer_cost numeric(14,2) not null default 0,
  add column if not exists salary_hour_divisor numeric(8,2),
  add column if not exists calculation_version text not null default 'legacy',
  add column if not exists legal_tables_snapshot jsonb not null default '{}'::jsonb;

create table if not exists public.payroll_item_rubrics (
  id uuid primary key default gen_random_uuid(),
  payroll_period_id uuid not null references public.payroll_periods(id) on delete cascade,
  payroll_item_id uuid references public.payroll_items(id) on delete cascade,
  employee_id uuid not null references public.employees(id),
  branch_id uuid not null references public.branches(id),
  rubric_id uuid references public.payroll_rubrics(id) on delete set null,
  event_entry_id uuid references public.payroll_event_entries(id) on delete set null,
  code text not null,
  name text not null,
  nature text not null check (nature in ('earning', 'discount', 'informational')),
  quantity numeric(14,4) not null default 1,
  reference_value numeric(14,4) not null default 0,
  percentage numeric(10,6),
  calculation_base numeric(14,2) not null default 0,
  amount numeric(14,2) not null default 0,
  incidence_inss boolean not null default false,
  incidence_irrf boolean not null default false,
  incidence_fgts boolean not null default false,
  esocial_nature_code text,
  source_type text not null,
  source_id text,
  line_key text not null,
  rule_version text,
  calculation_details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (payroll_period_id, employee_id, line_key)
);

create index if not exists idx_payroll_item_rubrics_period_employee
  on public.payroll_item_rubrics(payroll_period_id, employee_id, nature);
create index if not exists idx_payroll_item_rubrics_incidence
  on public.payroll_item_rubrics(payroll_period_id, incidence_inss, incidence_irrf, incidence_fgts);

create table if not exists public.payroll_calculation_runs (
  id uuid primary key default gen_random_uuid(),
  payroll_period_id uuid not null references public.payroll_periods(id) on delete cascade,
  request_id text not null,
  status text not null default 'running'
    check (status in ('running', 'completed', 'failed', 'superseded')),
  calculation_version text not null,
  input_hash text,
  output_hash text,
  employees_count integer not null default 0,
  warnings_count integer not null default 0,
  errors_count integer not null default 0,
  summary jsonb not null default '{}'::jsonb,
  error_message text,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  created_by uuid references public.admin_users(id) on delete set null,
  unique (payroll_period_id, request_id)
);

create table if not exists public.employee_dependents (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  full_name text not null,
  document text,
  birth_date date,
  relationship text,
  irrf_deduction boolean not null default false,
  salary_family_eligible boolean not null default false,
  effective_from date not null default current_date,
  effective_until date,
  active boolean not null default true,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (effective_until is null or effective_until >= effective_from)
);

create table if not exists public.employee_benefits (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete set null,
  rubric_id uuid references public.payroll_rubrics(id) on delete set null,
  name text not null,
  amount numeric(14,2),
  percentage numeric(10,6),
  starts_on date not null,
  ends_on date,
  active boolean not null default true,
  notes text,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on is null or ends_on >= starts_on)
);

create table if not exists public.employee_recurring_events (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  branch_id uuid not null references public.branches(id),
  event_id uuid not null references public.payroll_events(id),
  quantity numeric(14,4) not null default 1,
  reference_value numeric(14,2) not null default 0,
  starts_on date not null,
  ends_on date,
  active boolean not null default true,
  notes text,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on is null or ends_on >= starts_on)
);

create table if not exists public.payroll_adjustments (
  id uuid primary key default gen_random_uuid(),
  payroll_period_id uuid not null references public.payroll_periods(id) on delete cascade,
  payroll_item_id uuid references public.payroll_items(id) on delete cascade,
  employee_id uuid not null references public.employees(id),
  field_name text not null,
  previous_value jsonb,
  new_value jsonb not null,
  reason text not null,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.payroll_reconciliations (
  id uuid primary key default gen_random_uuid(),
  payroll_period_id uuid not null references public.payroll_periods(id) on delete cascade,
  source_name text not null,
  source_total numeric(14,2) not null,
  system_total numeric(14,2) not null,
  difference numeric(14,2) not null,
  status text not null default 'pending'
    check (status in ('pending', 'matched', 'explained', 'rejected')),
  notes text,
  reconciled_by uuid references public.admin_users(id) on delete set null,
  reconciled_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.payroll_exports (
  id uuid primary key default gen_random_uuid(),
  payroll_period_id uuid not null references public.payroll_periods(id) on delete cascade,
  export_type text not null,
  format text not null,
  status text not null default 'generated',
  file_hash text,
  snapshot jsonb not null default '{}'::jsonb,
  generated_by uuid references public.admin_users(id) on delete set null,
  generated_at timestamptz not null default now()
);

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'collective_agreements', 'payroll_rule_sets', 'payroll_rule_versions',
    'employee_contract_rules',
    'payroll_legal_tables', 'payroll_legal_brackets', 'payroll_rubrics',
    'payroll_item_rubrics', 'payroll_calculation_runs', 'employee_dependents',
    'employee_benefits', 'employee_recurring_events', 'payroll_adjustments',
    'payroll_reconciliations', 'payroll_exports'
  ]
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('drop policy if exists %I on public.%I', 'v240 financial read', table_name);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.has_financial_permission())',
      'v240 financial read', table_name
    );
    execute format('drop policy if exists %I on public.%I', 'v240 financial write', table_name);
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.has_financial_permission()) with check (public.has_financial_permission())',
      'v240 financial write', table_name
    );
  end loop;
end $$;

drop trigger if exists collective_agreements_updated_at on public.collective_agreements;
create trigger collective_agreements_updated_at
before update on public.collective_agreements
for each row execute function public.set_updated_at();

drop trigger if exists payroll_rule_sets_updated_at on public.payroll_rule_sets;
create trigger payroll_rule_sets_updated_at
before update on public.payroll_rule_sets
for each row execute function public.set_updated_at();

drop trigger if exists payroll_legal_tables_updated_at on public.payroll_legal_tables;
create trigger payroll_legal_tables_updated_at
before update on public.payroll_legal_tables
for each row execute function public.set_updated_at();

drop trigger if exists payroll_rubrics_updated_at on public.payroll_rubrics;
create trigger payroll_rubrics_updated_at
before update on public.payroll_rubrics
for each row execute function public.set_updated_at();

-- Parâmetros oficiais de referência de 2026 entram como RASCUNHO.
-- Só participam da folha após homologação explícita da contabilidade no painel.
with inserted as (
  insert into public.payroll_legal_tables (
    table_type, name, competence_start, version, source_url, published_at, status, metadata
  ) values (
    'inss_employee',
    'INSS empregado 2026 — conferir e homologar',
    '2026-01-01',
    'MPS-MF-13-2026',
    'https://www.gov.br/inss/pt-br/direitos-e-deveres/inscricao-e-contribuicao/tabela-de-contribuicao-mensal',
    '2026-01-09',
    'draft',
    '{"currency":"BRL","rate_unit":"percent","requires_accounting_approval":true}'::jsonb
  )
  on conflict (table_type, competence_start, version) do nothing
  returning id
), table_row as (
  select id from inserted
  union all
  select id from public.payroll_legal_tables
  where table_type = 'inss_employee' and competence_start = '2026-01-01' and version = 'MPS-MF-13-2026'
  limit 1
)
insert into public.payroll_legal_brackets (legal_table_id, minimum_value, maximum_value, rate, deduction, sequence)
select id, values.minimum_value, values.maximum_value, values.rate, 0, values.sequence
from table_row
cross join (values
  (0::numeric, 1621.00::numeric, 7.5::numeric, 1),
  (1621.01::numeric, 2902.84::numeric, 9::numeric, 2),
  (2902.85::numeric, 4354.27::numeric, 12::numeric, 3),
  (4354.28::numeric, 8475.55::numeric, 14::numeric, 4)
) as values(minimum_value, maximum_value, rate, sequence)
on conflict (legal_table_id, sequence) do nothing;

with inserted as (
  insert into public.payroll_legal_tables (
    table_type, name, competence_start, version, source_url, published_at, status, metadata
  ) values (
    'irrf_monthly',
    'IRRF mensal 2026 — conferir e homologar',
    '2026-01-01',
    'RFB-2026',
    'https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas/2026',
    '2025-11-26',
    'draft',
    '{"currency":"BRL","rate_unit":"percent","dependent_deduction":189.59,"simplified_deduction":607.20,"reduction_rules":{"zero_until":5000,"transition_until":7350,"transition_fixed":978.62,"transition_factor":0.133145},"requires_accounting_approval":true}'::jsonb
  )
  on conflict (table_type, competence_start, version) do nothing
  returning id
), table_row as (
  select id from inserted
  union all
  select id from public.payroll_legal_tables
  where table_type = 'irrf_monthly' and competence_start = '2026-01-01' and version = 'RFB-2026'
  limit 1
)
insert into public.payroll_legal_brackets (legal_table_id, minimum_value, maximum_value, rate, deduction, sequence)
select id, values.minimum_value, values.maximum_value, values.rate, values.deduction, values.sequence
from table_row
cross join (values
  (0::numeric, 2428.80::numeric, 0::numeric, 0::numeric, 1),
  (2428.81::numeric, 2826.65::numeric, 7.5::numeric, 182.16::numeric, 2),
  (2826.66::numeric, 3751.05::numeric, 15::numeric, 394.16::numeric, 3),
  (3751.06::numeric, 4664.68::numeric, 22.5::numeric, 675.49::numeric, 4),
  (4664.69::numeric, null::numeric, 27.5::numeric, 908.73::numeric, 5)
) as values(minimum_value, maximum_value, rate, deduction, sequence)
on conflict (legal_table_id, sequence) do nothing;

insert into public.payroll_legal_tables (
  table_type, name, competence_start, version, source_url, status, metadata
) values (
  'fgts',
  'FGTS mensal padrão — conferir contrato e homologar',
  '2026-01-01',
  'FGTS-DIGITAL-2026',
  'https://www.gov.br/trabalho-e-emprego/pt-br/servicos/empregador/fgtsdigital',
  'draft',
  '{"currency":"BRL","rate":8,"rate_unit":"percent","requires_contract_validation":true,"requires_accounting_approval":true}'::jsonb
)
on conflict (table_type, competence_start, version) do nothing;

comment on table public.payroll_item_rubrics is
  'Linhas financeiras explicáveis por funcionário. Cada centavo registra fonte, base, taxa e regra.';
comment on table public.payroll_legal_tables is
  'Parâmetros legais versionados. Apenas status homologated participa do cálculo oficial.';
comment on table public.payroll_calculation_runs is
  'Histórico idempotente das execuções da folha profissional v2.4.';

commit;
