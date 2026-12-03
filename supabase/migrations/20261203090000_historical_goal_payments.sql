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

-- Paidaly's July, August and September 2026 payments were already settled.
-- Credit them against the half-year target without inserting debt payments.
insert into public.targets (distributor_id, period, amount, historical_paid)
select id, '2026-H2', 42000000, 8000000 + 11336091 + 11151464
from public.distributors
where company = 'Paidaly' and city = 'Астана'
on conflict (distributor_id, period) do update
  set historical_paid = excluded.historical_paid;

notify pgrst, 'reload schema';
commit;

select d.company, d.city, t.period, t.amount as target_amount,
       t.historical_paid, s.debt as current_debt
from public.targets t
join public.distributors d on d.id = t.distributor_id
left join public.distributor_stats s on s.distributor_id = d.id
where d.company = 'Paidaly' and d.city = 'Астана' and t.period = '2026-H2';
