-- v2.4.2 - Integridade entre escala publicada, filial, GPS e registro de ponto.
-- Migração incremental e não destrutiva.
-- Não remove nem altera funcionários, salários, pontos existentes, filiais ou GPS.

begin;

do $$
declare
  missing_objects text[] := '{}';
begin
  if to_regclass('public.employees') is null then missing_objects := array_append(missing_objects, 'public.employees'); end if;
  if to_regclass('public.branches') is null then missing_objects := array_append(missing_objects, 'public.branches'); end if;
  if to_regclass('public.work_schedules') is null then missing_objects := array_append(missing_objects, 'public.work_schedules'); end if;
  if to_regclass('public.time_entries') is null then missing_objects := array_append(missing_objects, 'public.time_entries'); end if;
  if to_regclass('public.employee_branch_authorizations') is null then missing_objects := array_append(missing_objects, 'public.employee_branch_authorizations'); end if;
  if array_length(missing_objects, 1) is not null then
    raise exception 'Pré-requisitos da v2.4.2 ausentes: %', array_to_string(missing_objects, ', ');
  end if;
end $$;

create index if not exists idx_work_schedules_clock_branch_v242
  on public.work_schedules(employee_id, branch_id, effective_from, effective_until)
  where active = true and schedule_status = 'published';

-- Registro atômico v2.4.2. Uma escala publicada e aplicável passa a ser uma
-- autorização formal para a filial definida na própria escala. A validação
-- continua restrita ao backend, exige filial ativa e mantém idempotência.
create or replace function public.register_time_entry_v242(entry_record jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  employee_uuid uuid := (entry_record->>'employee_id')::uuid;
  branch_uuid uuid := (entry_record->>'branch_id')::uuid;
  schedule_uuid uuid := nullif(entry_record->>'applied_schedule_id', '')::uuid;
  entry_day date := (entry_record->>'entry_date')::date;
  entry_time timestamptz := (entry_record->>'entry_timestamp')::timestamptz;
  requested_action text := entry_record->>'action';
  requested_status text := coalesce(entry_record->>'status', 'valid');
  request_key text := nullif(entry_record->>'idempotency_key', '');
  existing_id uuid;
  new_id uuid := gen_random_uuid();
  last_action text;
  latest_timestamp timestamptz;
  lunch_completed boolean := false;
  usable_count integer := 0;
  completed_breaks integer := 0;
  provided_break_sequence integer;
  calculated_break_sequence integer;
  allowed boolean := false;
  persisted jsonb;
begin
  if current_user not in ('service_role', 'postgres') then
    raise exception 'RPC restrita ao backend';
  end if;
  if employee_uuid is null or branch_uuid is null or entry_day is null or entry_time is null then
    raise exception 'Funcionário, filial, data e horário são obrigatórios';
  end if;
  if requested_action not in ('start_shift', 'start_lunch', 'end_lunch', 'start_break', 'end_break', 'end_shift') then
    raise exception 'Ação de ponto inválida';
  end if;
  if requested_status not in ('valid', 'pending_review', 'blocked', 'adjusted') then
    raise exception 'Status de ponto inválido para registro público';
  end if;
  if (entry_time at time zone 'America/Fortaleza')::date <> entry_day then
    raise exception 'A data do ponto não corresponde ao horário em America/Fortaleza';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(employee_uuid::text || ':' || entry_day::text, 0));

  if request_key is not null then
    select id
    into existing_id
    from public.time_entries
    where idempotency_key = request_key;

    if existing_id is not null then
      if not exists (
        select 1
        from public.time_entries
        where id = existing_id
          and employee_id = employee_uuid
      ) then
        raise exception 'Chave de idempotência pertence a outro funcionário';
      end if;
      return jsonb_build_object('entry_id', existing_id, 'repeated', true);
    end if;
  end if;

  if not exists (
    select 1 from public.employees
    where id = employee_uuid and active
  ) then
    raise exception 'Funcionário ativo não encontrado';
  end if;
  if not exists (
    select 1 from public.branches
    where id = branch_uuid and active
  ) then
    raise exception 'Filial ativa não encontrada';
  end if;

  if not exists (
    select 1
    from public.employees employee
    where employee.id = employee_uuid
      and (
        employee.branch_id = branch_uuid
        or exists (
          select 1
          from public.employee_branch_authorizations branch_auth
          where branch_auth.employee_id = employee_uuid
            and branch_auth.branch_id = branch_uuid
            and branch_auth.active
            and entry_day between branch_auth.starts_on and branch_auth.ends_on
        )
        or exists (
          select 1
          from public.work_schedules scheduled
          where scheduled.id = schedule_uuid
            and scheduled.employee_id = employee_uuid
            and coalesce(scheduled.branch_id, employee.branch_id) = branch_uuid
            and scheduled.active
            and scheduled.schedule_status = 'published'
            and scheduled.schedule_type not in ('day_off', 'holiday')
            and scheduled.effective_from <= entry_day
            and coalesce(scheduled.effective_until, '9999-12-31'::date) >= entry_day
            and (
              scheduled.specific_date = entry_day
              or (
                scheduled.specific_date is null
                and scheduled.rotation_cycle_days is not null
                and scheduled.rotation_work_days is not null
                and scheduled.rotation_anchor_date is not null
                and entry_day >= scheduled.rotation_anchor_date
                and (
                  (entry_day - scheduled.rotation_anchor_date)
                  % scheduled.rotation_cycle_days
                ) < scheduled.rotation_work_days
              )
              or (
                scheduled.specific_date is null
                and scheduled.rotation_cycle_days is null
                and scheduled.weekday = extract(dow from entry_day)::integer
              )
              or (
                scheduled.specific_date is null
                and scheduled.rotation_cycle_days is null
                and scheduled.weekday is null
                and extract(dow from entry_day)::integer = any(scheduled.work_days)
              )
            )
        )
      )
  ) then
    raise exception 'Funcionário sem autorização para esta filial na data informada';
  end if;

  select
    count(*),
    (array_agg(entry.action::text order by entry.entry_timestamp desc, entry.created_at desc, entry.id desc))[1],
    max(entry.entry_timestamp),
    bool_or(entry.action::text = 'end_lunch'),
    count(*) filter (where entry.action::text = 'end_break')
  into usable_count, last_action, latest_timestamp, lunch_completed, completed_breaks
  from public.time_entries entry
  where entry.employee_id = employee_uuid
    and entry.entry_date = entry_day
    and entry.status::text in ('valid', 'pending_review', 'adjusted');

  if latest_timestamp is not null and entry_time < latest_timestamp then
    raise exception 'O horário informado é anterior ao último ponto da jornada';
  end if;
  if usable_count = 0 then
    allowed := requested_action = 'start_shift';
  elsif last_action = 'start_shift' then
    allowed := requested_action in ('start_lunch', 'start_break', 'end_shift');
  elsif last_action = 'start_break' then
    allowed := requested_action = 'end_break';
  elsif last_action = 'end_break' then
    allowed := requested_action in (
      case when lunch_completed then 'start_break' else 'start_lunch' end,
      'end_shift'
    );
  elsif last_action = 'start_lunch' then
    allowed := requested_action = 'end_lunch';
  elsif last_action = 'end_lunch' then
    allowed := requested_action in ('start_break', 'end_shift');
  else
    allowed := false;
  end if;
  if not allowed then
    raise exception 'Ação de ponto fora de ordem para a jornada atual';
  end if;

  if requested_action not in ('start_break', 'end_break') and exists (
    select 1
    from public.time_entries entry
    where entry.employee_id = employee_uuid
      and entry.entry_date = entry_day
      and entry.action::text = requested_action
      and entry.status::text in ('valid', 'pending_review', 'adjusted')
  ) then
    raise exception 'Este ponto já existe na jornada';
  end if;

  if requested_action in ('start_break', 'end_break') then
    calculated_break_sequence := completed_breaks + 1;
    provided_break_sequence := nullif(entry_record->>'break_sequence', '')::integer;
    if provided_break_sequence is not null
       and provided_break_sequence <> calculated_break_sequence then
      raise exception 'Sequência de intervalo inválida';
    end if;
  end if;

  persisted := entry_record || jsonb_build_object(
    'id', new_id,
    'employee_id', employee_uuid,
    'branch_id', branch_uuid,
    'entry_date', entry_day,
    'work_period_reference', coalesce(
      nullif(entry_record->>'work_period_reference', '')::date,
      entry_day
    ),
    'entry_timestamp', entry_time,
    'action', requested_action,
    'status', requested_status,
    'break_sequence', calculated_break_sequence,
    'created_at', now(),
    'server_received_at', now()
  );

  insert into public.time_entries
  select (jsonb_populate_record(null::public.time_entries, persisted)).*;

  return jsonb_build_object('entry_id', new_id, 'repeated', false);
end;
$$;

revoke all on function public.register_time_entry_v242(jsonb)
from public, anon, authenticated;
grant execute on function public.register_time_entry_v242(jsonb)
to service_role;

comment on function public.register_time_entry_v242(jsonb) is
  'Registra ponto atomicamente e reconhece escala publicada como autorização formal da filial da jornada.';

insert into public.system_releases(version, migration_name, preservation_note)
values (
  '2.4.2',
  '030_v242_integridade_escala_registro_ponto.sql',
  'Correção incremental: integra escala publicada, filial e ponto sem alterar funcionários, salários, pontos existentes, filiais ou GPS.'
)
on conflict (version) do update
set migration_name = excluded.migration_name,
    preservation_note = excluded.preservation_note;

commit;
