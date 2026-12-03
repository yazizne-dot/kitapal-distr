-- Production project: tgiwtfavkuphllpgtuck.
-- Pilot data: Paidaly (Астана), July–September 2026 only.
begin;

alter table public.targets
  add column if not exists historical_paid numeric(14,2) not null default 0
    check (historical_paid >= 0);

-- Some restored databases are missing the original targets uniqueness constraint.
-- If the table has duplicate target rows, PostgreSQL aborts this transaction.
create unique index if not exists targets_distributor_id_period_key
  on public.targets (distributor_id, period);

-- Restore ID generation on snapshots that lost the original identity column.
-- ALTER TABLE above holds the lock while the sequence starts above existing IDs.
do $$
declare
  sequence_name regclass;
  next_id bigint;
begin
  if exists (
    select 1
    from pg_attribute
    where attrelid = 'public.targets'::regclass
      and attname = 'id' and not attisdropped
      and attidentity = '' and not atthasdef
  ) then
    alter table public.targets alter column id add generated always as identity;
    select greatest(coalesce(max(id), 0) + 1, 1) into next_id from public.targets;
    execute format('alter table public.targets alter column id restart with %s', next_id);
    sequence_name := pg_get_serial_sequence('public.targets', 'id')::regclass;
    execute format('grant usage on sequence %s to authenticated, service_role', sequence_name);
  end if;
end;
$$;

-- Restored snapshots can lack the original distributors primary key.
-- Duplicate IDs abort the transaction before any payments are imported.
create unique index if not exists distributors_id_historical_payments_key
  on public.distributors (id);

create table if not exists public.historical_monthly_payments (
  distributor_id bigint not null references public.distributors(id) on delete cascade,
  month_start date not null check (extract(day from month_start) = 1),
  amount numeric(14,2) not null,
  primary key (distributor_id, month_start)
);

alter table public.historical_monthly_payments enable row level security;
revoke all on public.historical_monthly_payments from public, anon, authenticated;
grant select on public.historical_monthly_payments to authenticated;
drop policy if exists historical_monthly_payments_select on public.historical_monthly_payments;
create policy historical_monthly_payments_select on public.historical_monthly_payments
  for select to authenticated using (private.can_access_distributor(distributor_id));

create temporary table paidaly_pilot_result (
  company text,
  city text,
  period text,
  target_amount numeric,
  historical_paid numeric,
  debt_before numeric,
  debt_after numeric
) on commit drop;

do $$
declare
  paidaly_id bigint;
  target_id bigint;
  target_amount numeric;
  historical_total constant numeric := 8000000 + 11336091 + 11151464;
  debt_before numeric;
  debt_after numeric;
begin
  select d.id into strict paidaly_id
  from public.distributors d
  where d.company = 'Paidaly' and d.city = 'Астана';

  select t.id, t.amount into strict target_id, target_amount
  from public.targets t
  where t.distributor_id = paidaly_id and t.period = '2026-H2';

  select s.debt into strict debt_before
  from public.distributor_stats s where s.distributor_id = paidaly_id;

  update public.targets t
  set historical_paid = historical_total
  where t.id = target_id and t.distributor_id = paidaly_id and t.period = '2026-H2';

  insert into public.historical_monthly_payments (distributor_id, month_start, amount)
  values
    (paidaly_id, date '2026-07-01', 8000000),
    (paidaly_id, date '2026-08-01', 11336091),
    (paidaly_id, date '2026-09-01', 11151464)
  on conflict (distributor_id, month_start) do update set amount = excluded.amount;

  select s.debt into strict debt_after
  from public.distributor_stats s where s.distributor_id = paidaly_id;

  if debt_before is null or debt_before is distinct from debt_after then
    raise exception 'Paidaly debt verification failed (before %, after %); pilot rolled back',
      debt_before, debt_after;
  end if;

  insert into pg_temp.paidaly_pilot_result
  values ('Paidaly', 'Астана', '2026-H2', target_amount, historical_total, debt_before, debt_after);
end;
$$;

select * from pg_temp.paidaly_pilot_result;
notify pgrst, 'reload schema';
commit;
