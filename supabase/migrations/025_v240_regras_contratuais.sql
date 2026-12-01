-- v2.4.0 — Versionamento transacional de divisor e regra contratual.

begin;

create or replace function public.save_employee_contract_rule_v240(
  employee_uuid uuid,
  administrator_uuid uuid,
  rule_record jsonb
)
returns public.employee_contract_rules
language plpgsql
security definer
set search_path = public
as $$
declare
  employee_row public.employees%rowtype;
  saved_rule public.employee_contract_rules%rowtype;
  effective_date date := (rule_record->>'effective_from')::date;
  next_version integer;
begin
  if current_user not in ('service_role', 'postgres') then
    raise exception 'RPC restrita ao backend';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('employee-contract:' || employee_uuid::text, 0));

  select * into employee_row
  from public.employees
  where id = employee_uuid
  for update;
  if employee_row.id is null then raise exception 'Funcionário não encontrado'; end if;

  if not exists (
    select 1
    from public.admin_users administrator
    where administrator.id = administrator_uuid
      and administrator.active
      and administrator.role::text in ('master_admin', 'rh_financeiro')
  ) then
    raise exception 'Administrador sem permissão financeira';
  end if;
  if not public.admin_record_can_access_branch(administrator_uuid, employee_row.branch_id) then
    raise exception 'Funcionário fora do escopo';
  end if;
  if effective_date is null then raise exception 'Vigência obrigatória'; end if;
  if coalesce((rule_record->>'salary_hour_divisor')::numeric, 0) <= 0 then
    raise exception 'Divisor de hora deve ser positivo';
  end if;
  if exists (
    select 1
    from public.payroll_periods period
    join public.payroll_items item
      on item.payroll_period_id = period.id
      and item.employee_id = employee_uuid
    where period.status::text in ('closed', 'closed_with_exceptions', 'paid')
      and effective_date between period.start_date and period.end_date
  ) then
    raise exception 'A vigência informada pertence a uma folha fechada ou paga';
  end if;

  update public.employee_contract_rules
  set effective_until = effective_date - 1,
      status = case when status = 'draft' then 'inactive' else status end
  where employee_id = employee_uuid
    and effective_until is null
    and effective_from < effective_date;

  select coalesce(max(version), 0) + 1
  into next_version
  from public.employee_contract_rules
  where employee_id = employee_uuid;

  insert into public.employee_contract_rules (
    employee_id, payroll_rule_set_id, collective_agreement_id,
    salary_hour_divisor, salary_day_divisor, weekly_hours, monthly_hours, fgts_rate,
    effective_from, effective_until, version, status, change_reason, created_by
  ) values (
    employee_uuid,
    nullif(rule_record->>'payroll_rule_set_id', '')::uuid,
    nullif(rule_record->>'collective_agreement_id', '')::uuid,
    (rule_record->>'salary_hour_divisor')::numeric,
    coalesce((rule_record->>'salary_day_divisor')::numeric, 30),
    nullif(rule_record->>'weekly_hours', '')::numeric,
    nullif(rule_record->>'monthly_hours', '')::numeric,
    nullif(rule_record->>'fgts_rate', '')::numeric,
    effective_date,
    nullif(rule_record->>'effective_until', '')::date,
    next_version,
    coalesce(rule_record->>'status', 'homologated'),
    rule_record->>'change_reason',
    administrator_uuid
  )
  returning * into saved_rule;

  -- Rascunhos ficam versionados para conferência, mas nunca alteram o cálculo
  -- vigente do funcionário antes da homologação explícita.
  if saved_rule.status = 'homologated' then
    update public.employees
    set salary_hour_divisor = saved_rule.salary_hour_divisor,
        salary_day_divisor = saved_rule.salary_day_divisor,
        weekly_hours = saved_rule.weekly_hours,
        monthly_hours = saved_rule.monthly_hours,
        fgts_rate = saved_rule.fgts_rate,
        payroll_rule_set_id = saved_rule.payroll_rule_set_id,
        collective_agreement_id = saved_rule.collective_agreement_id,
        updated_at = now()
    where id = employee_uuid;
  end if;

  insert into public.audit_logs (
    user_id, admin_user_id, user_email, actor_role, branch_id,
    action, entity, entity_id, old_data, new_data
  )
  select
    administrator.auth_user_id,
    administrator.id,
    administrator.email,
    administrator.role::text,
    employee_row.branch_id,
    'employee_contract_rule_v240',
    'employee_contract_rules',
    saved_rule.id::text,
    jsonb_build_object(
      'salary_hour_divisor', employee_row.salary_hour_divisor,
      'salary_day_divisor', employee_row.salary_day_divisor,
      'weekly_hours', employee_row.weekly_hours,
      'monthly_hours', employee_row.monthly_hours,
      'fgts_rate', employee_row.fgts_rate,
      'payroll_rule_set_id', employee_row.payroll_rule_set_id
    ),
    to_jsonb(saved_rule)
  from public.admin_users administrator
  where administrator.id = administrator_uuid;

  return saved_rule;
end;
$$;

revoke all on function public.save_employee_contract_rule_v240(uuid, uuid, jsonb)
from public, anon, authenticated;
grant execute on function public.save_employee_contract_rule_v240(uuid, uuid, jsonb)
to service_role;

comment on function public.save_employee_contract_rule_v240(uuid, uuid, jsonb) is
  'Versiona e audita a regra contratual; só atualiza o cadastro vigente após homologação.';

commit;
