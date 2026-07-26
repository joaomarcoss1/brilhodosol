-- Brilho do Sol Ponto e RH v2.3.0
-- CORREÇÃO: alias reservado "authorization" substituído por "branch_auth".
-- MIGRAÇÃO ESTRITAMENTE INCREMENTAL.
-- Não remove, recria, trunca nem atualiza funcionários, PINs, salários, pontos,
-- folhas, filiais, endereços ou coordenadas GPS existentes.

begin;

do $preflight$
declare
  missing_objects text[] := '{}';
begin
  if to_regclass('public.employees') is null then missing_objects := array_append(missing_objects, 'public.employees'); end if;
  if to_regclass('public.time_entries') is null then missing_objects := array_append(missing_objects, 'public.time_entries'); end if;
  if to_regclass('public.branches') is null then missing_objects := array_append(missing_objects, 'public.branches'); end if;
  if to_regclass('public.audit_logs') is null then missing_objects := array_append(missing_objects, 'public.audit_logs'); end if;
  if to_regprocedure('public.admin_record_has_permission_v220(uuid,text)') is null then
    missing_objects := array_append(missing_objects, 'public.admin_record_has_permission_v220');
  end if;
  if to_regprocedure('public.admin_record_can_access_branch(uuid,uuid)') is null then
    missing_objects := array_append(missing_objects, 'public.admin_record_can_access_branch');
  end if;
  if cardinality(missing_objects) > 0 then
    raise exception 'Pré-requisitos da v2.3 ausentes: %. Aplique primeiro todas as migrations até 021_v220_integridade_escalas_performance.sql.',
      array_to_string(missing_objects, ', ');
  end if;
end
$preflight$;

insert into public.system_releases(version, migration_name, preservation_note)
values (
  '2.3.0',
  '022_v230_atomicidade_homologacao.sql',
  'Migração incremental: adiciona atomicidade e validações futuras sem alterar funcionários, salários, pontos ou GPS existentes.'
)
on conflict (version) do nothing;

-- NOT VALID não varre nem modifica linhas antigas, mas protege todas as novas
-- inserções e futuras alterações contra coordenadas e raios impossíveis.
do $branch_constraints$
begin
  if not exists (select 1 from pg_constraint where conname = 'branches_latitude_range_v230') then
    alter table public.branches
      add constraint branches_latitude_range_v230
      check (latitude is null or latitude between -90 and 90) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'branches_longitude_range_v230') then
    alter table public.branches
      add constraint branches_longitude_range_v230
      check (longitude is null or longitude between -180 and 180) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'branches_radius_range_v230') then
    alter table public.branches
      add constraint branches_radius_range_v230
      check (allowed_radius_meters between 10 and 10000) not valid;
  end if;
end
$branch_constraints$;

create index if not exists idx_time_entries_employee_date_timestamp_v230
  on public.time_entries(employee_id, entry_date, entry_timestamp);

-- Impede que dois cadastros concorrentes criem o mesmo documento. O gatilho só
-- atua em novos documentos ou quando o documento é efetivamente alterado.
create or replace function public.enforce_employee_document_unique_v230()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_document text;
begin
  if tg_op = 'UPDATE' and new.document is not distinct from old.document then
    return new;
  end if;
  normalized_document := nullif(regexp_replace(lower(trim(coalesce(new.document, ''))), '[^a-z0-9]+', '', 'g'), '');
  if normalized_document is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('employee-document:' || normalized_document, 0));
  if exists (
    select 1
    from public.employees employee
    where employee.id <> new.id
      and nullif(regexp_replace(lower(trim(coalesce(employee.document, ''))), '[^a-z0-9]+', '', 'g'), '') = normalized_document
  ) then
    raise exception 'Já existe um funcionário com este documento';
  end if;
  return new;
end;
$$;

drop trigger if exists employees_document_unique_v230 on public.employees;
create trigger employees_document_unique_v230
before insert or update of document on public.employees
for each row execute function public.enforce_employee_document_unique_v230();

revoke all on function public.enforce_employee_document_unique_v230() from public, anon, authenticated;

-- Registro público atômico: o bloqueio transacional serializa as batidas do
-- mesmo funcionário/dia. A ordem é conferida novamente dentro do banco.
create or replace function public.register_time_entry_v230(entry_record jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  employee_uuid uuid := (entry_record->>'employee_id')::uuid;
  branch_uuid uuid := (entry_record->>'branch_id')::uuid;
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
  if current_user not in ('service_role', 'postgres') then raise exception 'RPC restrita ao backend'; end if;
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
    select id into existing_id from public.time_entries where idempotency_key = request_key;
    if existing_id is not null then
      if not exists (select 1 from public.time_entries where id = existing_id and employee_id = employee_uuid) then
        raise exception 'Chave de idempotência pertence a outro funcionário';
      end if;
      return jsonb_build_object('entry_id', existing_id, 'repeated', true);
    end if;
  end if;

  if not exists (select 1 from public.employees where id = employee_uuid and active) then
    raise exception 'Funcionário ativo não encontrado';
  end if;
  if not exists (select 1 from public.branches where id = branch_uuid and active) then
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
  if not allowed then raise exception 'Ação de ponto fora de ordem para a jornada atual'; end if;

  if requested_action not in ('start_break', 'end_break') and exists (
    select 1 from public.time_entries entry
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
    if provided_break_sequence is not null and provided_break_sequence <> calculated_break_sequence then
      raise exception 'Sequência de intervalo inválida';
    end if;
  end if;

  persisted := entry_record || jsonb_build_object(
    'id', new_id,
    'employee_id', employee_uuid,
    'branch_id', branch_uuid,
    'entry_date', entry_day,
    'work_period_reference', coalesce(nullif(entry_record->>'work_period_reference', '')::date, entry_day),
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

revoke all on function public.register_time_entry_v230(jsonb) from public, anon, authenticated;
grant execute on function public.register_time_entry_v230(jsonb) to service_role;

-- Lançamento administrativo atômico: valida permissão, filial, folha fechada,
-- ordem da jornada e grava auditoria na mesma transação.
create or replace function public.create_manual_time_entry_v230(
  entry_record jsonb,
  administrator_uuid uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  employee_uuid uuid := (entry_record->>'employee_id')::uuid;
  branch_uuid uuid := (entry_record->>'branch_id')::uuid;
  entry_day date := (entry_record->>'entry_date')::date;
  reason_value text := trim(coalesce(entry_record->>'adjustment_reason', ''));
  registration jsonb;
  entry_uuid uuid;
  auth_uuid uuid;
begin
  if current_user not in ('service_role', 'postgres') then raise exception 'RPC restrita ao backend'; end if;
  if not public.admin_record_has_permission_v220(administrator_uuid, 'time_entries.adjust') then
    raise exception 'Administrador sem permissão para ajustar ponto';
  end if;
  if not public.admin_record_can_access_branch(administrator_uuid, branch_uuid) then
    raise exception 'Filial fora do escopo administrativo';
  end if;
  if length(reason_value) < 5 then raise exception 'Lançamento manual exige justificativa'; end if;
  if exists (
    select 1
    from public.payroll_periods period
    join public.payroll_items item on item.payroll_period_id = period.id
    where item.employee_id = employee_uuid
      and period.status::text in ('closed', 'closed_with_exceptions', 'paid')
      and entry_day between period.start_date and period.end_date
  ) then
    raise exception 'A data pertence a uma folha fechada ou paga';
  end if;

  select auth_user_id into auth_uuid from public.admin_users where id = administrator_uuid and active;
  registration := public.register_time_entry_v230(
    entry_record || jsonb_build_object(
      'status', 'adjusted',
      'occurrence_review_status', 'adjusted',
      'review_flags', coalesce(entry_record->'review_flags', '["ponto_adicionado_manual"]'::jsonb),
      'idempotency_key', null
    )
  );
  entry_uuid := (registration->>'entry_id')::uuid;

  update public.time_entries
  set adjusted_by = auth_uuid,
      adjusted_at = now(),
      adjustment_reason = reason_value,
      device_info = coalesce(nullif(entry_record->>'device_info', ''), 'lançamento administrativo')
  where id = entry_uuid;

  insert into public.audit_logs (
    user_id, admin_user_id, user_email, actor_role, branch_id,
    action, entity, entity_id, old_data, new_data, reason, operation_origin
  )
  select
    administrator.auth_user_id, administrator.id, administrator.email,
    administrator.role::text, branch_uuid, 'manual_create_transactional',
    'time_entries', entry_uuid::text, null,
    jsonb_build_object('entry_id', entry_uuid, 'employee_id', employee_uuid, 'entry_date', entry_day),
    reason_value, 'rpc_v230'
  from public.admin_users administrator where administrator.id = administrator_uuid;

  return entry_uuid;
end;
$$;

revoke all on function public.create_manual_time_entry_v230(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.create_manual_time_entry_v230(jsonb, uuid) to service_role;

-- Compatibiliza o ajuste imutável da v2.2 com o mesmo bloqueio usado pelas
-- batidas públicas e lançamentos manuais da v2.3.
create or replace function public.adjust_time_entry_v230(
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
  employee_uuid uuid;
  old_day date;
  new_day date := (replacement->>'entry_date')::date;
  old_lock bigint;
  new_lock bigint;
begin
  if current_user not in ('service_role', 'postgres') then raise exception 'RPC restrita ao backend'; end if;
  select employee_id, entry_date into employee_uuid, old_day
  from public.time_entries where id = entry_uuid;
  if employee_uuid is null then raise exception 'Ponto não encontrado'; end if;
  old_lock := hashtextextended(employee_uuid::text || ':' || old_day::text, 0);
  new_lock := hashtextextended(employee_uuid::text || ':' || new_day::text, 0);
  perform pg_advisory_xact_lock(least(old_lock, new_lock));
  if old_lock <> new_lock then perform pg_advisory_xact_lock(greatest(old_lock, new_lock)); end if;
  return public.adjust_time_entry_v220(entry_uuid, replacement, administrator_uuid);
end;
$$;

revoke all on function public.adjust_time_entry_v230(uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.adjust_time_entry_v230(uuid, jsonb, uuid) to service_role;

-- Aplica todo o lote de funcionários em uma única transação. Qualquer falha em
-- uma linha desfaz criações e atualizações anteriores do mesmo lote.
create or replace function public.apply_employee_import_v230(
  operations jsonb,
  administrator_uuid uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  operation jsonb;
  operation_index integer := 0;
  affected_uuid uuid;
  result_rows jsonb := '[]'::jsonb;
begin
  if current_user not in ('service_role', 'postgres') then raise exception 'RPC restrita ao backend'; end if;
  if jsonb_typeof(operations) <> 'array' or jsonb_array_length(operations) > 1000 then
    raise exception 'Lote de importação inválido';
  end if;
  for operation in select value from jsonb_array_elements(operations)
  loop
    operation_index := operation_index + 1;
    if operation->>'action' = 'create' then
      affected_uuid := public.create_employee_v220(
        operation->'employee_record',
        operation->>'pin_hash_value',
        operation->'schedule_record',
        administrator_uuid
      );
    elsif operation->>'action' = 'update' then
      affected_uuid := public.update_employee_v220(
        (operation->>'employee_id')::uuid,
        operation->'employee_patch',
        administrator_uuid,
        nullif(operation->>'salary_valid_from', '')::date,
        nullif(operation->>'salary_change_reason', ''),
        nullif(operation->>'pin_hash_value', '')
      );
    else
      raise exception 'Ação inválida na linha % do lote', operation_index;
    end if;
    result_rows := result_rows || jsonb_build_array(jsonb_build_object(
      'operation_index', operation_index,
      'employee_id', affected_uuid,
      'action', operation->>'action'
    ));
  end loop;
  return result_rows;
end;
$$;

revoke all on function public.apply_employee_import_v230(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.apply_employee_import_v230(jsonb, uuid) to service_role;

comment on function public.register_time_entry_v230(jsonb) is
  'Serializa e valida atomicamente batidas do mesmo funcionário/jornada, preservando idempotência.';
comment on function public.create_manual_time_entry_v230(jsonb, uuid) is
  'Cria ponto manual e auditoria na mesma transação, com permissão, escopo, folha e ordem validados no banco.';
comment on function public.adjust_time_entry_v230(uuid, jsonb, uuid) is
  'Serializa o ajuste imutável da v2.2 com batidas concorrentes da mesma jornada.';
comment on function public.apply_employee_import_v230(jsonb, uuid) is
  'Aplica um lote de criação/atualização de funcionários com rollback integral em caso de falha.';

commit;