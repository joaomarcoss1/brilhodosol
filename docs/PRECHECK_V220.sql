-- Execute no SQL Editor do Supabase ANTES da migration v2.2.
-- Exporte o resultado para comparação. Este script é somente leitura.

select
  to_regprocedure('public.save_work_schedule_v021(uuid,jsonb,jsonb,uuid)') is not null
    as migration_v021_presente,
  current_database() as banco,
  now() as verificado_em;

select 'employees' as entidade, count(*)::bigint as total from public.employees
union all select 'employee_salary_history', count(*) from public.employee_salary_history
union all select 'time_entries', count(*) from public.time_entries
union all select 'payroll_periods', count(*) from public.payroll_periods
union all select 'payroll_items', count(*) from public.payroll_items
union all select 'work_schedules', count(*) from public.work_schedules
union all select 'absence_justifications', count(*) from public.absence_justifications
union all select 'hour_bank_movements', count(*) from public.hour_bank_movements
union all select 'audit_logs', count(*) from public.audit_logs
union all select 'branches', count(*) from public.branches
order by entidade;

select
  count(*) filter (where active) as funcionarios_ativos,
  count(*) filter (where pin_hash is not null and pin_hash <> '') as funcionarios_com_pin,
  coalesce(sum(monthly_salary), 0) as soma_salarios_atuais,
  coalesce(sum(daily_rate), 0) as soma_diarias_atuais
from public.employees;

select
  md5(coalesce(string_agg(
    concat_ws('|', id::text, full_name, branch_id::text, active::text,
      monthly_salary::text, coalesce(daily_rate::text, 'NULL'), pin_hash),
    E'\n' order by id
  ), '')) as assinatura_funcionarios
from public.employees;

select
  md5(coalesce(string_agg(
    concat_ws('|', id::text, name, type::text, address, latitude::text,
      longitude::text, allowed_radius_meters::text, active::text),
    E'\n' order by id
  ), '')) as assinatura_filiais_gps
from public.branches;

select
  md5(coalesce(string_agg(
    concat_ws('|', id::text, employee_id::text, entry_date::text,
      action::text, entry_timestamp::text, status::text),
    E'\n' order by id
  ), '')) as assinatura_pontos
from public.time_entries;
