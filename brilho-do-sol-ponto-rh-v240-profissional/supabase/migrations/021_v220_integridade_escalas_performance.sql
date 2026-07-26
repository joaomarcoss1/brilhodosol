-- Brilho do Sol Ponto e RH v2.2.0
-- MIGRAÇÃO INCREMENTAL: exige a v021 (arquivo 020) e preserva integralmente
-- funcionários, PINs, salários, pontos, folhas, filiais e coordenadas GPS.

begin;

do $preflight$
declare
  missing_objects text[] := '{}';
begin
  if to_regclass('public.employees') is null then missing_objects := array_append(missing_objects, 'public.employees'); end if;
  if to_regclass('public.employee_salary_history') is null then missing_objects := array_append(missing_objects, 'public.employee_salary_history'); end if;
  if to_regclass('public.time_entries') is null then missing_objects := array_append(missing_objects, 'public.time_entries'); end if;
  if to_regclass('public.work_schedules') is null then missing_objects := array_append(missing_objects, 'public.work_schedules'); end if;
  if to_regclass('public.schedule_breaks') is null then missing_objects := array_append(missing_objects, 'public.schedule_breaks'); end if;
  if to_regclass('public.payroll_periods') is null then missing_objects := array_append(missing_objects, 'public.payroll_periods'); end if;
  if to_regclass('public.payroll_items') is null then missing_objects := array_append(missing_objects, 'public.payroll_items'); end if;
  if to_regclass('public.branches') is null then missing_objects := array_append(missing_objects, 'public.branches'); end if;
  if to_regclass('public.audit_logs') is null then missing_objects := array_append(missing_objects, 'public.audit_logs'); end if;
  if to_regprocedure('public.save_work_schedule_v021(uuid,jsonb,jsonb,uuid)') is null then
    missing_objects := array_append(missing_objects, 'public.save_work_schedule_v021');
  end if;
  if to_regprocedure('public.admin_record_can_access_branch(uuid,uuid)') is null then
    missing_objects := array_append(missing_objects, 'public.admin_record_can_access_branch');
  end if;
  if cardinality(missing_objects) > 0 then
    raise exception 'Pré-requisitos da v2.2 ausentes: %. Aplique e valide primeiro a migration 020_v021_professional_integrity.sql.',
      array_to_string(missing_objects, ', ');
  end if;
end
$preflight$;

create table if not exists public.system_releases (
  version text primary key,
  migration_name text not null,
  applied_at timestamptz not null default now(),
  preservation_note text not null
);
alter table public.system_releases enable row level security;

insert into public.system_releases(version, migration_name, preservation_note)
values (
  '2.2.0',
  '021_v220_integridade_escalas_performance.sql',
  'Migração incremental: não altera PINs, coordenadas GPS nem remove dados operacionais.'
)
on conflict (version) do nothing;

alter table public.work_schedules
  add column if not exists version integer not null default 1,
  add column if not exists supersedes_schedule_id uuid references public.work_schedules(id) on delete set null,
  add column if not exists change_reason text,
  add column if not exists rotation_cycle_days smallint,
  add column if not exists rotation_work_days smallint,
  add column if not exists rotation_anchor_date date;

alter table public.time_entries
  add column if not exists applied_schedule_id uuid references public.work_schedules(id) on delete set null,
  add column if not exists schedule_snapshot jsonb not null default '{}'::jsonb;

do $constraints$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'work_schedules_rotation_valid'
      and conrelid = 'public.work_schedules'::regclass
  ) then
    alter table public.work_schedules
      add constraint work_schedules_rotation_valid check (
        (rotation_cycle_days is null and rotation_work_days is null and rotation_anchor_date is null)
        or (
          rotation_cycle_days between 2 and 60
          and rotation_work_days between 1 and rotation_cycle_days - 1
          and rotation_anchor_date is not null
        )
      );
  end if;
end
$constraints$;

create index if not exists idx_work_schedules_rotation_v220
  on public.work_schedules(employee_id, rotation_anchor_date, rotation_cycle_days)
  where active = true and rotation_cycle_days is not null;
create index if not exists idx_time_entries_schedule_snapshot_v220
  on public.time_entries(applied_schedule_id, entry_date)
  where applied_schedule_id is not null;
create index if not exists idx_salary_history_current_v220
  on public.employee_salary_history(employee_id, valid_from desc)
  where valid_until is null;
create index if not exists idx_payroll_items_employee_period_v220
  on public.payroll_items(employee_id, payroll_period_id);

create or replace function public.admin_record_has_permission_v220(
  administrator_uuid uuid,
  permission_name text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admin_users administrator
    where administrator.id = administrator_uuid
      and administrator.active
      and (
        administrator.role::text = 'master_admin'
        or coalesce(
          (
            select override.granted
            from public.admin_permission_overrides override
            where override.admin_user_id = administrator.id
              and override.permission = permission_name
            limit 1
          ),
          (
            select role_permission.granted
            from public.role_permissions role_permission
            where role_permission.role = administrator.role::text
              and role_permission.permission = permission_name
            limit 1
          ),
          false
        )
      )
  );
$$;
revoke all on function public.admin_record_has_permission_v220(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_record_has_permission_v220(uuid, text) to service_role;

create or replace function public.create_employee_v220(
  employee_record jsonb,
  pin_hash_value text,
  schedule_record jsonb,
  administrator_uuid uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  employee_uuid uuid;
  branch_uuid uuid := nullif(employee_record->>'branch_id', '')::uuid;
  actor_user_uuid uuid;
  schedule_uuid uuid;
begin
  if current_user not in ('service_role', 'postgres') then raise exception 'RPC restrita ao backend'; end if;
  if not public.admin_record_has_permission_v220(administrator_uuid, 'employees.create') then
    raise exception 'Administrador sem permissão para cadastrar funcionários';
  end if;
  if branch_uuid is null
     or not exists (select 1 from public.branches where id = branch_uuid and active)
     or not public.admin_record_can_access_branch(administrator_uuid, branch_uuid) then
    raise exception 'Filial fora do escopo administrativo';
  end if;
  if pin_hash_value is null or length(pin_hash_value) < 20 then raise exception 'Hash de PIN inválido'; end if;
  if nullif(trim(employee_record->>'full_name'), '') is null then raise exception 'Nome obrigatório'; end if;
  if nullif(trim(employee_record->>'role'), '') is null then raise exception 'Cargo obrigatório'; end if;
  if nullif(employee_record->>'registration_code', '') is not null and exists (
    select 1 from public.employees where registration_code = nullif(employee_record->>'registration_code', '')
  ) then raise exception 'Matrícula já cadastrada'; end if;
  if nullif(employee_record->>'document', '') is not null and exists (
    select 1 from public.employees where document = nullif(employee_record->>'document', '')
  ) then raise exception 'Documento já cadastrado'; end if;

  select auth_user_id into actor_user_uuid
  from public.admin_users where id = administrator_uuid and active;

  insert into public.employees (
    registration_code, full_name, document, phone, role, sector, department_id,
    branch_id, employment_type, monthly_salary, daily_rate, daily_rate_mode,
    pix_key, bank_name, bank_agency, bank_account, bank_account_type, payment_day,
    pin_hash, active, admission_date, termination_date, expected_start_time,
    expected_end_time, expected_daily_minutes, expected_lunch_minutes,
    expected_lunch_start_time, expected_lunch_end_time, work_days, allow_overtime,
    overtime_destination
  ) values (
    nullif(employee_record->>'registration_code', ''),
    trim(employee_record->>'full_name'),
    nullif(employee_record->>'document', ''),
    nullif(employee_record->>'phone', ''),
    trim(employee_record->>'role'),
    nullif(employee_record->>'sector', ''),
    nullif(employee_record->>'department_id', '')::uuid,
    branch_uuid,
    coalesce(nullif(employee_record->>'employment_type', ''), 'mensalista')::public.employment_type,
    greatest(0, coalesce((employee_record->>'monthly_salary')::numeric, 0)),
    nullif(employee_record->>'daily_rate', '')::numeric,
    coalesce(nullif(employee_record->>'daily_rate_mode', ''), 'automatic')::public.daily_rate_mode,
    nullif(employee_record->>'pix_key', ''),
    nullif(employee_record->>'bank_name', ''),
    nullif(employee_record->>'bank_agency', ''),
    nullif(employee_record->>'bank_account', ''),
    nullif(employee_record->>'bank_account_type', ''),
    nullif(employee_record->>'payment_day', '')::integer,
    pin_hash_value,
    coalesce((employee_record->>'active')::boolean, true),
    coalesce(nullif(employee_record->>'admission_date', '')::date, current_date),
    nullif(employee_record->>'termination_date', '')::date,
    coalesce(nullif(employee_record->>'expected_start_time', '')::time, '08:00'::time),
    coalesce(nullif(employee_record->>'expected_end_time', '')::time, '17:00'::time),
    greatest(1, coalesce((employee_record->>'expected_daily_minutes')::integer, 480)),
    greatest(0, coalesce((employee_record->>'expected_lunch_minutes')::integer, 60)),
    nullif(employee_record->>'expected_lunch_start_time', '')::time,
    nullif(employee_record->>'expected_lunch_end_time', '')::time,
    coalesce((select array_agg(value::integer) from jsonb_array_elements_text(employee_record->'work_days')), array[1,2,3,4,5,6]),
    coalesce((employee_record->>'allow_overtime')::boolean, true),
    coalesce(nullif(employee_record->>'overtime_destination', ''), 'pay')
  ) returning id into employee_uuid;

  insert into public.employee_salary_history (
    employee_id, monthly_salary, daily_rate, daily_rate_mode,
    effective_from, valid_from, valid_until, reason, changed_by
  )
  select
    employee.id, employee.monthly_salary, employee.daily_rate, employee.daily_rate_mode,
    employee.admission_date, employee.admission_date, null, 'Cadastro inicial transacional v2.2', actor_user_uuid
  from public.employees employee where employee.id = employee_uuid;

  if schedule_record is not null and jsonb_typeof(schedule_record) = 'object' then
    schedule_uuid := public.save_work_schedule_v021(
      null,
      schedule_record || jsonb_build_object('employee_id', employee_uuid, 'branch_id', branch_uuid),
      coalesce(schedule_record->'breaks', '[]'::jsonb),
      administrator_uuid
    );
  end if;

  insert into public.audit_logs (
    user_id, admin_user_id, user_email, actor_role, branch_id,
    action, entity, entity_id, new_data, reason, operation_origin
  )
  select
    administrator.auth_user_id, administrator.id, administrator.email,
    administrator.role::text, branch_uuid, 'create_transactional',
    'employees', employee_uuid::text,
    jsonb_build_object('employee_id', employee_uuid, 'schedule_id', schedule_uuid),
    'Cadastro transacional v2.2', 'rpc_v220'
  from public.admin_users administrator where administrator.id = administrator_uuid;

  return employee_uuid;
end;
$$;
revoke all on function public.create_employee_v220(jsonb, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.create_employee_v220(jsonb, text, jsonb, uuid) to service_role;

create or replace function public.update_employee_v220(
  employee_uuid uuid,
  employee_patch jsonb,
  administrator_uuid uuid,
  salary_valid_from date default null,
  salary_change_reason text default null,
  pin_hash_value text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  old_employee public.employees%rowtype;
  new_employee public.employees%rowtype;
  new_branch_uuid uuid;
  salary_changed boolean;
  effective_date date := coalesce(salary_valid_from, current_date);
  previous_until date := effective_date - 1;
  actor_user_uuid uuid;
  current_history_uuid uuid;
  current_history_from date;
begin
  if current_user not in ('service_role', 'postgres') then raise exception 'RPC restrita ao backend'; end if;
  if not public.admin_record_has_permission_v220(administrator_uuid, 'employees.update') then
    raise exception 'Administrador sem permissão para alterar funcionários';
  end if;
  select * into old_employee from public.employees where id = employee_uuid for update;
  if old_employee.id is null then raise exception 'Funcionário não encontrado'; end if;
  new_branch_uuid := case
    when employee_patch ? 'branch_id' then nullif(employee_patch->>'branch_id', '')::uuid
    else old_employee.branch_id
  end;
  if not public.admin_record_can_access_branch(administrator_uuid, old_employee.branch_id)
     or not public.admin_record_can_access_branch(administrator_uuid, new_branch_uuid) then
    raise exception 'Funcionário ou filial fora do escopo administrativo';
  end if;
  if not exists (select 1 from public.branches where id = new_branch_uuid and active) then
    raise exception 'A filial de destino está inativa ou não existe';
  end if;

  salary_changed :=
    (employee_patch ? 'monthly_salary' and coalesce((employee_patch->>'monthly_salary')::numeric, 0) <> old_employee.monthly_salary)
    or (employee_patch ? 'daily_rate' and nullif(employee_patch->>'daily_rate', '')::numeric is distinct from old_employee.daily_rate)
    or (employee_patch ? 'daily_rate_mode' and (employee_patch->>'daily_rate_mode')::public.daily_rate_mode <> old_employee.daily_rate_mode);

  if salary_changed then
    select history.id, coalesce(history.valid_from, history.effective_from)
    into current_history_uuid, current_history_from
    from public.employee_salary_history history
    where history.employee_id = employee_uuid and history.valid_until is null
    order by coalesce(history.valid_from, history.effective_from) desc, history.created_at desc
    limit 1
    for update;
    if not public.admin_record_has_permission_v220(administrator_uuid, 'financial.edit') then
      raise exception 'Administrador sem permissão financeira';
    end if;
    if nullif(trim(coalesce(salary_change_reason, '')), '') is null then
      raise exception 'Alteração salarial exige justificativa';
    end if;
    if exists (
      select 1
      from public.payroll_periods period
      join public.payroll_items item on item.payroll_period_id = period.id
      where item.employee_id = employee_uuid
        and period.status::text in ('closed', 'closed_with_exceptions', 'paid')
        and effective_date between period.start_date and period.end_date
    ) then raise exception 'A vigência salarial alcança uma competência fechada ou paga'; end if;
    if current_history_from is not null and effective_date < current_history_from then
      raise exception 'A nova vigência é anterior ao histórico salarial atual';
    end if;
  end if;
  if pin_hash_value is not null then
    if not public.admin_record_has_permission_v220(administrator_uuid, 'employees.pin_reset') then
      raise exception 'Administrador sem permissão para redefinir PIN';
    end if;
    if length(pin_hash_value) < 20 then raise exception 'Hash de PIN inválido'; end if;
  end if;

  update public.employees set
    registration_code = case when employee_patch ? 'registration_code' then nullif(employee_patch->>'registration_code', '') else registration_code end,
    full_name = case when employee_patch ? 'full_name' then trim(employee_patch->>'full_name') else full_name end,
    document = case when employee_patch ? 'document' then nullif(employee_patch->>'document', '') else document end,
    phone = case when employee_patch ? 'phone' then nullif(employee_patch->>'phone', '') else phone end,
    role = case when employee_patch ? 'role' then trim(employee_patch->>'role') else role end,
    sector = case when employee_patch ? 'sector' then nullif(employee_patch->>'sector', '') else sector end,
    department_id = case when employee_patch ? 'department_id' then nullif(employee_patch->>'department_id', '')::uuid else department_id end,
    branch_id = new_branch_uuid,
    employment_type = case when employee_patch ? 'employment_type' then (employee_patch->>'employment_type')::public.employment_type else employment_type end,
    monthly_salary = case when employee_patch ? 'monthly_salary' then greatest(0, (employee_patch->>'monthly_salary')::numeric) else monthly_salary end,
    daily_rate = case when employee_patch ? 'daily_rate' then nullif(employee_patch->>'daily_rate', '')::numeric else daily_rate end,
    daily_rate_mode = case when employee_patch ? 'daily_rate_mode' then (employee_patch->>'daily_rate_mode')::public.daily_rate_mode else daily_rate_mode end,
    pix_key = case when employee_patch ? 'pix_key' then nullif(employee_patch->>'pix_key', '') else pix_key end,
    bank_name = case when employee_patch ? 'bank_name' then nullif(employee_patch->>'bank_name', '') else bank_name end,
    bank_agency = case when employee_patch ? 'bank_agency' then nullif(employee_patch->>'bank_agency', '') else bank_agency end,
    bank_account = case when employee_patch ? 'bank_account' then nullif(employee_patch->>'bank_account', '') else bank_account end,
    bank_account_type = case when employee_patch ? 'bank_account_type' then nullif(employee_patch->>'bank_account_type', '') else bank_account_type end,
    payment_day = case when employee_patch ? 'payment_day' then nullif(employee_patch->>'payment_day', '')::integer else payment_day end,
    active = case when employee_patch ? 'active' then (employee_patch->>'active')::boolean else active end,
    admission_date = case when employee_patch ? 'admission_date' then (employee_patch->>'admission_date')::date else admission_date end,
    termination_date = case when employee_patch ? 'termination_date' then nullif(employee_patch->>'termination_date', '')::date else termination_date end,
    expected_start_time = case when employee_patch ? 'expected_start_time' then (employee_patch->>'expected_start_time')::time else expected_start_time end,
    expected_end_time = case when employee_patch ? 'expected_end_time' then (employee_patch->>'expected_end_time')::time else expected_end_time end,
    expected_daily_minutes = case when employee_patch ? 'expected_daily_minutes' then (employee_patch->>'expected_daily_minutes')::integer else expected_daily_minutes end,
    expected_lunch_minutes = case when employee_patch ? 'expected_lunch_minutes' then (employee_patch->>'expected_lunch_minutes')::integer else expected_lunch_minutes end,
    expected_lunch_start_time = case when employee_patch ? 'expected_lunch_start_time' then nullif(employee_patch->>'expected_lunch_start_time', '')::time else expected_lunch_start_time end,
    expected_lunch_end_time = case when employee_patch ? 'expected_lunch_end_time' then nullif(employee_patch->>'expected_lunch_end_time', '')::time else expected_lunch_end_time end,
    work_days = case when employee_patch ? 'work_days' then (select array_agg(value::integer) from jsonb_array_elements_text(employee_patch->'work_days')) else work_days end,
    allow_overtime = case when employee_patch ? 'allow_overtime' then (employee_patch->>'allow_overtime')::boolean else allow_overtime end,
    overtime_destination = case when employee_patch ? 'overtime_destination' then employee_patch->>'overtime_destination' else overtime_destination end
    ,pin_hash = coalesce(pin_hash_value, pin_hash)
  where id = employee_uuid
  returning * into new_employee;

  if salary_changed then
    select auth_user_id into actor_user_uuid from public.admin_users where id = administrator_uuid;
    if current_history_uuid is not null and effective_date = current_history_from then
      update public.employee_salary_history set
        monthly_salary = new_employee.monthly_salary,
        daily_rate = new_employee.daily_rate,
        daily_rate_mode = new_employee.daily_rate_mode,
        reason = salary_change_reason,
        changed_by = actor_user_uuid
      where id = current_history_uuid;
    else
      update public.employee_salary_history
      set valid_until = previous_until
      where employee_id = employee_uuid and valid_until is null;
      insert into public.employee_salary_history (
        employee_id, monthly_salary, daily_rate, daily_rate_mode,
        effective_from, valid_from, valid_until, reason, changed_by
      ) values (
        employee_uuid, new_employee.monthly_salary, new_employee.daily_rate,
        new_employee.daily_rate_mode, effective_date, effective_date, null,
        salary_change_reason, actor_user_uuid
      );
    end if;
  end if;

  insert into public.audit_logs (
    user_id, admin_user_id, user_email, actor_role, branch_id,
    action, entity, entity_id, old_data, new_data, reason, operation_origin
  )
  select
    administrator.auth_user_id, administrator.id, administrator.email,
    administrator.role::text, new_employee.branch_id, 'update_transactional',
    'employees', employee_uuid::text,
    jsonb_build_object('branch_id', old_employee.branch_id, 'active', old_employee.active),
    jsonb_build_object('branch_id', new_employee.branch_id, 'active', new_employee.active, 'salary_changed', salary_changed),
    case when salary_changed then salary_change_reason else 'Atualização cadastral v2.2' end,
    'rpc_v220'
  from public.admin_users administrator where administrator.id = administrator_uuid;

  return employee_uuid;
end;
$$;
revoke all on function public.update_employee_v220(uuid, jsonb, uuid, date, text, text) from public, anon, authenticated;
grant execute on function public.update_employee_v220(uuid, jsonb, uuid, date, text, text) to service_role;

create or replace function public.bulk_update_employees_v220(
  employee_ids uuid[],
  employee_patch jsonb,
  administrator_uuid uuid,
  salary_valid_from date default null,
  salary_change_reason text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  employee_uuid uuid;
  updated_count integer := 0;
begin
  if cardinality(employee_ids) = 0 or cardinality(employee_ids) > 200 then
    raise exception 'Selecione entre 1 e 200 funcionários';
  end if;
  foreach employee_uuid in array employee_ids loop
    perform public.update_employee_v220(
      employee_uuid, employee_patch, administrator_uuid,
      salary_valid_from, salary_change_reason, null
    );
    updated_count := updated_count + 1;
  end loop;
  return updated_count;
end;
$$;
revoke all on function public.bulk_update_employees_v220(uuid[], jsonb, uuid, date, text) from public, anon, authenticated;
grant execute on function public.bulk_update_employees_v220(uuid[], jsonb, uuid, date, text) to service_role;

create or replace function public.bulk_reset_employee_pins_v220(
  pin_rows jsonb,
  administrator_uuid uuid
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  pin_row jsonb;
  employee_row public.employees%rowtype;
  changed integer := 0;
begin
  if current_user not in ('service_role', 'postgres') then raise exception 'RPC restrita ao backend'; end if;
  if not public.admin_record_has_permission_v220(administrator_uuid, 'employees.pin_reset') then
    raise exception 'Administrador sem permissão para redefinir PIN';
  end if;
  if jsonb_typeof(pin_rows) <> 'array' or jsonb_array_length(pin_rows) > 200 then
    raise exception 'Lote de PINs inválido';
  end if;
  for pin_row in select value from jsonb_array_elements(pin_rows)
  loop
    select * into employee_row
    from public.employees where id = (pin_row->>'employee_id')::uuid for update;
    if employee_row.id is null
       or not public.admin_record_can_access_branch(administrator_uuid, employee_row.branch_id) then
      raise exception 'Funcionário fora do escopo';
    end if;
    if length(coalesce(pin_row->>'pin_hash', '')) < 20 then raise exception 'Hash de PIN inválido'; end if;
    update public.employees set pin_hash = pin_row->>'pin_hash' where id = employee_row.id;
    changed := changed + 1;
  end loop;
  insert into public.audit_logs (
    user_id, admin_user_id, user_email, actor_role,
    action, entity, new_data, reason, operation_origin
  )
  select
    administrator.auth_user_id, administrator.id, administrator.email,
    administrator.role::text, 'bulk_pin_reset', 'employees',
    jsonb_build_object('count', changed), 'Redefinição de PIN em lote; valores não registrados', 'rpc_v220'
  from public.admin_users administrator where administrator.id = administrator_uuid;
  return changed;
end;
$$;
revoke all on function public.bulk_reset_employee_pins_v220(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.bulk_reset_employee_pins_v220(jsonb, uuid) to service_role;

create or replace function public.adjust_time_entry_v220(
  entry_uuid uuid,
  replacement jsonb,
  administrator_uuid uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  old_entry public.time_entries%rowtype;
  new_entry_uuid uuid := gen_random_uuid();
  new_date date := (replacement->>'entry_date')::date;
  replacement_record jsonb;
begin
  if current_user not in ('service_role', 'postgres') then raise exception 'RPC restrita ao backend'; end if;
  if not public.admin_record_has_permission_v220(administrator_uuid, 'time_entries.adjust') then
    raise exception 'Administrador sem permissão para ajustar ponto';
  end if;
  select * into old_entry from public.time_entries where id = entry_uuid for update;
  if old_entry.id is null then raise exception 'Ponto não encontrado'; end if;
  if not public.admin_record_can_access_branch(administrator_uuid, old_entry.branch_id) then
    raise exception 'Ponto fora do escopo administrativo';
  end if;
  if length(trim(coalesce(replacement->>'adjustment_reason', ''))) < 5 then
    raise exception 'Ajuste exige justificativa';
  end if;
  if ((replacement->>'entry_timestamp')::timestamptz at time zone 'America/Fortaleza')::date <> new_date then
    raise exception 'A data do ajuste não corresponde ao horário em America/Fortaleza';
  end if;
  if exists (
    select 1
    from public.payroll_periods period
    join public.payroll_items item on item.payroll_period_id = period.id
    where item.employee_id = old_entry.employee_id
      and period.status::text in ('closed', 'closed_with_exceptions', 'paid')
      and (old_entry.entry_date between period.start_date and period.end_date
        or new_date between period.start_date and period.end_date)
  ) then raise exception 'A data original ou a nova data pertence a uma folha fechada ou paga'; end if;
  if exists (
    select 1 from public.time_entries entry
    where entry.employee_id = old_entry.employee_id
      and entry.entry_date = new_date
      and entry.action::text = replacement->>'action'
      and entry.id <> old_entry.id
      and entry.status::text in ('valid', 'pending_review', 'adjusted')
      and (
        replacement->>'action' not in ('start_break', 'end_break')
        or coalesce(entry.break_sequence, 0) = coalesce(old_entry.break_sequence, 0)
      )
  ) then raise exception 'Já existe uma ação equivalente nesta jornada'; end if;
  if replacement->>'action' = 'start_shift' and exists (
    select 1 from public.time_entries entry
    where entry.employee_id = old_entry.employee_id and entry.entry_date = new_date
      and entry.id <> old_entry.id and entry.status::text in ('valid', 'pending_review', 'adjusted')
      and entry.entry_timestamp < (replacement->>'entry_timestamp')::timestamptz
  ) then raise exception 'A entrada precisa ser a primeira ação da jornada'; end if;
  if replacement->>'action' = 'end_shift' and exists (
    select 1 from public.time_entries entry
    where entry.employee_id = old_entry.employee_id and entry.entry_date = new_date
      and entry.id <> old_entry.id and entry.status::text in ('valid', 'pending_review', 'adjusted')
      and entry.entry_timestamp > (replacement->>'entry_timestamp')::timestamptz
  ) then raise exception 'A saída precisa ser a última ação da jornada'; end if;

  replacement_record := jsonb_build_object(
    'id', new_entry_uuid,
    'action', replacement->>'action',
    'entry_timestamp', replacement->>'entry_timestamp',
    'entry_date', new_date,
    'work_period_reference', new_date,
    'late_minutes', greatest(0, coalesce((replacement->>'late_minutes')::integer, 0)),
    'early_leave_minutes', greatest(0, coalesce((replacement->>'early_leave_minutes')::integer, 0)),
    'expected_start_time', replacement->>'expected_start_time',
    'expected_end_time', replacement->>'expected_end_time',
    'expected_daily_minutes', (replacement->>'expected_daily_minutes')::integer,
    'expected_lunch_minutes', (replacement->>'expected_lunch_minutes')::integer,
    'expected_lunch_start_time', nullif(replacement->>'expected_lunch_start_time', ''),
    'expected_lunch_end_time', nullif(replacement->>'expected_lunch_end_time', ''),
    'applied_schedule_id', nullif(replacement->>'applied_schedule_id', '')::uuid,
    'schedule_snapshot', coalesce(replacement->'schedule_snapshot', '{}'::jsonb),
    'justification_text', nullif(replacement->>'justification_text', ''),
    'review_flags', coalesce(replacement->'review_flags', '["ponto_ajustado_manual"]'::jsonb),
    'status', 'adjusted',
    'occurrence_review_status', 'adjusted',
    'original_entry_id', old_entry.id,
    'adjusted_by', (select auth_user_id from public.admin_users where id = administrator_uuid),
    'adjusted_at', now(),
    'adjustment_reason', replacement->>'adjustment_reason',
    'idempotency_key', null,
    'created_at', now()
  );

  insert into public.time_entries
  select (jsonb_populate_record(null::public.time_entries, to_jsonb(old_entry) || replacement_record)).*;

  update public.time_entries set
    status = 'canceled',
    occurrence_review_status = 'cancelled',
    adjustment_reason = 'Substituído pelo ajuste ' || new_entry_uuid::text,
    adjusted_by = (select auth_user_id from public.admin_users where id = administrator_uuid),
    adjusted_at = now()
  where id = old_entry.id;

  insert into public.audit_logs (
    user_id, admin_user_id, user_email, actor_role, branch_id,
    action, entity, entity_id, old_data, new_data, reason, operation_origin
  )
  select
    administrator.auth_user_id, administrator.id, administrator.email,
    administrator.role::text, old_entry.branch_id, 'manual_adjustment_transactional',
    'time_entries', new_entry_uuid::text,
    jsonb_build_object('entry_id', old_entry.id, 'entry_date', old_entry.entry_date),
    jsonb_build_object('entry_id', new_entry_uuid, 'entry_date', new_date),
    replacement->>'adjustment_reason', 'rpc_v220'
  from public.admin_users administrator where administrator.id = administrator_uuid;
  return new_entry_uuid;
end;
$$;
revoke all on function public.adjust_time_entry_v220(uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.adjust_time_entry_v220(uuid, jsonb, uuid) to service_role;

create or replace function public.save_work_schedule_v220(
  schedule_uuid uuid,
  schedule_record jsonb,
  break_rows jsonb,
  administrator_uuid uuid,
  change_reason_value text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  old_schedule public.work_schedules%rowtype;
  saved_id uuid;
  new_start date := (schedule_record->>'effective_from')::date;
  should_version boolean := false;
  old_version integer := 1;
begin
  if current_user not in ('service_role', 'postgres') then raise exception 'RPC restrita ao backend'; end if;
  if schedule_uuid is null then
    if not public.admin_record_has_permission_v220(administrator_uuid, 'schedules.create') then
      raise exception 'Administrador sem permissão para criar escalas';
    end if;
  elsif not public.admin_record_has_permission_v220(administrator_uuid, 'schedules.update') then
    raise exception 'Administrador sem permissão para alterar escalas';
  end if;
  if coalesce(schedule_record->>'schedule_status', 'published') = 'published'
     and not public.admin_record_has_permission_v220(administrator_uuid, 'schedules.publish') then
    raise exception 'Administrador sem permissão para publicar escalas';
  end if;
  if schedule_uuid is not null then
    select * into old_schedule from public.work_schedules where id = schedule_uuid for update;
    if old_schedule.id is null then raise exception 'Escala não encontrada'; end if;
    old_version := coalesce(old_schedule.version, 1);
    should_version := old_schedule.schedule_status = 'published'
      and (
        old_schedule.effective_from <= current_date
        or exists (
          select 1 from public.time_entries entry
          where entry.employee_id = old_schedule.employee_id
            and entry.entry_date between old_schedule.effective_from
              and coalesce(old_schedule.effective_until, current_date)
        )
      );
    if should_version then
      if nullif(trim(coalesce(change_reason_value, '')), '') is null then
        raise exception 'Alteração de escala publicada exige justificativa';
      end if;
      if new_start <= old_schedule.effective_from and exists (
        select 1 from public.time_entries entry
        where entry.employee_id = old_schedule.employee_id
          and entry.entry_date >= old_schedule.effective_from
      ) then raise exception 'Não é permitido substituir retroativamente uma escala já utilizada'; end if;
      if new_start <= old_schedule.effective_from then
        update public.work_schedules
        set active = false,
            schedule_status = 'superseded',
            change_reason = change_reason_value,
            updated_by = administrator_uuid
        where id = old_schedule.id;
      else
        update public.work_schedules
        set effective_until = new_start - 1,
            change_reason = change_reason_value,
            updated_by = administrator_uuid
        where id = old_schedule.id;
      end if;
      saved_id := public.save_work_schedule_v021(
        null, schedule_record, break_rows, administrator_uuid
      );
      update public.work_schedules set
        version = old_version + 1,
        supersedes_schedule_id = old_schedule.id,
        change_reason = change_reason_value,
        rotation_cycle_days = nullif(schedule_record->>'rotation_cycle_days', '')::smallint,
        rotation_work_days = nullif(schedule_record->>'rotation_work_days', '')::smallint,
        rotation_anchor_date = nullif(schedule_record->>'rotation_anchor_date', '')::date
      where id = saved_id;
      return saved_id;
    end if;
  end if;

  saved_id := public.save_work_schedule_v021(
    schedule_uuid, schedule_record, break_rows, administrator_uuid
  );
  update public.work_schedules set
    change_reason = coalesce(nullif(change_reason_value, ''), work_schedules.change_reason),
    rotation_cycle_days = nullif(schedule_record->>'rotation_cycle_days', '')::smallint,
    rotation_work_days = nullif(schedule_record->>'rotation_work_days', '')::smallint,
    rotation_anchor_date = nullif(schedule_record->>'rotation_anchor_date', '')::date
  where id = saved_id;
  return saved_id;
end;
$$;
revoke all on function public.save_work_schedule_v220(uuid, jsonb, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.save_work_schedule_v220(uuid, jsonb, jsonb, uuid, text) to service_role;

create or replace function public.save_flexible_week_v220(
  employee_uuid uuid,
  branch_uuid uuid,
  effective_from_value date,
  effective_until_value date,
  schedule_status_value text,
  rules jsonb,
  administrator_uuid uuid,
  replace_existing boolean default true,
  change_reason_value text default null
)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  rule jsonb;
  saved_id uuid;
  saved_ids uuid[] := '{}';
  selected_days integer[];
  existing public.work_schedules%rowtype;
  schedule_json jsonb;
  break_json jsonb;
begin
  if current_user not in ('service_role', 'postgres') then raise exception 'RPC restrita ao backend'; end if;
  if not public.admin_record_has_permission_v220(administrator_uuid, 'schedules.create') then
    raise exception 'Administrador sem permissão para criar escalas';
  end if;
  if replace_existing
     and not public.admin_record_has_permission_v220(administrator_uuid, 'schedules.update') then
    raise exception 'Administrador sem permissão para substituir escalas';
  end if;
  if schedule_status_value = 'published'
     and not public.admin_record_has_permission_v220(administrator_uuid, 'schedules.publish') then
    raise exception 'Administrador sem permissão para publicar escalas';
  end if;
  if not public.admin_record_can_access_branch(administrator_uuid, branch_uuid) then
    raise exception 'Filial fora do escopo administrativo';
  end if;
  if jsonb_typeof(rules) <> 'array' or jsonb_array_length(rules) = 0 or jsonb_array_length(rules) > 7 then
    raise exception 'Informe entre 1 e 7 regras diárias';
  end if;
  if effective_until_value is not null and effective_until_value < effective_from_value then
    raise exception 'Vigência inválida';
  end if;
  if exists (
    select 1
    from public.payroll_periods period
    join public.payroll_items item on item.payroll_period_id = period.id
    where item.employee_id = employee_uuid
      and period.status::text in ('closed', 'closed_with_exceptions', 'paid')
      and period.end_date >= effective_from_value
      and period.start_date <= coalesce(effective_until_value, '9999-12-31'::date)
  ) then raise exception 'A nova escala alcança uma competência fechada ou paga'; end if;

  select array_agg(distinct (value->>'weekday')::integer)
  into selected_days from jsonb_array_elements(rules);

  if replace_existing then
    for existing in
      select * from public.work_schedules
      where employee_id = employee_uuid
        and active
        and schedule_status in ('draft', 'published')
        and effective_from <= coalesce(effective_until_value, '9999-12-31'::date)
        and coalesce(effective_until, '9999-12-31'::date) >= effective_from_value
        and work_days && selected_days
      for update
    loop
      if existing.effective_from < effective_from_value then
        update public.work_schedules
        set effective_until = effective_from_value - 1,
            change_reason = coalesce(change_reason_value, 'Substituída por semana flexível v2.2'),
            updated_by = administrator_uuid
        where id = existing.id;
      else
        update public.work_schedules
        set active = false, schedule_status = 'superseded',
            change_reason = coalesce(change_reason_value, 'Substituída por semana flexível v2.2'),
            updated_by = administrator_uuid
        where id = existing.id;
      end if;
    end loop;
  end if;

  for rule in select value from jsonb_array_elements(rules)
  loop
    if coalesce((rule->>'day_off')::boolean, false) then
      schedule_json := jsonb_build_object(
        'employee_id', employee_uuid, 'branch_id', branch_uuid,
        'title', coalesce(nullif(rule->>'title', ''), 'Folga programada'),
        'work_days', jsonb_build_array((rule->>'weekday')::integer),
        'weekday', (rule->>'weekday')::integer,
        'expected_start_time', '00:00', 'expected_end_time', '00:01',
        'expected_daily_minutes', 1, 'expected_lunch_minutes', 0,
        'effective_from', effective_from_value,
        'effective_until', effective_until_value,
        'active', true, 'priority', 100, 'schedule_type', 'day_off',
        'ends_next_day', false, 'schedule_status', schedule_status_value,
        'origin', 'flexible_week_v220',
        'work_period_reference', effective_from_value,
        'published_at', case when schedule_status_value = 'published' then now() else null end,
        'published_by', case when schedule_status_value = 'published' then administrator_uuid else null end
      );
      break_json := '[]'::jsonb;
    else
      schedule_json := jsonb_build_object(
        'employee_id', employee_uuid, 'branch_id', branch_uuid,
        'title', coalesce(nullif(rule->>'title', ''), 'Jornada flexível'),
        'work_days', jsonb_build_array((rule->>'weekday')::integer),
        'weekday', (rule->>'weekday')::integer,
        'expected_start_time', rule->>'start_time',
        'expected_end_time', rule->>'end_time',
        'expected_daily_minutes', (rule->>'expected_daily_minutes')::integer,
        'expected_lunch_minutes', coalesce((rule->>'lunch_minutes')::integer, 0),
        'expected_lunch_start_time', nullif(rule->>'lunch_start_time', ''),
        'expected_lunch_end_time', nullif(rule->>'lunch_end_time', ''),
        'effective_from', effective_from_value,
        'effective_until', effective_until_value,
        'active', true, 'priority', 50, 'schedule_type', 'recurring',
        'ends_next_day', coalesce((rule->>'ends_next_day')::boolean, false),
        'schedule_status', schedule_status_value,
        'origin', 'flexible_week_v220',
        'work_period_reference', effective_from_value,
        'published_at', case when schedule_status_value = 'published' then now() else null end,
        'published_by', case when schedule_status_value = 'published' then administrator_uuid else null end
      );
      break_json := case
        when nullif(rule->>'lunch_start_time', '') is not null
         and nullif(rule->>'lunch_end_time', '') is not null
        then jsonb_build_array(jsonb_build_object(
          'break_type', 'main_meal',
          'expected_start_time', rule->>'lunch_start_time',
          'expected_end_time', rule->>'lunch_end_time',
          'expected_minutes', coalesce((rule->>'lunch_minutes')::integer, 60),
          'mandatory', true, 'sequence', 1
        ))
        else '[]'::jsonb
      end;
    end if;
    saved_id := public.save_work_schedule_v021(
      null, schedule_json, break_json, administrator_uuid
    );
    update public.work_schedules set
      version = 1, change_reason = coalesce(change_reason_value, 'Semana flexível v2.2')
    where id = saved_id;
    saved_ids := array_append(saved_ids, saved_id);
  end loop;
  return saved_ids;
end;
$$;
revoke all on function public.save_flexible_week_v220(uuid, uuid, date, date, text, jsonb, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.save_flexible_week_v220(uuid, uuid, date, date, text, jsonb, uuid, boolean, text) to service_role;

comment on table public.branches is
  'Filiais e matriz. A migration v2.2 não altera address, latitude, longitude, allowed_radius_meters ou confirmação GPS existentes.';
comment on function public.update_employee_v220(uuid, jsonb, uuid, date, text, text) is
  'Atualiza cadastro e histórico salarial na mesma transação, sem redefinir PIN.';
comment on function public.adjust_time_entry_v220(uuid, jsonb, uuid) is
  'Cria ajuste imutável e cancela logicamente o ponto original na mesma transação.';

commit;
