-- v2.4.0 — Ajuste manual de folha por rubrica, com trilha imutável.

begin;

create or replace function public.apply_payroll_adjustment_v240(
  payroll_item_uuid uuid,
  administrator_uuid uuid,
  adjustment_amount numeric,
  adjustment_reason text,
  adjustment_notes text default null
)
returns public.payroll_items
language plpgsql
security definer
set search_path = public
as $$
declare
  item_row public.payroll_items%rowtype;
  period_row public.payroll_periods%rowtype;
  adjustment_id uuid;
  adjustment_nature text;
  absolute_amount numeric(14,2);
begin
  if current_user not in ('service_role', 'postgres') then
    raise exception 'RPC restrita ao backend';
  end if;
  if round(coalesce(adjustment_amount, 0), 2) = 0 then
    raise exception 'O ajuste deve ser diferente de zero';
  end if;
  if length(trim(coalesce(adjustment_reason, ''))) < 12 then
    raise exception 'Informe justificativa com pelo menos 12 caracteres';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('payroll-adjustment:' || payroll_item_uuid::text, 0));
  select * into item_row from public.payroll_items where id = payroll_item_uuid for update;
  if item_row.id is null then raise exception 'Item de folha não encontrado'; end if;
  select * into period_row from public.payroll_periods where id = item_row.payroll_period_id for update;
  if period_row.status::text in ('closed', 'closed_with_exceptions', 'paid') then
    raise exception 'Folha fechada ou paga não aceita ajustes';
  end if;
  if not exists (
    select 1 from public.admin_users administrator
    where administrator.id = administrator_uuid
      and administrator.active
      and administrator.role::text in ('master_admin', 'rh_financeiro')
  ) then
    raise exception 'Administrador sem permissão financeira';
  end if;
  if not public.admin_record_can_access_branch(administrator_uuid, item_row.branch_id) then
    raise exception 'Item fora do escopo';
  end if;

  adjustment_nature := case when adjustment_amount > 0 then 'earning' else 'discount' end;
  absolute_amount := abs(round(adjustment_amount, 2));

  insert into public.payroll_adjustments (
    payroll_period_id, payroll_item_id, employee_id, field_name,
    previous_value, new_value, reason, created_by
  ) values (
    item_row.payroll_period_id, item_row.id, item_row.employee_id, 'manual_adjustment',
    jsonb_build_object(
      'gross_earnings', item_row.gross_earnings,
      'total_discounts', item_row.total_discounts,
      'final_amount', item_row.final_amount
    ),
    jsonb_build_object(
      'amount', round(adjustment_amount, 2),
      'nature', adjustment_nature,
      'notes', nullif(trim(coalesce(adjustment_notes, '')), '')
    ),
    trim(adjustment_reason),
    administrator_uuid
  )
  returning id into adjustment_id;

  insert into public.payroll_item_rubrics (
    payroll_period_id, payroll_item_id, employee_id, branch_id,
    code, name, nature, quantity, reference_value, calculation_base, amount,
    incidence_inss, incidence_irrf, incidence_fgts,
    source_type, source_id, line_key, rule_version, calculation_details
  ) values (
    item_row.payroll_period_id, item_row.id, item_row.employee_id, item_row.branch_id,
    case when adjustment_amount > 0 then 'AJUSTE-CREDITO' else 'AJUSTE-DEBITO' end,
    'Ajuste manual autorizado', adjustment_nature, 1, absolute_amount, 0, absolute_amount,
    false, false, false,
    'manual_adjustment', adjustment_id::text, 'manual-adjustment:' || adjustment_id::text,
    'v2.4.0',
    jsonb_build_object('reason', trim(adjustment_reason), 'notes', adjustment_notes)
  );

  update public.payroll_items
  set gross_earnings = round(gross_earnings + case when adjustment_amount > 0 then absolute_amount else 0 end, 2),
      total_discounts = round(total_discounts + case when adjustment_amount < 0 then absolute_amount else 0 end, 2),
      event_earnings_amount = round(event_earnings_amount + case when adjustment_amount > 0 then absolute_amount else 0 end, 2),
      event_discounts_amount = round(event_discounts_amount + case when adjustment_amount < 0 then absolute_amount else 0 end, 2),
      final_amount = greatest(0, round(final_amount + adjustment_amount, 2)),
      notes = coalesce(nullif(trim(coalesce(adjustment_notes, '')), ''), notes),
      calculation_snapshot = coalesce(calculation_snapshot, '{}'::jsonb)
        || jsonb_build_object(
          'last_manual_adjustment',
          jsonb_build_object('id', adjustment_id, 'amount', round(adjustment_amount, 2), 'reason', trim(adjustment_reason))
        )
  where id = payroll_item_uuid
  returning * into item_row;

  return item_row;
end;
$$;

revoke all on function public.apply_payroll_adjustment_v240(uuid, uuid, numeric, text, text)
from public, anon, authenticated;
grant execute on function public.apply_payroll_adjustment_v240(uuid, uuid, numeric, text, text)
to service_role;

comment on function public.apply_payroll_adjustment_v240(uuid, uuid, numeric, text, text) is
  'Aplica ajuste financeiro por rubrica e registra o antes/depois na mesma transação.';

insert into public.system_releases(version, migration_name, preservation_note)
values (
  '2.4.0',
  '023-027_v240_folha_profissional',
  'Atualização incremental: preserva funcionários, salários, pontos, PINs, folhas, banco de horas, filiais, endereços e coordenadas GPS.'
)
on conflict (version) do update
set migration_name = excluded.migration_name,
    preservation_note = excluded.preservation_note;

commit;
