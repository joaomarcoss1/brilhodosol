-- Execute após a migration 028 e compare com PRECHECK_V240.sql.

select 'employees' as entity, count(*)::bigint as total from public.employees
union all select 'salary_history', count(*) from public.employee_salary_history
union all select 'time_entries', count(*) from public.time_entries
union all select 'payroll_periods', count(*) from public.payroll_periods
union all select 'payroll_items', count(*) from public.payroll_items
union all select 'hour_bank_movements', count(*) from public.hour_bank_movements
union all select 'branches', count(*) from public.branches
order by entity;

select id, name, address, latitude, longitude, allowed_radius_meters,
       geolocation_status, gps_ready
from public.branches
order by id;

select id, employee_id, monthly_salary, daily_rate, valid_from, valid_until
from public.employee_salary_history
order by employee_id, valid_from;

select version, migration_name, applied_at, preservation_note
from public.system_releases
where version = '2.4.0';

select
  to_regclass('public.payroll_item_rubrics') is not null as rubrics_ready,
  to_regclass('public.payroll_legal_tables') is not null as legal_tables_ready,
  to_regprocedure('public.replace_payroll_v240(uuid,uuid,jsonb,jsonb,jsonb)') is not null as payroll_atomic,
  to_regprocedure('public.save_employee_contract_rule_v240(uuid,uuid,jsonb)') is not null as contract_versioning,
  to_regprocedure('public.apply_payroll_adjustment_v240(uuid,uuid,numeric,text,text)') is not null as adjustment_atomic,
  to_regprocedure('public.create_payroll_rule_version_v240(uuid,jsonb)') is not null as rule_versioning;

select table_type, version, status, competence_start, source_url
from public.payroll_legal_tables
order by table_type, competence_start;

-- Resultado esperado antes da conferência contábil: as referências legais
-- novas permanecem em "draft", nunca homologated automaticamente.
