-- Compare as contagens e coordenadas com PRECHECK_V230.sql.
select 'employees' as entity, count(*)::bigint as total from public.employees
union all select 'salary_history', count(*) from public.employee_salary_history
union all select 'time_entries', count(*) from public.time_entries
union all select 'payroll_periods', count(*) from public.payroll_periods
union all select 'payroll_items', count(*) from public.payroll_items
union all select 'branches', count(*) from public.branches
order by entity;

select id, name, address, latitude, longitude, allowed_radius_meters,
       geolocation_status, gps_ready
from public.branches
order by id;

select version, migration_name, applied_at, preservation_note
from public.system_releases
where version = '2.3.0';

select
  to_regprocedure('public.register_time_entry_v230(jsonb)') is not null as public_clock_atomic,
  to_regprocedure('public.create_manual_time_entry_v230(jsonb,uuid)') is not null as manual_clock_atomic,
  to_regprocedure('public.adjust_time_entry_v230(uuid,jsonb,uuid)') is not null as adjustment_atomic,
  to_regprocedure('public.apply_employee_import_v230(jsonb,uuid)') is not null as import_atomic;
