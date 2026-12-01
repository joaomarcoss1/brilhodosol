-- Execute e salve o resultado ANTES das migrations 023 a 028.
-- Este script é somente leitura.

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

select version, migration_name, applied_at
from public.system_releases
order by applied_at;
