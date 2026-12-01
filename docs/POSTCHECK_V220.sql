-- Execute no SQL Editor do Supabase DEPOIS da migration v2.2.
-- Compare contagens e assinaturas com o PRECHECK_V220.sql.

select version, migration_name, applied_at, preservation_note
from public.system_releases
where version = '2.2.0';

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

select
  to_regprocedure('public.create_employee_v220(jsonb,text,jsonb,uuid)') is not null as cadastro_transacional,
  to_regprocedure('public.update_employee_v220(uuid,jsonb,uuid,date,text,text)') is not null as atualizacao_transacional,
  to_regprocedure('public.adjust_time_entry_v220(uuid,jsonb,uuid)') is not null as ajuste_ponto_transacional,
  to_regprocedure('public.save_flexible_week_v220(uuid,uuid,date,date,text,jsonb,uuid,boolean,text)') is not null as semana_flexivel;
