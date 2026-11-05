-- READ ONLY. Run separately in the main and test project and compare results.
-- This file does not run capture/report functions or modify balances.
begin transaction read only;

select '01 order_totals is live view' as check_name,
  case when (select relkind='v' from pg_class where oid=to_regclass('public.order_totals'))
    then 'OK' else 'MISSING: restore-live-debt-view.sql' end as status
union all
select '02 distributor_stats is live view',
  case when (select relkind='v' from pg_class where oid=to_regclass('public.distributor_stats'))
    then 'OK' else 'MISSING: restore-live-debt-view.sql' end
union all
select '03 backdated reconciliation function',
  case when exists(select 1 from pg_proc where oid=to_regprocedure('private.capture_monthly_opening_debts()')
    and position('payment_deltas' in prosrc)>0)
    then 'OK' else 'MISSING: backdated-payment-rollover.sql' end
union all
select '04 AFTER payment reconciliation trigger',
  case when exists(select 1 from pg_trigger t where t.tgrelid=to_regclass('public.payments')
    and t.tgname='reconcile_monthly_payment_debts' and t.tgenabled in ('O','A')
    and t.tgfoid=to_regprocedure('private.reconcile_monthly_payment_debts()')
    and (t.tgtype::int & 1)=0 and (t.tgtype::int & 2)=0
    and (t.tgtype::int & 4)=4 and (t.tgtype::int & 8)=8 and (t.tgtype::int & 16)=16)
    then 'OK' else 'MISSING: AFTER payment trigger' end
union all
select '05 BEFORE payment capture trigger',
  case when exists(select 1 from pg_trigger t where t.tgrelid=to_regclass('public.payments')
    and not t.tgisinternal and t.tgenabled in ('O','A')
    and t.tgfoid=to_regprocedure('private.capture_opening_before_change()')
    and (t.tgtype::int & 2)=2 and (t.tgtype::int & 1)=0
    and (t.tgtype::int & 4)=4 and (t.tgtype::int & 8)=8 and (t.tgtype::int & 16)=16)
    then 'OK' else 'MISSING: BEFORE payment capture trigger' end
union all
select '06 captured_at automatic timestamp',
  case when exists(select 1 from pg_attrdef d join pg_attribute a
    on a.attrelid=d.adrelid and a.attnum=d.adnum
    where d.adrelid=to_regclass('public.monthly_opening_debts') and a.attname='captured_at'
      and pg_get_expr(d.adbin,d.adrelid) in ('now()','CURRENT_TIMESTAMP'))
    then 'OK' else 'MISSING: captured_at default' end
union all
select '07 monthly report function',
  case when exists(select 1 from pg_proc where oid=to_regprocedure('public.monthly_debt_report(date)')
    and position('opening_correction' in prosrc)>0 and position('following.amount' in prosrc)>0)
    then 'OK' else 'CHECK: monthly report definition' end
order by check_name;

-- Compare saved closed payment totals against the actual payment dates.
-- A nonzero difference means reconciliation has not yet been applied there.
select d.company,m.month_start,m.amount as saved_opening,
  m.opening_correction,m.closed_paid as saved_paid,
  coalesce(p.paid,0) as actual_paid,
  case when m.closed_paid is null then 'NO CLOSED BASELINE'
    when m.closed_paid=coalesce(p.paid,0) then 'OK'
    else 'PAYMENT TOTAL MISMATCH' end as status
from public.monthly_opening_debts m
join public.distributors d on d.id=m.distributor_id
left join lateral(select sum(amount) as paid from public.payments p
  where p.distributor_id=m.distributor_id and p.paid_at>=m.month_start
    and p.paid_at<(m.month_start+interval '1 month')::date) p on true
where m.month_start<date_trunc('month',now() at time zone 'Asia/Almaty')::date
order by m.month_start desc,d.id;

-- Current monthly records should exist for every distributor.
select d.id,d.company,
  case when m.distributor_id is null then 'MISSING CURRENT MONTH' else 'OK' end as status,
  m.amount as current_opening,m.opening_correction,s.debt as live_debt
from public.distributors d
left join public.monthly_opening_debts m on m.distributor_id=d.id
  and m.month_start=date_trunc('month',now() at time zone 'Asia/Almaty')::date
left join public.distributor_stats s on s.distributor_id=d.id
order by d.id;

commit;
