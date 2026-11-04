-- Apply after 20261020110000_edit_month_opening_debt.sql.
-- Keep payment accounting in paid_at's month, including late entries and edits.
-- Existing payments are reconciled once; never reapply the old October bundle afterwards.
begin;

-- Also restore the default missing in some restored databases.
alter table public.monthly_opening_debts alter column captured_at set default now();

create or replace function private.capture_monthly_opening_debts() returns void
language plpgsql security definer set search_path='' as $$
declare
  current_month date := date_trunc('month', now() at time zone 'Asia/Almaty')::date;
begin
  perform pg_advisory_xact_lock(9242026,1);
  -- Reconcile payments in closed months before adding any missing boundaries.
  -- Only the difference from the last recorded payment total moves forward.
  -- Do not rebuild amounts from orders: preserve manual corrections and history.
  with payment_deltas as materialized (
    select m.distributor_id,m.month_start,
      coalesce((select sum(p.amount) from public.payments p
        where p.distributor_id=m.distributor_id and p.paid_at >= m.month_start
          and p.paid_at < (m.month_start + interval '1 month')::date),0)-m.closed_paid as delta
    from public.monthly_opening_debts m
    where m.month_start < current_month and m.closed_paid is not null
  ), opening_deltas as (
    select target.distributor_id,target.month_start,sum(source.delta) as delta
    from public.monthly_opening_debts target
    join payment_deltas source on source.distributor_id=target.distributor_id
      and source.month_start < target.month_start
    group by target.distributor_id,target.month_start
    having sum(source.delta) <> 0
  )
  update public.monthly_opening_debts target set amount=target.amount-change.delta
    from opening_deltas change
    where target.distributor_id=change.distributor_id and target.month_start=change.month_start;

  -- Fill missed months after the last stored opening. Never invent earlier history.
  insert into public.monthly_opening_debts(distributor_id,month_start,amount,credit_limit)
  select d.id, boundary.month_start::date,
    d.debt_adjustment
      + coalesce((select sum(o.total) from public.order_totals o
          where o.distributor_id=d.id and o.status in ('pending','confirmed','shipped','delivered')
            and o.created_at < (boundary.month_start::timestamp at time zone 'Asia/Almaty')),0)
      - coalesce((select sum(p.amount) from public.payments p
          where p.distributor_id=d.id and p.paid_at < boundary.month_start::date),0),
    d.credit_limit
  from public.distributors d
  cross join lateral generate_series(
    coalesce((select max(m.month_start) + interval '1 month'
              from public.monthly_opening_debts m where m.distributor_id=d.id), current_month::timestamp),
    current_month::timestamp, interval '1 month'
  ) as boundary(month_start)
  on conflict do nothing;

  -- Refresh the baseline so retries and later corrections apply each difference once.
  update public.monthly_opening_debts m set closed_paid=coalesce((
    select sum(p.amount) from public.payments p where p.distributor_id=m.distributor_id
      and p.paid_at >= m.month_start and p.paid_at < (m.month_start + interval '1 month')::date
  ),0)
  where m.month_start < current_month;
end $$;


-- Existing BEFORE payment trigger takes the same transaction advisory lock and
-- captures the old totals. AFTER statement sees the new totals atomically.
create or replace function private.reconcile_monthly_payment_debts()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform private.capture_monthly_opening_debts();
  return null;
end $$;
revoke all on function private.reconcile_monthly_payment_debts() from public,anon,authenticated;
drop trigger if exists reconcile_monthly_payment_debts on public.payments;
create trigger reconcile_monthly_payment_debts after insert or update or delete on public.payments
for each statement execute function private.reconcile_monthly_payment_debts();

-- Repair already-entered backdated payments as well as future changes.
select private.capture_monthly_opening_debts();
notify pgrst, 'reload schema';
commit;
