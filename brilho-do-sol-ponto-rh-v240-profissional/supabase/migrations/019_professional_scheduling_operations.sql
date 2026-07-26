-- v020 - Operacao profissional de horarios, turnos, escalas, intervalos e cobertura.
-- IMPORTANTE: migration exclusivamente incremental. Nao remove, recria ou limpa
-- funcionarios, PINs, pontos, folhas, filiais ou qualquer dado operacional existente.

alter type public.time_action add value if not exists 'start_break';
alter type public.time_action add value if not exists 'end_break';

create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid references public.branches(id) on delete cascade,
  name text not null,
  code text,
  active boolean not null default true,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_departments_branch_name
  on public.departments(coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

alter table public.employees
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists overtime_destination text not null default 'pay';

insert into public.departments(branch_id, name, code, active)
select distinct
  employee.branch_id,
  trim(employee.sector),
  upper(regexp_replace(trim(employee.sector), '[^a-zA-Z0-9]+', '_', 'g')),
  true
from public.employees employee
where nullif(trim(employee.sector), '') is not null
on conflict do nothing;

update public.employees employee
set department_id = department.id
from public.departments department
where employee.department_id is null
  and employee.branch_id = department.branch_id
  and lower(trim(employee.sector)) = lower(trim(department.name));

alter table public.overtime_reviews
  add column if not exists destination text not null default 'pay',
  add column if not exists hour_bank_movement_id uuid;

create table if not exists public.branch_operating_hours (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  public_open_time time,
  public_close_time time,
  internal_open_time time,
  internal_close_time time,
  crosses_midnight boolean not null default false,
  is_closed boolean not null default false,
  effective_from date not null default current_date,
  effective_until date,
  created_by uuid references public.admin_users(id) on delete set null,
  updated_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint branch_operating_hours_period_valid
    check (effective_until is null or effective_until >= effective_from),
  constraint branch_operating_hours_times_required
    check (
      is_closed or
      (public_open_time is not null and public_close_time is not null
       and internal_open_time is not null and internal_close_time is not null)
    )
);
create unique index if not exists uq_branch_operating_hours_version
  on public.branch_operating_hours(branch_id, weekday, effective_from);
create index if not exists idx_branch_operating_hours_scope
  on public.branch_operating_hours(branch_id, effective_from, effective_until);

create table if not exists public.branch_operating_exceptions (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  exception_date date not null,
  public_open_time time,
  public_close_time time,
  internal_open_time time,
  internal_close_time time,
  crosses_midnight boolean not null default false,
  is_closed boolean not null default false,
  reason text not null,
  created_by uuid references public.admin_users(id) on delete set null,
  updated_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint branch_operating_exceptions_times_required
    check (
      is_closed or
      (public_open_time is not null and public_close_time is not null
       and internal_open_time is not null and internal_close_time is not null)
    )
);
create unique index if not exists uq_branch_operating_exception_date
  on public.branch_operating_exceptions(branch_id, exception_date);

create table if not exists public.shift_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null,
  branch_id uuid references public.branches(id) on delete cascade,
  department_id uuid references public.departments(id) on delete set null,
  start_time time not null,
  end_time time not null,
  ends_next_day boolean not null default false,
  lunch_start_time time,
  lunch_end_time time,
  lunch_minutes integer not null default 60 check (lunch_minutes between 0 and 360),
  daily_minutes integer not null check (daily_minutes between 1 and 1440),
  entry_tolerance_minutes integer not null default 15 check (entry_tolerance_minutes between 0 and 240),
  exit_tolerance_minutes integer not null default 15 check (exit_tolerance_minutes between 0 and 240),
  overtime_allowed boolean not null default true,
  effective_from date not null default current_date,
  effective_until date,
  active boolean not null default true,
  created_by uuid references public.admin_users(id) on delete set null,
  updated_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shift_templates_period_valid check (effective_until is null or effective_until >= effective_from),
  constraint shift_templates_lunch_pair check (
    (lunch_start_time is null and lunch_end_time is null) or
    (lunch_start_time is not null and lunch_end_time is not null)
  )
);
create unique index if not exists uq_shift_templates_code_scope
  on public.shift_templates(coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(code));
create index if not exists idx_shift_templates_scope
  on public.shift_templates(branch_id, department_id, active);

alter table public.work_schedules
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists shift_template_id uuid references public.shift_templates(id) on delete set null,
  add column if not exists schedule_type text not null default 'recurring',
  add column if not exists ends_next_day boolean not null default false,
  add column if not exists schedule_status text not null default 'published',
  add column if not exists origin text not null default 'legacy',
  add column if not exists work_period_reference date,
  add column if not exists published_at timestamptz,
  add column if not exists published_by uuid references public.admin_users(id) on delete set null,
  add column if not exists created_by uuid references public.admin_users(id) on delete set null,
  add column if not exists updated_by uuid references public.admin_users(id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'overtime_reviews_hour_bank_movement_fkey'
      and conrelid = 'public.overtime_reviews'::regclass
  ) then
    alter table public.overtime_reviews
      add constraint overtime_reviews_hour_bank_movement_fkey
      foreign key (hour_bank_movement_id) references public.hour_bank_movements(id) on delete set null;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'work_schedules_type_valid'
      and conrelid = 'public.work_schedules'::regclass
  ) then
    alter table public.work_schedules
      add constraint work_schedules_type_valid
      check (schedule_type in ('recurring', 'specific_date', 'temporary', 'day_off', 'holiday', 'coverage'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'work_schedules_status_valid'
      and conrelid = 'public.work_schedules'::regclass
  ) then
    alter table public.work_schedules
      add constraint work_schedules_status_valid
      check (schedule_status in ('draft', 'published', 'superseded', 'cancelled'));
  end if;
end $$;

create index if not exists idx_work_schedules_planning
  on public.work_schedules(branch_id, department_id, specific_date, effective_from, effective_until, schedule_status);
create index if not exists idx_work_schedules_employee_period
  on public.work_schedules(employee_id, effective_from, effective_until, active);

create table if not exists public.schedule_breaks (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.work_schedules(id) on delete cascade,
  break_type text not null default 'main_meal',
  expected_start_time time,
  expected_end_time time,
  expected_minutes integer not null check (expected_minutes between 1 and 360),
  flexible_start_from time,
  flexible_start_until time,
  mandatory boolean not null default true,
  sequence smallint not null default 1 check (sequence > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint schedule_breaks_time_pair check (
    (expected_start_time is null and expected_end_time is null) or
    (expected_start_time is not null and expected_end_time is not null)
  )
);
create unique index if not exists uq_schedule_break_sequence
  on public.schedule_breaks(schedule_id, sequence);

create table if not exists public.staffing_requirements (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  department_id uuid not null references public.departments(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  start_time time not null,
  end_time time not null,
  crosses_midnight boolean not null default false,
  minimum_employees integer not null check (minimum_employees >= 0),
  ideal_employees integer not null check (ideal_employees >= minimum_employees),
  effective_from date not null default current_date,
  effective_until date,
  active boolean not null default true,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staffing_requirements_period_valid check (effective_until is null or effective_until >= effective_from)
);
create index if not exists idx_staffing_requirements_scope
  on public.staffing_requirements(branch_id, department_id, weekday, active);

alter table public.shift_requests
  add column if not exists target_employee_id uuid references public.employees(id) on delete set null,
  add column if not exists original_schedule_id uuid references public.work_schedules(id) on delete set null,
  add column if not exists applied_schedule_id uuid references public.work_schedules(id) on delete set null,
  add column if not exists effective_from date,
  add column if not exists effective_until date,
  add column if not exists requested_schedule jsonb not null default '{}'::jsonb,
  add column if not exists applied_changes jsonb not null default '{}'::jsonb,
  add column if not exists decision_reason text;
create unique index if not exists uq_shift_requests_pending_equivalent
  on public.shift_requests(employee_id, request_type, request_date)
  where status = 'pending';

alter table public.hour_bank_movements
  add column if not exists expires_on date,
  add column if not exists approval_status text not null default 'approved',
  add column if not exists approved_by uuid references public.admin_users(id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists time_entry_id uuid references public.time_entries(id) on delete set null,
  add column if not exists schedule_id uuid references public.work_schedules(id) on delete set null,
  add column if not exists payroll_period_id uuid references public.payroll_periods(id) on delete set null,
  add column if not exists source_key text;
create unique index if not exists uq_hour_bank_source_key
  on public.hour_bank_movements(source_key);
create index if not exists idx_hour_bank_expiration
  on public.hour_bank_movements(expires_on, approval_status) where expires_on is not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'employees_overtime_destination_valid'
      and conrelid = 'public.employees'::regclass
  ) then
    alter table public.employees
      add constraint employees_overtime_destination_valid
      check (overtime_destination in ('pay', 'bank', 'split', 'approval'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'overtime_reviews_destination_valid'
      and conrelid = 'public.overtime_reviews'::regclass
  ) then
    alter table public.overtime_reviews
      add constraint overtime_reviews_destination_valid
      check (destination in ('pay', 'bank', 'split'));
  end if;
end $$;

create table if not exists public.payroll_events (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  event_type text not null check (event_type in ('earning', 'discount', 'informational')),
  calculation_type text not null check (calculation_type in ('fixed', 'percentage', 'quantity', 'manual')),
  percentage numeric(8,4),
  fixed_value numeric(12,2),
  taxable boolean not null default false,
  active boolean not null default true,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.payroll_event_entries (
  id uuid primary key default gen_random_uuid(),
  payroll_period_id uuid not null references public.payroll_periods(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  event_id uuid not null references public.payroll_events(id),
  quantity numeric(12,4) not null default 1,
  reference_value numeric(12,2) not null default 0,
  calculated_value numeric(12,2) not null default 0,
  origin text not null default 'manual',
  source_key text,
  notes text,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_payroll_event_entry_source
  on public.payroll_event_entries(source_key);
create index if not exists idx_payroll_event_entries_period_employee
  on public.payroll_event_entries(payroll_period_id, employee_id);

alter table public.payroll_periods
  add column if not exists closure_version integer not null default 0,
  add column if not exists closure_hash text,
  add column if not exists closure_snapshot jsonb not null default '{}'::jsonb,
  add column if not exists closed_by uuid references public.admin_users(id) on delete set null,
  add column if not exists reopened_by uuid references public.admin_users(id) on delete set null,
  add column if not exists reopen_reason text;

alter table public.admin_notifications
  add column if not exists notification_status text not null default 'created',
  add column if not exists sent_at timestamptz,
  add column if not exists confirmed_at timestamptz;

alter table public.time_entries
  add column if not exists work_period_reference date,
  add column if not exists server_received_at timestamptz not null default now(),
  add column if not exists device_id text,
  add column if not exists break_sequence smallint;
create unique index if not exists uq_time_entries_idempotency_key_v020
  on public.time_entries(idempotency_key) where idempotency_key is not null;

alter table public.audit_logs
  add column if not exists admin_user_id uuid references public.admin_users(id) on delete set null,
  add column if not exists actor_role text,
  add column if not exists branch_id uuid references public.branches(id) on delete set null,
  add column if not exists ip_address inet,
  add column if not exists device_info text,
  add column if not exists reason text,
  add column if not exists operation_origin text not null default 'application';
create index if not exists idx_audit_logs_entity_created
  on public.audit_logs(entity, entity_id, created_at desc);
create index if not exists idx_audit_logs_branch_created
  on public.audit_logs(branch_id, created_at desc);

create table if not exists public.role_permissions (
  role text not null,
  permission text not null,
  granted boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (role, permission)
);

create table if not exists public.admin_permission_overrides (
  admin_user_id uuid not null references public.admin_users(id) on delete cascade,
  permission text not null,
  granted boolean not null,
  created_at timestamptz not null default now(),
  primary key (admin_user_id, permission)
);

insert into public.role_permissions(role, permission)
select role_name, permission_name
from (
  values
    ('master_admin', 'employees.view'), ('master_admin', 'employees.create'), ('master_admin', 'employees.update'),
    ('master_admin', 'employees.terminate'), ('master_admin', 'schedules.view'), ('master_admin', 'schedules.create'),
    ('master_admin', 'schedules.update'), ('master_admin', 'schedules.publish'), ('master_admin', 'schedules.delete'),
    ('master_admin', 'time_entries.view'), ('master_admin', 'time_entries.review'), ('master_admin', 'time_entries.adjust'),
    ('master_admin', 'time_entries.cancel'), ('master_admin', 'payroll.view'), ('master_admin', 'payroll.calculate'),
    ('master_admin', 'payroll.approve'), ('master_admin', 'payroll.close'), ('master_admin', 'payroll.reopen'),
    ('master_admin', 'branches.manage'), ('master_admin', 'permissions.manage'), ('master_admin', 'audit.view'),
    ('admin', 'employees.view'), ('admin', 'employees.create'), ('admin', 'employees.update'),
    ('admin', 'schedules.view'), ('admin', 'schedules.create'), ('admin', 'schedules.update'),
    ('admin', 'schedules.publish'), ('admin', 'time_entries.view'), ('admin', 'time_entries.review'),
    ('admin', 'audit.view'), ('admin_geral', 'employees.view'), ('admin_geral', 'employees.create'),
    ('admin_geral', 'employees.update'), ('admin_geral', 'schedules.view'), ('admin_geral', 'schedules.create'),
    ('admin_geral', 'schedules.update'), ('admin_geral', 'schedules.publish'), ('admin_geral', 'time_entries.view'),
    ('admin_geral', 'time_entries.review'), ('admin_geral', 'branches.manage'), ('admin_geral', 'audit.view'),
    ('gerente_filial', 'employees.view'), ('gerente_filial', 'schedules.view'), ('gerente_filial', 'schedules.create'),
    ('gerente_filial', 'schedules.update'), ('gerente_filial', 'schedules.publish'),
    ('gerente_filial', 'time_entries.view'), ('gerente_filial', 'time_entries.review'),
    ('rh_financeiro', 'employees.view'), ('rh_financeiro', 'employees.create'), ('rh_financeiro', 'employees.update'),
    ('rh_financeiro', 'schedules.view'), ('rh_financeiro', 'schedules.create'), ('rh_financeiro', 'schedules.update'),
    ('rh_financeiro', 'schedules.publish'), ('rh_financeiro', 'time_entries.view'), ('rh_financeiro', 'time_entries.review'),
    ('rh_financeiro', 'time_entries.adjust'), ('rh_financeiro', 'payroll.view'), ('rh_financeiro', 'payroll.calculate'),
    ('rh_financeiro', 'payroll.approve'), ('rh_financeiro', 'payroll.close'), ('rh_financeiro', 'audit.view')
) as permissions(role_name, permission_name)
on conflict (role, permission) do update set granted = excluded.granted;

insert into public.system_settings(key, value) values
  ('default_overtime_destination', '"pay"'::jsonb),
  ('hour_bank_expiration_months', '6'::jsonb),
  ('minimum_rest_minutes', '660'::jsonb),
  ('max_daily_minutes', '720'::jsonb),
  ('clock_before_shift_minutes', '120'::jsonb),
  ('clock_after_shift_minutes', '120'::jsonb),
  ('clock_outside_window_policy', '"review"'::jsonb)
on conflict (key) do nothing;

create or replace function public.admin_has_permission(permission_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select override.granted
      from public.admin_permission_overrides override
      join public.admin_users administrator on administrator.id = override.admin_user_id
      where administrator.auth_user_id = auth.uid()
        and administrator.active
        and override.permission = permission_name
      limit 1
    ),
    (
      select permission.granted
      from public.admin_users administrator
      join public.role_permissions permission on permission.role = administrator.role::text
      where administrator.auth_user_id = auth.uid()
        and administrator.active
        and permission.permission = permission_name
      limit 1
    ),
    false
  );
$$;

create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'Registros de auditoria sao imutaveis';
end;
$$;
drop trigger if exists audit_logs_immutable on public.audit_logs;
create trigger audit_logs_immutable
before update or delete on public.audit_logs
for each row execute function public.prevent_audit_log_mutation();

create or replace function public.approve_shift_request_v020(
  request_uuid uuid,
  reviewer_uuid uuid,
  reviewer_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  request_row public.shift_requests%rowtype;
  source_schedule public.work_schedules%rowtype;
  new_schedule_id uuid;
  requested jsonb;
  destination_branch uuid;
begin
  select * into request_row
  from public.shift_requests
  where id = request_uuid
  for update;

  if request_row.id is null then
    raise exception 'Solicitacao nao encontrada';
  end if;
  if request_row.status <> 'pending' then
    raise exception 'Solicitacao ja foi decidida';
  end if;

  requested := coalesce(request_row.requested_schedule, '{}'::jsonb);
  if request_row.original_schedule_id is not null then
    select * into source_schedule
    from public.work_schedules
    where id = request_row.original_schedule_id;
  end if;

  destination_branch := coalesce(
    request_row.target_branch_id,
    nullif(requested->>'branch_id', '')::uuid,
    request_row.branch_id
  );

  if exists (
    select 1
    from public.payroll_periods period
    join public.payroll_items payroll_item
      on payroll_item.payroll_period_id = period.id
     and payroll_item.employee_id = request_row.employee_id
    where period.status::text in ('closed', 'closed_with_exceptions', 'paid')
      and period.start_date <= coalesce(request_row.effective_until, request_row.request_date)
      and period.end_date >= coalesce(request_row.effective_from, request_row.request_date)
      and (period.branch_id is null or period.branch_id = destination_branch)
  ) then
    raise exception 'A competencia esta fechada e nao permite alteracao retroativa';
  end if;

  if exists (
    select 1
    from public.work_schedules existing
    where existing.employee_id = request_row.employee_id
      and existing.active
      and existing.schedule_status in ('draft', 'published')
      and (request_row.original_schedule_id is null or existing.id <> request_row.original_schedule_id)
      and existing.effective_from <= coalesce(request_row.effective_until, request_row.request_date)
      and coalesce(existing.effective_until, '9999-12-31'::date) >= coalesce(request_row.effective_from, request_row.request_date)
      and (
        existing.specific_date = request_row.request_date or
        (
          existing.specific_date is null and
          extract(dow from request_row.request_date)::integer = any(existing.work_days)
        )
      )
      and existing.expected_start_time <
        coalesce(nullif(requested->>'expected_end_time', '')::time, source_schedule.expected_end_time)
      and coalesce(nullif(requested->>'expected_start_time', '')::time, source_schedule.expected_start_time)
        < existing.expected_end_time
  ) then
    raise exception 'A alteracao conflita com outra escala do funcionario';
  end if;

  insert into public.work_schedules (
    employee_id, branch_id, department_id, shift_template_id, title, work_days,
    weekday, specific_date, expected_start_time, expected_end_time,
    expected_daily_minutes, expected_lunch_minutes, expected_lunch_start_time,
    expected_lunch_end_time, effective_from, effective_until, priority, notes,
    active, schedule_type, ends_next_day, schedule_status, origin,
    work_period_reference, published_at, published_by, created_by, updated_by
  ) values (
    request_row.employee_id,
    destination_branch,
    coalesce(nullif(requested->>'department_id', '')::uuid, source_schedule.department_id),
    coalesce(nullif(requested->>'shift_template_id', '')::uuid, source_schedule.shift_template_id),
    coalesce(nullif(requested->>'title', ''), source_schedule.title, 'Alteracao aprovada'),
    coalesce(
      (select array_agg(value::integer) from jsonb_array_elements_text(requested->'work_days')),
      source_schedule.work_days,
      array[extract(dow from request_row.request_date)::integer]
    ),
    coalesce(nullif(requested->>'weekday', '')::integer, source_schedule.weekday),
    coalesce(nullif(requested->>'specific_date', '')::date, request_row.request_date),
    coalesce(nullif(requested->>'expected_start_time', '')::time, source_schedule.expected_start_time),
    coalesce(nullif(requested->>'expected_end_time', '')::time, source_schedule.expected_end_time),
    coalesce(nullif(requested->>'expected_daily_minutes', '')::integer, source_schedule.expected_daily_minutes, 480),
    coalesce(nullif(requested->>'expected_lunch_minutes', '')::integer, source_schedule.expected_lunch_minutes, 60),
    coalesce(nullif(requested->>'expected_lunch_start_time', '')::time, source_schedule.expected_lunch_start_time),
    coalesce(nullif(requested->>'expected_lunch_end_time', '')::time, source_schedule.expected_lunch_end_time),
    coalesce(request_row.effective_from, nullif(requested->>'effective_from', '')::date, request_row.request_date),
    coalesce(request_row.effective_until, nullif(requested->>'effective_until', '')::date, request_row.request_date),
    1,
    concat_ws(' | ', 'Gerada por solicitacao aprovada', request_row.reason, reviewer_note),
    true,
    case when request_row.request_type = 'folga' then 'day_off' else 'specific_date' end,
    coalesce((requested->>'ends_next_day')::boolean, false),
    'published',
    'approved_request',
    request_row.request_date,
    now(),
    reviewer_uuid,
    reviewer_uuid,
    reviewer_uuid
  )
  returning id into new_schedule_id;

  if destination_branch <> request_row.branch_id then
    insert into public.employee_branch_authorizations (
      employee_id, branch_id, starts_on, ends_on, reason, active, created_by
    ) values (
      request_row.employee_id,
      destination_branch,
      coalesce(request_row.effective_from, request_row.request_date),
      coalesce(request_row.effective_until, request_row.request_date),
      concat('Solicitacao aprovada: ', request_row.reason),
      true,
      (select auth_user_id from public.admin_users where id = reviewer_uuid)
    );
  end if;

  update public.shift_requests
  set status = 'approved_hr',
      admin_observation = reviewer_note,
      decision_reason = reviewer_note,
      reviewed_by = reviewer_uuid,
      reviewed_at = now(),
      applied_schedule_id = new_schedule_id,
      applied_changes = jsonb_build_object(
        'schedule_id', new_schedule_id,
        'branch_id', destination_branch,
        'applied_at', now()
      ),
      updated_at = now()
  where id = request_uuid;

  insert into public.admin_notifications (
    branch_id, title, message, notification_type, payload, notification_status, sent_at
  ) values (
    destination_branch,
    'Alteracao de escala aprovada',
    'A solicitacao foi aprovada e aplicada a escala do funcionario.',
    'schedule_change',
    jsonb_build_object('request_id', request_uuid, 'schedule_id', new_schedule_id, 'employee_id', request_row.employee_id),
    'sent',
    now()
  );

  return new_schedule_id;
end;
$$;

create or replace function public.reject_shift_request_v020(
  request_uuid uuid,
  reviewer_uuid uuid,
  reviewer_note text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if reviewer_note is null or length(trim(reviewer_note)) < 3 then
    raise exception 'Informe o motivo da rejeicao';
  end if;
  update public.shift_requests
  set status = 'rejected',
      admin_observation = reviewer_note,
      decision_reason = reviewer_note,
      reviewed_by = reviewer_uuid,
      reviewed_at = now(),
      updated_at = now()
  where id = request_uuid and status = 'pending';
  if not found then
    raise exception 'Solicitacao nao encontrada ou ja decidida';
  end if;
end;
$$;

create or replace function public.apply_schedule_batch_v020(
  schedule_rows jsonb,
  administrator_uuid uuid
)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  inserted_id uuid;
  inserted_ids uuid[] := '{}';
  employee_uuid uuid;
begin
  if jsonb_typeof(schedule_rows) <> 'array' or jsonb_array_length(schedule_rows) = 0 then
    raise exception 'Lote de escalas vazio';
  end if;
  if jsonb_array_length(schedule_rows) > 500 then
    raise exception 'O lote excede o limite de 500 escalas';
  end if;

  for item in select value from jsonb_array_elements(schedule_rows)
  loop
    employee_uuid := nullif(item->>'employee_id', '')::uuid;
    perform pg_advisory_xact_lock(hashtextextended(employee_uuid::text, 0));

    if exists (
      select 1
      from public.payroll_periods period
      join public.payroll_items payroll_item
        on payroll_item.payroll_period_id = period.id
       and payroll_item.employee_id = employee_uuid
      where period.status::text in ('closed', 'closed_with_exceptions', 'paid')
        and period.start_date <= coalesce(nullif(item->>'effective_until', '')::date, '9999-12-31'::date)
        and period.end_date >= (item->>'effective_from')::date
        and (
          period.branch_id is null or
          period.branch_id = coalesce(
            nullif(item->>'branch_id', '')::uuid,
            (select branch_id from public.employees where id = employee_uuid)
          )
        )
    ) then
      raise exception 'Existe competencia fechada para o funcionario %', employee_uuid;
    end if;

    if exists (
      select 1
      from public.work_schedules existing
      where existing.employee_id = employee_uuid
        and existing.active
        and existing.schedule_status in ('draft', 'published')
        and existing.effective_from <= coalesce(nullif(item->>'effective_until', '')::date, '9999-12-31'::date)
        and coalesce(existing.effective_until, '9999-12-31'::date) >= (item->>'effective_from')::date
        and (
          (nullif(item->>'specific_date', '') is not null and existing.specific_date = nullif(item->>'specific_date', '')::date)
          or
          (
            nullif(item->>'specific_date', '') is null
            and existing.specific_date is null
            and existing.work_days && (
              select coalesce(array_agg(value::integer), '{}'::integer[])
              from jsonb_array_elements_text(item->'work_days')
            )
          )
        )
        and existing.expected_start_time < (item->>'expected_end_time')::time
        and (item->>'expected_start_time')::time < existing.expected_end_time
    ) then
      raise exception 'Conflito de escala para o funcionario %', employee_uuid;
    end if;

    insert into public.work_schedules (
      employee_id, branch_id, department_id, shift_template_id, title, work_days,
      weekday, specific_date, expected_start_time, expected_end_time,
      expected_daily_minutes, expected_lunch_minutes, expected_lunch_start_time,
      expected_lunch_end_time, effective_from, effective_until, priority, notes,
      active, schedule_type, ends_next_day, schedule_status, origin,
      work_period_reference, published_at, published_by, created_by, updated_by
    ) values (
      employee_uuid,
      nullif(item->>'branch_id', '')::uuid,
      nullif(item->>'department_id', '')::uuid,
      nullif(item->>'shift_template_id', '')::uuid,
      coalesce(nullif(item->>'title', ''), 'Escala em lote'),
      (select coalesce(array_agg(value::integer), '{}'::integer[]) from jsonb_array_elements_text(item->'work_days')),
      nullif(item->>'weekday', '')::integer,
      nullif(item->>'specific_date', '')::date,
      (item->>'expected_start_time')::time,
      (item->>'expected_end_time')::time,
      coalesce(nullif(item->>'expected_daily_minutes', '')::integer, 480),
      coalesce(nullif(item->>'expected_lunch_minutes', '')::integer, 60),
      nullif(item->>'expected_lunch_start_time', '')::time,
      nullif(item->>'expected_lunch_end_time', '')::time,
      (item->>'effective_from')::date,
      nullif(item->>'effective_until', '')::date,
      coalesce(nullif(item->>'priority', '')::integer, 10),
      nullif(item->>'notes', ''),
      true,
      coalesce(nullif(item->>'schedule_type', ''), 'temporary'),
      coalesce((item->>'ends_next_day')::boolean, false),
      coalesce(nullif(item->>'schedule_status', ''), 'published'),
      coalesce(nullif(item->>'origin', ''), 'bulk_action'),
      coalesce(nullif(item->>'specific_date', '')::date, (item->>'effective_from')::date),
      case when coalesce(item->>'schedule_status', 'published') = 'published' then now() else null end,
      case when coalesce(item->>'schedule_status', 'published') = 'published' then administrator_uuid else null end,
      administrator_uuid,
      administrator_uuid
    )
    returning id into inserted_id;
    inserted_ids := array_append(inserted_ids, inserted_id);
  end loop;
  return inserted_ids;
end;
$$;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'departments', 'branch_operating_hours', 'branch_operating_exceptions',
    'shift_templates', 'schedule_breaks', 'staffing_requirements',
    'payroll_events', 'payroll_event_entries', 'role_permissions',
    'admin_permission_overrides'
  ]
  loop
    execute format('alter table public.%I enable row level security', table_name);
  end loop;
end $$;

drop policy if exists "v020 admins departments" on public.departments;
create policy "v020 admins departments" on public.departments
for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "v020 admins branch hours" on public.branch_operating_hours;
create policy "v020 admins branch hours" on public.branch_operating_hours
for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "v020 admins branch exceptions" on public.branch_operating_exceptions;
create policy "v020 admins branch exceptions" on public.branch_operating_exceptions
for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "v020 admins shift templates" on public.shift_templates;
create policy "v020 admins shift templates" on public.shift_templates
for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "v020 admins schedule breaks" on public.schedule_breaks;
create policy "v020 admins schedule breaks" on public.schedule_breaks
for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "v020 admins staffing requirements" on public.staffing_requirements;
create policy "v020 admins staffing requirements" on public.staffing_requirements
for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "v020 financial payroll events" on public.payroll_events;
create policy "v020 financial payroll events" on public.payroll_events
for all to authenticated using (public.has_financial_permission()) with check (public.has_financial_permission());
drop policy if exists "v020 financial payroll entries" on public.payroll_event_entries;
create policy "v020 financial payroll entries" on public.payroll_event_entries
for all to authenticated using (public.has_financial_permission()) with check (public.has_financial_permission());
drop policy if exists "v020 master role permissions" on public.role_permissions;
create policy "v020 master role permissions" on public.role_permissions
for all to authenticated using (public.is_master_admin()) with check (public.is_master_admin());
drop policy if exists "v020 master permission overrides" on public.admin_permission_overrides;
create policy "v020 master permission overrides" on public.admin_permission_overrides
for all to authenticated using (public.is_master_admin()) with check (public.is_master_admin());

create or replace trigger departments_updated_at before update on public.departments
for each row execute function public.set_updated_at();
create or replace trigger branch_operating_hours_updated_at before update on public.branch_operating_hours
for each row execute function public.set_updated_at();
create or replace trigger branch_operating_exceptions_updated_at before update on public.branch_operating_exceptions
for each row execute function public.set_updated_at();
create or replace trigger shift_templates_updated_at before update on public.shift_templates
for each row execute function public.set_updated_at();
create or replace trigger schedule_breaks_updated_at before update on public.schedule_breaks
for each row execute function public.set_updated_at();
create or replace trigger staffing_requirements_updated_at before update on public.staffing_requirements
for each row execute function public.set_updated_at();
create or replace trigger payroll_events_updated_at before update on public.payroll_events
for each row execute function public.set_updated_at();

comment on table public.branch_operating_hours is
  'Horario comercial e operacional da filial; nao substitui a escala individual.';
comment on table public.payroll_events is
  'Eventos da previa gerencial. Tributos legais exigem validacao profissional externa.';
