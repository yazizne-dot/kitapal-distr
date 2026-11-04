-- Isolated/migrated test database only; all fixtures are rolled back.
begin;
do $$
declare
  dist bigint;
  other_dist bigint;
  payment bigint;
  current_month date := date_trunc('month',now() at time zone 'Asia/Almaty')::date;
  previous_month date := (current_month-interval '1 month')::date;
  older_month date := (current_month-interval '2 months')::date;
begin
  insert into public.distributors(company,city,credit_limit,debt_adjustment)
    values('Backdated regression','Test',2000,1000) returning id into dist;
  insert into public.distributors(company,city,credit_limit,debt_adjustment)
    values('Unaffected regression','Test',2000,2000) returning id into other_dist;
  perform private.capture_monthly_opening_debts();
  insert into public.monthly_opening_debts(distributor_id,month_start,amount,credit_limit,closed_paid)
    values(dist,older_month,1000,2000,0),(dist,previous_month,1000,2000,0),
      (other_dist,older_month,2000,2000,0);
  -- A manual opening correction must survive retrospective payment changes.
  update public.monthly_opening_debts set opening_correction=80
    where distributor_id=dist and month_start=current_month;
  update public.distributors set debt_adjustment=1080 where id=dist;

  insert into public.payments(distributor_id,amount,paid_at)
    values(dist,100,current_month-1) returning id into payment;
  assert (select closed_paid=100 from public.monthly_opening_debts
    where distributor_id=dist and month_start=previous_month), 'Late payment belongs to its paid month';
  assert (select amount=900 and opening_correction=80 from public.monthly_opening_debts
    where distributor_id=dist and month_start=current_month), 'Next opening decreases; manual correction remains';
  assert (select debt=980 from public.distributor_stats where distributor_id=dist), 'Live debt decreases only once';
  perform private.capture_monthly_opening_debts();
  perform private.capture_monthly_opening_debts();
  assert (select amount=900 from public.monthly_opening_debts
    where distributor_id=dist and month_start=current_month), 'Repeated reads do not apply the payment twice';

  update public.payments set amount=150 where id=payment;
  assert (select amount=850 from public.monthly_opening_debts
    where distributor_id=dist and month_start=current_month), 'Amount edit applies only its difference';
  update public.payments set paid_at=current_month where id=payment;
  assert (select amount=1000 from public.monthly_opening_debts
    where distributor_id=dist and month_start=current_month), 'Moving payment to current month restores opening';
  assert (select closed_paid=0 from public.monthly_opening_debts
    where distributor_id=dist and month_start=previous_month), 'Old month payment total is restored';

  update public.payments set paid_at=older_month where id=payment;
  assert (select count(*)=2 from public.monthly_opening_debts
    where distributor_id=dist and month_start>older_month and amount=850), 'All subsequent saved openings are adjusted';
  assert (select amount=1000 from public.monthly_opening_debts
    where distributor_id=dist and month_start=older_month), 'Payment does not change its own month opening';
  update public.payments set distributor_id=other_dist where id=payment;
  assert (select amount=1000 from public.monthly_opening_debts
    where distributor_id=dist and month_start=current_month), 'Moving distributor restores original openings';
  assert (select amount=1850 from public.monthly_opening_debts
    where distributor_id=other_dist and month_start=current_month), 'Moving distributor updates destination openings';
  update public.payments set distributor_id=dist where id=payment;
  assert (select amount=850 from public.monthly_opening_debts
    where distributor_id=dist and month_start=current_month), 'Moving back reapplies historical payment';
  delete from public.payments where id=payment;
  assert (select count(*)=3 from public.monthly_opening_debts
    where distributor_id=dist and amount=1000), 'Deleting late payment restores subsequent openings';
  assert (select amount=2000 from public.monthly_opening_debts
    where distributor_id=other_dist and month_start=current_month), 'Other distributors stay unchanged';
end $$;
rollback;
