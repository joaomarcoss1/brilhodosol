-- v2.4.1 — Hotfix transacional da folha.
-- Corrige o envio de NULL para payroll_periods.closure_checklist e
-- normaliza valores JSON nulos sem remover folhas, pontos ou funcionários.

begin;

do $preflight$
begin
  if to_regclass('public.payroll_periods') is null
    or to_regprocedure('public.replace_payroll_v240(uuid,uuid,jsonb,jsonb,jsonb)') is null
    or to_regclass('public.system_releases') is null
  then
    raise exception 'Pré-requisitos da v2.4.1 ausentes: aplique primeiro as migrations 021 a 028.';
  end if;

  if not exists (
    select 1 from public.system_releases where version = '2.4.0'
  ) then
    raise exception 'Versão 2.4.0 não registrada. Valide as migrations 023 a 028 antes deste hotfix.';
  end if;
end
$preflight$;

alter table public.payroll_periods
  alter column closure_checklist set default '[]'::jsonb,
  alter column closure_snapshot set default '{}'::jsonb;

create or replace function public.replace_payroll_v240(
  payroll_uuid uuid,
  administrator_uuid uuid,
  period_patch jsonb,
  item_rows jsonb,
  rubric_rows jsonb
)
returns public.payroll_periods
language plpgsql
security definer
set search_path = public
as $$
declare
  period_row public.payroll_periods%rowtype;
  item jsonb;
  rubric jsonb;
  inserted_item_id uuid;
  item_employee_id uuid;
begin
  if current_user not in ('service_role', 'postgres') then
    raise exception 'RPC restrita ao backend';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('payroll-v240:' || payroll_uuid::text, 0));

  select * into period_row
  from public.payroll_periods
  where id = payroll_uuid
  for update;

  if period_row.id is null then
    raise exception 'Folha não encontrada';
  end if;
  if period_row.status::text not in (
    'draft', 'incomplete_preview', 'attendance_pending', 'calculated',
    'checking', 'ready', 'hr_approved', 'financial_approved',
    'reviewed', 'reopened'
  ) then
    raise exception 'Folha fechada ou paga não pode ser recalculada';
  end if;
  if not exists (
    select 1
    from public.admin_users administrator
    where administrator.id = administrator_uuid
      and administrator.active
      and administrator.role::text in ('master_admin', 'rh_financeiro')
  ) then
    raise exception 'Administrador sem permissão de cálculo';
  end if;
  if period_row.branch_id is not null
    and not public.admin_record_can_access_branch(administrator_uuid, period_row.branch_id)
  then
    raise exception 'Folha fora do escopo';
  end if;
  if jsonb_typeof(item_rows) <> 'array' then
    raise exception 'Itens inválidos';
  end if;
  if jsonb_typeof(rubric_rows) <> 'array' then
    raise exception 'Rubricas inválidas';
  end if;
  if exists (
    select 1 from public.payroll_adjustments
    where payroll_period_id = payroll_uuid
  ) then
    raise exception 'A folha possui ajustes manuais auditados e não pode ser recalculada. Crie uma nova competência ou reverta o ajuste por uma nova rubrica.';
  end if;

  delete from public.payroll_item_rubrics where payroll_period_id = payroll_uuid;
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
      period_status_snapshot, calculation_snapshot,
      gross_earnings, total_discounts, inss_base, inss_amount,
      irrf_base, irrf_amount, fgts_base, fgts_amount, employer_cost,
      salary_hour_divisor, calculation_version, legal_tables_snapshot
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
      coalesce(item->'calculation_snapshot', '{}'::jsonb),
      coalesce((item->>'gross_earnings')::numeric, 0),
      coalesce((item->>'total_discounts')::numeric, 0),
      coalesce((item->>'inss_base')::numeric, 0),
      coalesce((item->>'inss_amount')::numeric, 0),
      coalesce((item->>'irrf_base')::numeric, 0),
      coalesce((item->>'irrf_amount')::numeric, 0),
      coalesce((item->>'fgts_base')::numeric, 0),
      coalesce((item->>'fgts_amount')::numeric, 0),
      coalesce((item->>'employer_cost')::numeric, 0),
      nullif(item->>'salary_hour_divisor', '')::numeric,
      coalesce(item->>'calculation_version', 'v2.4.0'),
      coalesce(item->'legal_tables_snapshot', '{}'::jsonb)
    )
    returning id into inserted_item_id;
  end loop;

  for rubric in select value from jsonb_array_elements(rubric_rows)
  loop
    item_employee_id := (rubric->>'employee_id')::uuid;
    select id into inserted_item_id
    from public.payroll_items
    where payroll_period_id = payroll_uuid
      and employee_id = item_employee_id;

    if inserted_item_id is null then
      raise exception 'Rubrica sem item de folha correspondente';
    end if;
    if not public.admin_record_can_access_branch(administrator_uuid, (rubric->>'branch_id')::uuid) then
      raise exception 'Rubrica fora do escopo';
    end if;

    insert into public.payroll_item_rubrics (
      payroll_period_id, payroll_item_id, employee_id, branch_id,
      rubric_id, event_entry_id, code, name, nature, quantity,
      reference_value, percentage, calculation_base, amount,
      incidence_inss, incidence_irrf, incidence_fgts, esocial_nature_code,
      source_type, source_id, line_key, rule_version, calculation_details
    ) values (
      payroll_uuid, inserted_item_id, item_employee_id, (rubric->>'branch_id')::uuid,
      nullif(rubric->>'rubric_id', '')::uuid,
      nullif(rubric->>'event_entry_id', '')::uuid,
      rubric->>'code', rubric->>'name', rubric->>'nature',
      coalesce((rubric->>'quantity')::numeric, 1),
      coalesce((rubric->>'reference_value')::numeric, 0),
      nullif(rubric->>'percentage', '')::numeric,
      coalesce((rubric->>'calculation_base')::numeric, 0),
      coalesce((rubric->>'amount')::numeric, 0),
      coalesce((rubric->>'incidence_inss')::boolean, false),
      coalesce((rubric->>'incidence_irrf')::boolean, false),
      coalesce((rubric->>'incidence_fgts')::boolean, false),
      nullif(rubric->>'esocial_nature_code', ''),
      rubric->>'source_type', nullif(rubric->>'source_id', ''),
      rubric->>'line_key', nullif(rubric->>'rule_version', ''),
      coalesce(rubric->'calculation_details', '{}'::jsonb)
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
    closure_checklist = coalesce(
      nullif(period_patch->'closure_checklist', 'null'::jsonb),
      '[]'::jsonb
    ),
    closure_override_reason = null,
    closure_snapshot = coalesce(
      nullif(period_patch->'closure_snapshot', 'null'::jsonb),
      '{}'::jsonb
    ),
    updated_at = now()
  where id = payroll_uuid
  returning * into period_row;

  return period_row;
end;
$$;

revoke all on function public.replace_payroll_v240(uuid, uuid, jsonb, jsonb, jsonb)
from public, anon, authenticated;
grant execute on function public.replace_payroll_v240(uuid, uuid, jsonb, jsonb, jsonb)
to service_role;

insert into public.system_releases(version, migration_name, preservation_note)
values (
  '2.4.1',
  '029_v241_corrige_closure_checklist_folha.sql',
  'Hotfix incremental: corrige o checklist da folha sem alterar funcionários, salários, pontos, filiais ou GPS.'
)
on conflict (version) do update
set migration_name = excluded.migration_name,
    preservation_note = excluded.preservation_note;

commit;

comment on function public.replace_payroll_v240(uuid, uuid, jsonb, jsonb, jsonb) is
  'Recalcula itens e rubricas na mesma transação e normaliza checklist/snapshot obrigatórios da folha.';
