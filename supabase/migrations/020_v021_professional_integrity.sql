-- v021 - Integridade profissional, RBAC, privacidade e transações críticas.
-- MIGRAÇÃO INCREMENTAL E NÃO DESTRUTIVA PARA DADOS OPERACIONAIS.
-- Não remove funcionários, salários, históricos salariais, pontos, folhas ou PINs.

create extension if not exists "btree_gist";

alter table public.time_entries
  drop constraint if exists time_entries_schedule_compliance_status_check;
alter table public.time_entries
  add constraint time_entries_schedule_compliance_status_check
  check (schedule_compliance_status in (
    'not_evaluated', 'ok', 'late', 'early_leave',
    'lunch_early', 'lunch_late', 'lunch_long',
    'break_early', 'break_late', 'break_long',
    'journey_incomplete', 'blocked'
  ));

drop index if exists public.idx_unique_time_entry_action_per_day;
create unique index if not exists uq_time_entry_single_actions_v021
  on public.time_entries(employee_id, entry_date, action)
  where status in ('valid', 'pending_review', 'adjusted')
    and action not in ('start_break', 'end_break');
create unique index if not exists uq_time_entry_break_sequence_v021
  on public.time_entries(employee_id, entry_date, action, break_sequence)
  where status in ('valid', 'pending_review', 'adjusted')
    and action in ('start_break', 'end_break')
    and break_sequence is not null;

alter table public.payroll_items
  add column if not exists base_calculation_rule text not null default 'legacy',
  add column if not exists paid_holiday_days integer not null default 0,
  add column if not exists eligible_calendar_days integer not null default 0,
  add column if not exists period_calendar_days integer not null default 0,
  add column if not exists eligibility_ratio numeric(12,6) not null default 1,
  add column if not exists event_earnings_amount numeric(12,2) not null default 0,
  add column if not exists event_discounts_amount numeric(12,2) not null default 0;

-- Os lotes antigos podem conter CPF, dados bancários, salário e PIN em JSON.
-- Mantemos métricas e identidade do lote, substituindo somente o conteúdo sensível.
update public.employee_import_batches
set summary = jsonb_build_object(
  'redacted_by_migration', '020_v021_professional_integrity',
  'redacted_at', now(),
  'total_rows', total_rows,
  'created_count', created_count,
  'updated_count', updated_count,
  'ignored_count', ignored_count,
  'error_count', error_count,
  'generated_pin_count', generated_pin_count
)
where jsonb_typeof(summary) = 'array'
   or summary ? 'pin'
   or summary ? 'generated_pin'
   or summary ? 'document'
   or summary ? 'monthly_salary'
   or summary ? 'pix_key';

insert into public.role_permissions(role, permission)
select role_name, permission_name
from (
  values
    ('master_admin', 'employees.import'), ('master_admin', 'employees.pin_reset'),
    ('master_admin', 'financial.edit'), ('master_admin', 'justifications.review'),
    ('master_admin', 'branch_authorizations.manage'), ('master_admin', 'hour_bank.view'),
    ('master_admin', 'hour_bank.manage'), ('master_admin', 'overtime.review'),
    ('admin', 'justifications.review'), ('admin', 'branch_authorizations.manage'),
    ('admin_geral', 'justifications.review'), ('admin_geral', 'branch_authorizations.manage'),
    ('admin_geral', 'hour_bank.view'), ('admin_geral', 'hour_bank.manage'),
    ('gerente_filial', 'justifications.review'), ('gerente_filial', 'branch_authorizations.manage'),
    ('gerente_filial', 'hour_bank.view'),
    ('rh_financeiro', 'employees.import'), ('rh_financeiro', 'employees.pin_reset'),
    ('rh_financeiro', 'employees.terminate'), ('rh_financeiro', 'financial.edit'),
    ('rh_financeiro', 'justifications.review'), ('rh_financeiro', 'branch_authorizations.manage'),
    ('rh_financeiro', 'hour_bank.view'), ('rh_financeiro', 'hour_bank.manage'),
    ('rh_financeiro', 'overtime.review')
) as permissions(role_name, permission_name)
on conflict (role, permission) do update set granted = excluded.granted;

create or replace function public.admin_record_can_access_branch(administrator_uuid uuid, branch_uuid uuid)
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
        or (
          administrator.role::text in ('admin', 'admin_geral', 'rh_financeiro')
          and administrator.branch_id is null
          and cardinality(coalesce(administrator.allowed_branch_ids, '{}')) = 0
        )
        or branch_uuid = administrator.branch_id
        or branch_uuid = any(coalesce(administrator.allowed_branch_ids, '{}'))
      )
  );
$$;
revoke all on function public.admin_record_can_access_branch(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_record_can_access_branch(uuid, uuid) to service_role;

-- RPCs SECURITY DEFINER são acessíveis somente pelo backend com service role.
revoke all on function public.approve_shift_request_v020(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.reject_shift_request_v020(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.apply_schedule_batch_v020(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.approve_shift_request_v020(uuid, uuid, text) to service_role;
grant execute on function public.reject_shift_request_v020(uuid, uuid, text) to service_role;
grant execute on function public.apply_schedule_batch_v020(jsonb, uuid) to service_role;

create or replace function public.copy_approved_request_breaks_v021()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'approved_hr'
     and new.applied_schedule_id is not null
     and new.original_schedule_id is not null
     and old.status is distinct from new.status then
    insert into public.schedule_breaks (
      schedule_id, break_type, expected_start_time, expected_end_time,
      expected_minutes, flexible_start_from, flexible_start_until,
      mandatory, sequence
    )
    select
      new.applied_schedule_id, source.break_type, source.expected_start_time,
      source.expected_end_time, source.expected_minutes,
      source.flexible_start_from, source.flexible_start_until,
      source.mandatory, source.sequence
    from public.schedule_breaks source
    where source.schedule_id = new.original_schedule_id
    on conflict (schedule_id, sequence) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.copy_approved_request_breaks_v021() from public, anon, authenticated;

drop trigger if exists shift_requests_copy_breaks_v021 on public.shift_requests;
create trigger shift_requests_copy_breaks_v021
after update of status, applied_schedule_id on public.shift_requests
for each row execute function public.copy_approved_request_breaks_v021();

create or replace function public.sync_schedule_main_meal_v021()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  next_sequence smallint;
begin
  if new.expected_lunch_start_time is null or new.expected_lunch_end_time is null then
    return new;
  end if;
  update public.schedule_breaks
  set expected_start_time = new.expected_lunch_start_time,
      expected_end_time = new.expected_lunch_end_time,
      expected_minutes = greatest(1, new.expected_lunch_minutes),
      updated_at = now()
  where schedule_id = new.id and break_type = 'main_meal';
  if not found then
    select coalesce(max(sequence), 0) + 1 into next_sequence
    from public.schedule_breaks where schedule_id = new.id;
    insert into public.schedule_breaks (
      schedule_id, break_type, expected_start_time, expected_end_time,
      expected_minutes, mandatory, sequence
    ) values (
      new.id, 'main_meal', new.expected_lunch_start_time,
      new.expected_lunch_end_time, greatest(1, new.expected_lunch_minutes),
      true, next_sequence
    );
  end if;
  return new;
end;
$$;
revoke all on function public.sync_schedule_main_meal_v021() from public, anon, authenticated;

drop trigger if exists work_schedules_sync_main_meal_v021 on public.work_schedules;
create trigger work_schedules_sync_main_meal_v021
after update of expected_lunch_start_time, expected_lunch_end_time, expected_lunch_minutes
on public.work_schedules
for each row execute function public.sync_schedule_main_meal_v021();

create or replace function public.prevent_branch_hours_overlap_v021()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (
    select 1 from public.branch_operating_hours existing
    where existing.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
      and existing.branch_id = new.branch_id
      and existing.weekday = new.weekday
      and existing.effective_from <= coalesce(new.effective_until, '9999-12-31'::date)
      and coalesce(existing.effective_until, '9999-12-31'::date) >= new.effective_from
  ) then raise exception 'Vigência de horário da filial sobreposta'; end if;
  return new;
end;
$$;
revoke all on function public.prevent_branch_hours_overlap_v021() from public, anon, authenticated;
drop trigger if exists branch_hours_no_overlap_v021 on public.branch_operating_hours;
create trigger branch_hours_no_overlap_v021
before insert or update on public.branch_operating_hours
for each row execute function public.prevent_branch_hours_overlap_v021();

create or replace function public.prevent_staffing_overlap_v021()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  new_start integer := extract(epoch from new.start_time) / 60;
  new_end integer := extract(epoch from new.end_time) / 60
    + case when new.crosses_midnight or new.end_time <= new.start_time then 1440 else 0 end;
begin
  if new.active and exists (
    select 1 from public.staffing_requirements existing
    where existing.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
      and existing.active
      and existing.branch_id = new.branch_id
      and existing.department_id = new.department_id
      and existing.weekday = new.weekday
      and existing.effective_from <= coalesce(new.effective_until, '9999-12-31'::date)
      and coalesce(existing.effective_until, '9999-12-31'::date) >= new.effective_from
      and extract(epoch from existing.start_time) / 60 < new_end
      and new_start < extract(epoch from existing.end_time) / 60
        + case when existing.crosses_midnight or existing.end_time <= existing.start_time then 1440 else 0 end
  ) then raise exception 'Faixa de cobertura e vigência sobrepostas'; end if;
  return new;
end;
$$;
revoke all on function public.prevent_staffing_overlap_v021() from public, anon, authenticated;
drop trigger if exists staffing_no_overlap_v021 on public.staffing_requirements;
create trigger staffing_no_overlap_v021
before insert or update on public.staffing_requirements
for each row execute function public.prevent_staffing_overlap_v021();

create or replace function public.save_work_schedule_v021(
  schedule_uuid uuid,
  schedule_record jsonb,
  break_rows jsonb,
  administrator_uuid uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  saved_id uuid;
  employee_uuid uuid := nullif(schedule_record->>'employee_id', '')::uuid;
  branch_uuid uuid := nullif(schedule_record->>'branch_id', '')::uuid;
  employee_branch uuid;
  old_schedule public.work_schedules%rowtype;
  break_row jsonb;
  range_start date := (schedule_record->>'effective_from')::date;
  range_end date := coalesce(nullif(schedule_record->>'effective_until', '')::date, '9999-12-31'::date);
begin
  if current_user not in ('service_role', 'postgres') then
    raise exception 'RPC restrita ao backend';
  end if;
  select branch_id into employee_branch from public.employees where id = employee_uuid and active;
  branch_uuid := coalesce(branch_uuid, employee_branch);
  if employee_branch is null or not public.admin_record_can_access_branch(administrator_uuid, branch_uuid) then
    raise exception 'Administrador ou funcionário fora do escopo';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(employee_uuid::text, 21));

  if schedule_uuid is not null then
    select * into old_schedule from public.work_schedules where id = schedule_uuid for update;
    if old_schedule.id is null then raise exception 'Escala não encontrada'; end if;
    if not public.admin_record_can_access_branch(administrator_uuid, coalesce(old_schedule.branch_id, employee_branch)) then
      raise exception 'Escala fora do escopo';
    end if;
    if exists (
      select 1
      from public.payroll_periods period
      join public.payroll_items item on item.payroll_period_id = period.id and item.employee_id = old_schedule.employee_id
      where period.status::text in ('closed', 'closed_with_exceptions', 'paid')
        and period.start_date <= coalesce(old_schedule.effective_until, '9999-12-31'::date)
        and period.end_date >= old_schedule.effective_from
    ) then raise exception 'A escala atual alcança uma competência fechada'; end if;
  end if;

  if exists (
    select 1
    from public.payroll_periods period
    join public.payroll_items item on item.payroll_period_id = period.id and item.employee_id = employee_uuid
    where period.status::text in ('closed', 'closed_with_exceptions', 'paid')
      and period.start_date <= range_end and period.end_date >= range_start
  ) then raise exception 'A nova vigência alcança uma competência fechada'; end if;

  if coalesce(schedule_record->>'schedule_type', 'recurring') not in ('day_off', 'holiday')
     and exists (
       select 1
       from public.work_schedules existing
       where existing.employee_id = employee_uuid
         and existing.active
         and existing.schedule_status in ('draft', 'published')
         and existing.schedule_type not in ('day_off', 'holiday')
         and (schedule_uuid is null or existing.id <> schedule_uuid)
         and existing.effective_from <= range_end
         and coalesce(existing.effective_until, '9999-12-31'::date) >= range_start
         and (
           (nullif(schedule_record->>'specific_date', '') is not null
             and existing.specific_date = nullif(schedule_record->>'specific_date', '')::date)
           or (
             nullif(schedule_record->>'specific_date', '') is null
             and existing.specific_date is null
             and existing.work_days && coalesce(
               (select array_agg(value::integer) from jsonb_array_elements_text(schedule_record->'work_days')),
               '{}'
             )
           )
         )
         and (
           extract(epoch from existing.expected_start_time) / 60
             < extract(epoch from (schedule_record->>'expected_end_time')::time) / 60
               + case
                   when coalesce((schedule_record->>'ends_next_day')::boolean, false)
                     or (schedule_record->>'expected_end_time')::time <= (schedule_record->>'expected_start_time')::time
                   then 1440 else 0
                 end
         )
         and (
           extract(epoch from (schedule_record->>'expected_start_time')::time) / 60
             < extract(epoch from existing.expected_end_time) / 60
               + case
                   when existing.ends_next_day or existing.expected_end_time <= existing.expected_start_time
                   then 1440 else 0
                 end
         )
     ) then raise exception 'Conflito de escala para o funcionário'; end if;

  if schedule_uuid is null then
    insert into public.work_schedules (
      employee_id, branch_id, department_id, shift_template_id, title, work_days,
      weekday, specific_date, expected_start_time, expected_end_time,
      expected_daily_minutes, expected_lunch_minutes, expected_lunch_start_time,
      expected_lunch_end_time, effective_from, effective_until, priority, notes,
      active, schedule_type, ends_next_day, schedule_status, origin,
      work_period_reference, published_at, published_by, created_by, updated_by
    ) values (
      employee_uuid, nullif(schedule_record->>'branch_id', '')::uuid,
      nullif(schedule_record->>'department_id', '')::uuid,
      nullif(schedule_record->>'shift_template_id', '')::uuid,
      schedule_record->>'title',
      coalesce((select array_agg(value::integer) from jsonb_array_elements_text(schedule_record->'work_days')), '{}'),
      nullif(schedule_record->>'weekday', '')::integer,
      nullif(schedule_record->>'specific_date', '')::date,
      (schedule_record->>'expected_start_time')::time,
      (schedule_record->>'expected_end_time')::time,
      (schedule_record->>'expected_daily_minutes')::integer,
      coalesce((schedule_record->>'expected_lunch_minutes')::integer, 0),
      nullif(schedule_record->>'expected_lunch_start_time', '')::time,
      nullif(schedule_record->>'expected_lunch_end_time', '')::time,
      range_start, nullif(schedule_record->>'effective_until', '')::date,
      coalesce((schedule_record->>'priority')::integer, 10),
      nullif(schedule_record->>'notes', ''),
      coalesce((schedule_record->>'active')::boolean, true),
      coalesce(schedule_record->>'schedule_type', 'recurring'),
      coalesce((schedule_record->>'ends_next_day')::boolean, false),
      coalesce(schedule_record->>'schedule_status', 'published'),
      coalesce(schedule_record->>'origin', 'admin_planning'),
      coalesce(nullif(schedule_record->>'work_period_reference', '')::date, nullif(schedule_record->>'specific_date', '')::date, range_start),
      nullif(schedule_record->>'published_at', '')::timestamptz,
      nullif(schedule_record->>'published_by', '')::uuid,
      administrator_uuid, administrator_uuid
    ) returning id into saved_id;
  else
    update public.work_schedules set
      employee_id = employee_uuid,
      branch_id = nullif(schedule_record->>'branch_id', '')::uuid,
      department_id = nullif(schedule_record->>'department_id', '')::uuid,
      shift_template_id = nullif(schedule_record->>'shift_template_id', '')::uuid,
      title = schedule_record->>'title',
      work_days = coalesce((select array_agg(value::integer) from jsonb_array_elements_text(schedule_record->'work_days')), '{}'),
      weekday = nullif(schedule_record->>'weekday', '')::integer,
      specific_date = nullif(schedule_record->>'specific_date', '')::date,
      expected_start_time = (schedule_record->>'expected_start_time')::time,
      expected_end_time = (schedule_record->>'expected_end_time')::time,
      expected_daily_minutes = (schedule_record->>'expected_daily_minutes')::integer,
      expected_lunch_minutes = coalesce((schedule_record->>'expected_lunch_minutes')::integer, 0),
      expected_lunch_start_time = nullif(schedule_record->>'expected_lunch_start_time', '')::time,
      expected_lunch_end_time = nullif(schedule_record->>'expected_lunch_end_time', '')::time,
      effective_from = range_start,
      effective_until = nullif(schedule_record->>'effective_until', '')::date,
      priority = coalesce((schedule_record->>'priority')::integer, 10),
      notes = nullif(schedule_record->>'notes', ''),
      active = coalesce((schedule_record->>'active')::boolean, true),
      schedule_type = coalesce(schedule_record->>'schedule_type', 'recurring'),
      ends_next_day = coalesce((schedule_record->>'ends_next_day')::boolean, false),
      schedule_status = coalesce(schedule_record->>'schedule_status', 'published'),
      origin = coalesce(schedule_record->>'origin', 'admin_planning'),
      work_period_reference = coalesce(nullif(schedule_record->>'work_period_reference', '')::date, nullif(schedule_record->>'specific_date', '')::date, range_start),
      published_at = nullif(schedule_record->>'published_at', '')::timestamptz,
      published_by = nullif(schedule_record->>'published_by', '')::uuid,
      updated_by = administrator_uuid
    where id = schedule_uuid
    returning id into saved_id;
    delete from public.schedule_breaks where schedule_id = saved_id;
  end if;

  if jsonb_typeof(coalesce(break_rows, '[]'::jsonb)) = 'array' then
    for break_row in select value from jsonb_array_elements(coalesce(break_rows, '[]'::jsonb))
    loop
      insert into public.schedule_breaks (
        schedule_id, break_type, expected_start_time, expected_end_time,
        expected_minutes, flexible_start_from, flexible_start_until,
        mandatory, sequence
      ) values (
        saved_id, coalesce(break_row->>'break_type', 'main_meal'),
        nullif(break_row->>'expected_start_time', '')::time,
        nullif(break_row->>'expected_end_time', '')::time,
        (break_row->>'expected_minutes')::integer,
        nullif(break_row->>'flexible_start_from', '')::time,
        nullif(break_row->>'flexible_start_until', '')::time,
        coalesce((break_row->>'mandatory')::boolean, true),
        coalesce((break_row->>'sequence')::smallint, 1)
      );
    end loop;
  end if;
  return saved_id;
end;
$$;
revoke all on function public.save_work_schedule_v021(uuid, jsonb, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.save_work_schedule_v021(uuid, jsonb, jsonb, uuid) to service_role;

create or replace function public.replace_payroll_items_v021(
  payroll_uuid uuid,
  administrator_uuid uuid,
  period_patch jsonb,
  item_rows jsonb
)
returns public.payroll_periods
language plpgsql
security definer
set search_path = public
as $$
declare
  period_row public.payroll_periods%rowtype;
  item jsonb;
begin
  if current_user not in ('service_role', 'postgres') then
    raise exception 'RPC restrita ao backend';
  end if;
  select * into period_row from public.payroll_periods where id = payroll_uuid for update;
  if period_row.id is null then raise exception 'Folha não encontrada'; end if;
  if period_row.status::text not in ('draft', 'incomplete_preview', 'checking', 'ready', 'reviewed', 'reopened') then
    raise exception 'Folha fechada ou paga não pode ser recalculada';
  end if;
  if not exists (
    select 1 from public.admin_users administrator
    where administrator.id = administrator_uuid and administrator.active
      and administrator.role::text in ('master_admin', 'rh_financeiro')
  ) then raise exception 'Administrador sem permissão de cálculo'; end if;
  if period_row.branch_id is not null and not public.admin_record_can_access_branch(administrator_uuid, period_row.branch_id) then
    raise exception 'Folha fora do escopo';
  end if;
  if jsonb_typeof(item_rows) <> 'array' then raise exception 'Itens inválidos'; end if;

  delete from public.payroll_items where payroll_period_id = payroll_uuid;
  delete from public.payroll_closure_checks where payroll_period_id = payroll_uuid;

  for item in select value from jsonb_array_elements(item_rows)
  loop
    if not public.admin_record_can_access_branch(administrator_uuid, (item->>'branch_id')::uuid) then
      raise exception 'Item de folha fora do escopo';
    end if;
    insert into public.payroll_items (
      payroll_period_id, employee_id, branch_id, employee_name, branch_name, role,
      employment_type, base_salary, base_calculation_rule, daily_rate,
      daily_rate_base_days, business_days, eligible_calendar_days,
      period_calendar_days, eligibility_ratio, expected_work_days,
      paid_holiday_days, worked_days, approved_absences, pending_absences,
      rejected_absences, discounted_absences, identified_absences,
      total_late_minutes, total_early_leave_minutes,
      calculated_overtime_minutes, overtime_minutes, approved_overtime_minutes,
      extra_days, absence_discount_amount, overtime_amount, extra_day_amount,
      event_earnings_amount, event_discounts_amount, final_amount, pix_key,
      bank_name, bank_agency, bank_account, bank_account_type,
      period_status_snapshot, calculation_snapshot
    ) values (
      payroll_uuid, (item->>'employee_id')::uuid, (item->>'branch_id')::uuid,
      item->>'employee_name', item->>'branch_name', item->>'role',
      (item->>'employment_type')::public.employment_type,
      coalesce((item->>'base_salary')::numeric, 0),
      coalesce(item->>'base_calculation_rule', 'legacy'),
      coalesce((item->>'daily_rate')::numeric, 0),
      coalesce((item->>'daily_rate_base_days')::integer, 0),
      coalesce((item->>'business_days')::integer, 0),
      coalesce((item->>'eligible_calendar_days')::integer, 0),
      coalesce((item->>'period_calendar_days')::integer, 0),
      coalesce((item->>'eligibility_ratio')::numeric, 1),
      coalesce((item->>'expected_work_days')::integer, 0),
      coalesce((item->>'paid_holiday_days')::integer, 0),
      coalesce((item->>'worked_days')::integer, 0),
      coalesce((item->>'approved_absences')::integer, 0),
      coalesce((item->>'pending_absences')::integer, 0),
      coalesce((item->>'rejected_absences')::integer, 0),
      coalesce((item->>'discounted_absences')::integer, 0),
      coalesce((item->>'identified_absences')::integer, 0),
      coalesce((item->>'total_late_minutes')::integer, 0),
      coalesce((item->>'total_early_leave_minutes')::integer, 0),
      coalesce((item->>'calculated_overtime_minutes')::integer, 0),
      coalesce((item->>'overtime_minutes')::integer, 0),
      coalesce((item->>'approved_overtime_minutes')::integer, 0),
      coalesce((item->>'extra_days')::integer, 0),
      coalesce((item->>'absence_discount_amount')::numeric, 0),
      coalesce((item->>'overtime_amount')::numeric, 0),
      coalesce((item->>'extra_day_amount')::numeric, 0),
      coalesce((item->>'event_earnings_amount')::numeric, 0),
      coalesce((item->>'event_discounts_amount')::numeric, 0),
      coalesce((item->>'final_amount')::numeric, 0),
      nullif(item->>'pix_key', ''), nullif(item->>'bank_name', ''),
      nullif(item->>'bank_agency', ''), nullif(item->>'bank_account', ''),
      nullif(item->>'bank_account_type', ''),
      coalesce(item->>'period_status_snapshot', 'draft'),
      coalesce(item->'calculation_snapshot', '{}'::jsonb)
    );
  end loop;

  update public.payroll_periods set
    title = coalesce(period_patch->>'title', title),
    period_type = coalesce((period_patch->>'period_type')::public.payroll_period_type, period_type),
    start_date = coalesce((period_patch->>'start_date')::date, start_date),
    end_date = coalesce((period_patch->>'end_date')::date, end_date),
    branch_id = nullif(period_patch->>'branch_id', '')::uuid,
    payment_day = nullif(period_patch->>'payment_day', '')::integer,
    notes = nullif(period_patch->>'notes', ''),
    status = (period_patch->>'status')::public.payroll_status,
    closed_at = null,
    reopened_at = null,
    reopened_reason = null,
    closure_checklist = null,
    closure_override_reason = null,
    closure_snapshot = coalesce(period_patch->'closure_snapshot', '{}'::jsonb),
    updated_at = now()
  where id = payroll_uuid
  returning * into period_row;
  return period_row;
end;
$$;
revoke all on function public.replace_payroll_items_v021(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.replace_payroll_items_v021(uuid, uuid, jsonb, jsonb) to service_role;

-- RLS por filial e por finalidade para estruturas da v020.
drop policy if exists "admins read employee imports" on public.employee_import_batches;
drop policy if exists "admins insert employee imports" on public.employee_import_batches;
drop policy if exists "v021 scoped employee imports read" on public.employee_import_batches;
drop policy if exists "v021 scoped employee imports insert" on public.employee_import_batches;
create policy "v021 scoped employee imports read" on public.employee_import_batches
for select to authenticated using (
  imported_by = public.current_admin_id() or public.is_master_admin()
);
create policy "v021 scoped employee imports insert" on public.employee_import_batches
for insert to authenticated with check (
  imported_by = public.current_admin_id() and public.admin_has_permission('employees.import')
);

drop policy if exists "admins read hour bank" on public.hour_bank_movements;
drop policy if exists "admins insert hour bank" on public.hour_bank_movements;
drop policy if exists "v021 scoped hour bank read" on public.hour_bank_movements;
drop policy if exists "v021 scoped hour bank write" on public.hour_bank_movements;
create policy "v021 scoped hour bank read" on public.hour_bank_movements
for select to authenticated using (
  public.can_access_branch(branch_id) and public.admin_has_permission('hour_bank.view')
);
create policy "v021 scoped hour bank write" on public.hour_bank_movements
for all to authenticated using (
  public.can_access_branch(branch_id) and public.admin_has_permission('hour_bank.manage')
) with check (
  public.can_access_branch(branch_id) and public.admin_has_permission('hour_bank.manage')
);

drop policy if exists "admins read shift requests" on public.shift_requests;
drop policy if exists "admins write shift requests" on public.shift_requests;
drop policy if exists "v021 scoped shift requests read" on public.shift_requests;
drop policy if exists "v021 scoped shift requests write" on public.shift_requests;
create policy "v021 scoped shift requests read" on public.shift_requests
for select to authenticated using (
  public.can_access_branch(branch_id) and public.admin_has_permission('schedules.view')
);
create policy "v021 scoped shift requests write" on public.shift_requests
for all to authenticated using (
  public.can_access_branch(branch_id) and public.admin_has_permission('schedules.update')
) with check (
  public.can_access_branch(branch_id) and public.admin_has_permission('schedules.update')
);

drop policy if exists "admins read notifications" on public.admin_notifications;
drop policy if exists "v021 scoped notifications read" on public.admin_notifications;
create policy "v021 scoped notifications read" on public.admin_notifications
for select to authenticated using (
  (admin_user_id is null or admin_user_id = public.current_admin_id())
  and (branch_id is null or public.can_access_branch(branch_id))
);

drop policy if exists "admins read branch qr" on public.branch_qr_tokens;
drop policy if exists "admins write branch qr" on public.branch_qr_tokens;
drop policy if exists "v021 scoped branch qr read" on public.branch_qr_tokens;
drop policy if exists "v021 scoped branch qr write" on public.branch_qr_tokens;
create policy "v021 scoped branch qr read" on public.branch_qr_tokens
for select to authenticated using (public.can_access_branch(branch_id));
create policy "v021 scoped branch qr write" on public.branch_qr_tokens
for all to authenticated using (
  public.can_access_branch(branch_id) and public.admin_has_permission('branches.manage')
) with check (
  public.can_access_branch(branch_id) and public.admin_has_permission('branches.manage')
);

drop policy if exists "v020 admins departments" on public.departments;
drop policy if exists "v021 scoped departments" on public.departments;
create policy "v021 scoped departments" on public.departments
for all to authenticated using (
  (branch_id is null and public.admin_can_access_all_branches()) or public.can_access_branch(branch_id)
) with check (
  ((branch_id is null and public.admin_can_access_all_branches()) or public.can_access_branch(branch_id))
  and public.admin_has_permission('schedules.update')
);

drop policy if exists "v020 admins branch hours" on public.branch_operating_hours;
drop policy if exists "v021 scoped branch hours" on public.branch_operating_hours;
create policy "v021 scoped branch hours" on public.branch_operating_hours
for all to authenticated using (public.can_access_branch(branch_id))
with check (public.can_access_branch(branch_id) and public.admin_has_permission('branches.manage'));

drop policy if exists "v020 admins branch exceptions" on public.branch_operating_exceptions;
drop policy if exists "v021 scoped branch exceptions" on public.branch_operating_exceptions;
create policy "v021 scoped branch exceptions" on public.branch_operating_exceptions
for all to authenticated using (public.can_access_branch(branch_id))
with check (public.can_access_branch(branch_id) and public.admin_has_permission('branches.manage'));

drop policy if exists "v020 admins shift templates" on public.shift_templates;
drop policy if exists "v021 scoped shift templates" on public.shift_templates;
create policy "v021 scoped shift templates" on public.shift_templates
for all to authenticated using (
  (branch_id is null and public.is_admin()) or public.can_access_branch(branch_id)
) with check (
  ((branch_id is null and public.admin_can_access_all_branches()) or public.can_access_branch(branch_id))
  and public.admin_has_permission('schedules.update')
);

drop policy if exists "v020 admins schedule breaks" on public.schedule_breaks;
drop policy if exists "v021 scoped schedule breaks" on public.schedule_breaks;
create policy "v021 scoped schedule breaks" on public.schedule_breaks
for all to authenticated using (
  exists (
    select 1 from public.work_schedules schedule
    where schedule.id = schedule_breaks.schedule_id
      and public.can_access_branch(coalesce(schedule.branch_id, (select branch_id from public.employees where id = schedule.employee_id)))
  )
) with check (
  public.admin_has_permission('schedules.update')
  and exists (
    select 1 from public.work_schedules schedule
    where schedule.id = schedule_breaks.schedule_id
      and public.can_access_branch(coalesce(schedule.branch_id, (select branch_id from public.employees where id = schedule.employee_id)))
  )
);

drop policy if exists "v020 admins staffing requirements" on public.staffing_requirements;
drop policy if exists "v021 scoped staffing requirements" on public.staffing_requirements;
create policy "v021 scoped staffing requirements" on public.staffing_requirements
for all to authenticated using (public.can_access_branch(branch_id))
with check (public.can_access_branch(branch_id) and public.admin_has_permission('schedules.update'));

drop policy if exists "v020 financial payroll events" on public.payroll_events;
drop policy if exists "v021 payroll events read" on public.payroll_events;
drop policy if exists "v021 payroll events write" on public.payroll_events;
create policy "v021 payroll events read" on public.payroll_events
for select to authenticated using (public.has_financial_permission());
create policy "v021 payroll events write" on public.payroll_events
for all to authenticated using (public.admin_has_permission('payroll.calculate'))
with check (public.admin_has_permission('payroll.calculate'));

drop policy if exists "v020 financial payroll entries" on public.payroll_event_entries;
drop policy if exists "v021 payroll entries read" on public.payroll_event_entries;
drop policy if exists "v021 payroll entries write" on public.payroll_event_entries;
create policy "v021 payroll entries read" on public.payroll_event_entries
for select to authenticated using (
  public.has_financial_permission()
  and exists (
    select 1 from public.payroll_periods period
    where period.id = payroll_event_entries.payroll_period_id
      and (period.branch_id is null or public.can_access_branch(period.branch_id))
  )
);
create policy "v021 payroll entries write" on public.payroll_event_entries
for all to authenticated using (
  public.admin_has_permission('payroll.calculate')
  and exists (
    select 1 from public.payroll_periods period
    where period.id = payroll_event_entries.payroll_period_id
      and (period.branch_id is null or public.can_access_branch(period.branch_id))
  )
) with check (
  public.admin_has_permission('payroll.calculate')
  and exists (
    select 1 from public.employees employee
    where employee.id = payroll_event_entries.employee_id
      and public.can_access_branch(employee.branch_id)
  )
);

create index if not exists idx_work_schedules_published_engine_v021
  on public.work_schedules(employee_id, effective_from, effective_until)
  where active = true and schedule_status = 'published';
create index if not exists idx_employee_import_batches_owner_v021
  on public.employee_import_batches(imported_by, created_at desc);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'admin_notifications'
     ) then
    alter publication supabase_realtime add table public.admin_notifications;
  end if;
end $$;

comment on function public.replace_payroll_items_v021(uuid, uuid, jsonb, jsonb) is
  'Substitui itens e atualiza a prévia da folha em uma única transação, preservando a versão anterior em caso de erro.';
comment on function public.save_work_schedule_v021(uuid, jsonb, jsonb, uuid) is
  'Salva escala e intervalos atomicamente e bloqueia alteração de competências fechadas.';
