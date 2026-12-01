-- v2.4.0 — Nova versão de regra encerra a vigência anterior de forma atômica.

begin;

create or replace function public.create_payroll_rule_version_v240(
  administrator_uuid uuid,
  rule_record jsonb
)
returns public.payroll_rule_sets
language plpgsql
security definer
set search_path = public
as $$
declare
  branch_uuid uuid := nullif(rule_record->>'branch_id', '')::uuid;
  agreement_uuid uuid := nullif(rule_record->>'collective_agreement_id', '')::uuid;
  starts_on date := (rule_record->>'effective_from')::date;
  ends_on date := nullif(rule_record->>'effective_until', '')::date;
  requested_status text := coalesce(rule_record->>'status', 'draft');
  next_version integer;
  saved_rule public.payroll_rule_sets%rowtype;
begin
  if current_user not in ('service_role', 'postgres') then
    raise exception 'RPC restrita ao backend';
  end if;
  if starts_on is null then raise exception 'Vigência inicial obrigatória'; end if;
  if ends_on is not null and ends_on < starts_on then raise exception 'Vigência final inválida'; end if;
  if requested_status not in ('draft', 'homologated') then raise exception 'Status inválido'; end if;
  if not exists (
    select 1 from public.admin_users administrator
    where administrator.id = administrator_uuid
      and administrator.active
      and administrator.role::text in ('master_admin', 'rh_financeiro')
      and (requested_status <> 'homologated' or administrator.role::text = 'master_admin')
  ) then
    raise exception 'Administrador sem permissão para criar/homologar a regra';
  end if;
  if branch_uuid is not null
    and not public.admin_record_can_access_branch(administrator_uuid, branch_uuid)
  then
    raise exception 'Filial fora do escopo';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'payroll-rule:' || coalesce(branch_uuid::text, 'global') || ':' || coalesce(agreement_uuid::text, 'none'),
    0
  ));

  if requested_status = 'homologated' then
    if exists (
      select 1 from public.payroll_rule_sets previous
      where previous.status = 'homologated'
        and previous.branch_id is not distinct from branch_uuid
        and previous.collective_agreement_id is not distinct from agreement_uuid
        and previous.effective_from >= starts_on
        and (previous.effective_until is null or previous.effective_until >= starts_on)
    ) then
      raise exception 'Já existe regra homologada com início igual ou posterior neste escopo';
    end if;

    update public.payroll_rule_sets previous
    set effective_until = starts_on - 1,
        updated_at = now()
    where previous.status = 'homologated'
      and previous.branch_id is not distinct from branch_uuid
      and previous.collective_agreement_id is not distinct from agreement_uuid
      and previous.effective_from < starts_on
      and (previous.effective_until is null or previous.effective_until >= starts_on);
  end if;

  select coalesce(max(version), 0) + 1
  into next_version
  from public.payroll_rule_sets previous
  where previous.branch_id is not distinct from branch_uuid
    and previous.collective_agreement_id is not distinct from agreement_uuid;

  insert into public.payroll_rule_sets (
    name, branch_id, collective_agreement_id, effective_from, effective_until,
    regular_overtime_multiplier, holiday_overtime_multiplier, sunday_overtime_multiplier,
    night_additional_rate, night_start_time, night_end_time, night_hour_minutes,
    salary_proration_method, absence_day_divisor, fgts_rate, status, version,
    homologated_by, homologated_at, created_by
  ) values (
    trim(rule_record->>'name'), branch_uuid, agreement_uuid, starts_on, ends_on,
    (rule_record->>'regular_overtime_multiplier')::numeric,
    (rule_record->>'holiday_overtime_multiplier')::numeric,
    (rule_record->>'sunday_overtime_multiplier')::numeric,
    (rule_record->>'night_additional_rate')::numeric,
    (rule_record->>'night_start_time')::time,
    (rule_record->>'night_end_time')::time,
    (rule_record->>'night_hour_minutes')::numeric,
    rule_record->>'salary_proration_method',
    nullif(rule_record->>'absence_day_divisor', '')::numeric,
    (rule_record->>'fgts_rate')::numeric,
    requested_status,
    next_version,
    case when requested_status = 'homologated' then administrator_uuid else null end,
    case when requested_status = 'homologated' then now() else null end,
    administrator_uuid
  )
  returning * into saved_rule;

  insert into public.payroll_rule_versions (
    rule_set_id, version, snapshot, change_reason, created_by
  ) values (
    saved_rule.id, saved_rule.version, to_jsonb(saved_rule),
    coalesce(nullif(rule_record->>'change_reason', ''), 'Criação de nova versão por vigência'),
    administrator_uuid
  );

  return saved_rule;
end;
$$;

revoke all on function public.create_payroll_rule_version_v240(uuid, jsonb)
from public, anon, authenticated;
grant execute on function public.create_payroll_rule_version_v240(uuid, jsonb)
to service_role;

update public.system_releases
set migration_name = '023-028_v240_folha_profissional'
where version = '2.4.0';

commit;
