-- v2.4.0 — Banco de horas como livro-razão imutável.
-- Preserva integralmente os lançamentos existentes; nenhuma linha é removida ou alterada.

begin;

alter table public.hour_bank_movements
  add column if not exists reversal_of_id uuid references public.hour_bank_movements(id) on delete restrict,
  add column if not exists metadata jsonb not null default '{}'::jsonb;

create index if not exists idx_hour_bank_reversal_of_v240
  on public.hour_bank_movements(reversal_of_id)
  where reversal_of_id is not null;

create or replace function public.protect_hour_bank_ledger_v240()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'Movimentos do banco de horas são imutáveis; registre um lançamento de estorno';
end;
$$;

drop trigger if exists protect_hour_bank_ledger_v240 on public.hour_bank_movements;
create trigger protect_hour_bank_ledger_v240
before update or delete on public.hour_bank_movements
for each row execute function public.protect_hour_bank_ledger_v240();

comment on table public.hour_bank_movements is
  'Livro-razão imutável. Correções são novos movimentos com reversal_of_id e sinal inverso.';

commit;
