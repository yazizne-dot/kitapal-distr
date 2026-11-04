// Optional isolated PostgreSQL verification; pg_cron scheduling is stubbed.
const {PGlite}=await import(process.env.PGLITE_MODULE ?? '@electric-sql/pglite');
import {readFileSync} from 'node:fs';
const db=new PGlite();
const read=p=>readFileSync(p,'utf8');
const apply=async (label,sql)=>{try{await db.exec(sql);console.log('PASS '+label);}catch(e){console.error('FAIL '+label+': '+e.message);process.exit(1);}};
await apply('isolated Auth and roles',`create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create schema cron; create table cron.job(jobid bigint generated always as identity primary key,jobname text unique,schedule text,command text,active boolean default true);
create function cron.schedule(text,text,text) returns bigint language plpgsql as $$declare j bigint;begin insert into cron.job(jobname,schedule,command) values($1,$2,$3) returning jobid into j;return j;end$$;
create function cron.unschedule(text) returns boolean language plpgsql as $$begin delete from cron.job where jobname=$1;return found;end$$;`);
for(const file of ['20260620182537_core_tables.sql','20260620182551_transaction_tables.sql','20260620182605_functions.sql','20260620182618_views.sql','20260620182631_rls.sql','20260621100930_private_helpers.sql','20260703230100_manager_sees_unassigned_distributors.sql'])await apply(file,read('supabase/migrations/'+file));
const bundle=read('outputs/prod-db/20261020-production-update.sql').replace('create extension if not exists pg_cron;','-- Scheduler DDL is stubbed in this isolated engine.');
await apply('production SQL first execution',bundle);
await apply('production SQL idempotent rerun',bundle);
for(const file of ['pending_order_debt.sql','monthly_debt_rollover.sql','edit_month_opening_debt.sql'])await apply(file,read('supabase/tests/'+file));
await apply('missing-month backfill on production rerun',`begin;
insert into public.distributors(company,city,credit_limit,debt_adjustment) values('Gap regression','Test',1000,100);
insert into public.monthly_opening_debts(distributor_id,month_start,amount,credit_limit)
select id,(date_trunc('month',now() at time zone 'Asia/Almaty')-interval '3 months')::date,100,1000 from public.distributors where company='Gap regression';`+bundle.replace(/^begin;\s*$/gmi,'').replace(/^commit;\s*$/gmi,'')+`
do $$begin assert(select count(*)=4 from public.monthly_opening_debts m join public.distributors d on d.id=m.distributor_id where d.company='Gap regression'),'Missing intervening months';end$$;
rollback;`);
await apply('catalogue pack-size prerequisite',read('supabase/migrations/20260924130000_product_pack_size.sql'));
await apply('product archive and manager price',read('supabase/migrations/20261022090000_product_archive_and_manager_price.sql'));
await apply('product archive migration rerun',read('supabase/migrations/20261022090000_product_archive_and_manager_price.sql'));
await apply('product archive and price regression',read('supabase/tests/product_archive_and_price.sql'));
await apply('existing late-payment fixture before fix',`do $$
declare d bigint; m date:=date_trunc('month',now() at time zone 'Asia/Almaty')::date;
begin
insert into public.distributors(company,city,credit_limit,debt_adjustment)
  values('Existing late-payment regression','Test',2000,1000) returning id into d;
perform private.capture_monthly_opening_debts();
insert into public.monthly_opening_debts(distributor_id,month_start,amount,credit_limit,closed_paid)
  values(d,(m-interval '1 month')::date,1000,2000,0);
insert into public.payments(distributor_id,amount,paid_at) values(d,100,m-1);
end $$;`);
await apply('backdated payment migration',read('supabase/migrations/20261104090000_backdated_payment_rollover.sql'));
await apply('backdated payment migration rerun',read('supabase/migrations/20261104090000_backdated_payment_rollover.sql'));
await apply('already-entered payment repaired exactly once',`do $$begin
assert(select m.amount=900 from public.monthly_opening_debts m
  join public.distributors d on d.id=m.distributor_id
  where d.company='Existing late-payment regression'
    and m.month_start=date_trunc('month',now() at time zone 'Asia/Almaty')::date),
  'Existing late payment must repair the opening only once'; end $$;`);
for (const file of ['monthly_debt_rollover.sql','edit_month_opening_debt.sql','backdated_payment_rollover.sql'])
  await apply('after payment fix: '+file,read('supabase/tests/'+file));
// Reproduce a data-only import: computed views accidentally became static tables.
const notificationDefinition=(await db.query("select pg_get_viewdef('public.notifications'::regclass,true) as sql")).rows[0].sql;
await apply('static table import fixture',`do $$declare d bigint; begin
insert into public.distributors(company,city,credit_limit,debt_adjustment)
  values('Static stats regression','Test',3000000,3000000) returning id into d;
end $$;
create temporary table frozen_stats as select * from public.distributor_stats;
create temporary table frozen_orders as select * from public.order_totals;
drop view public.notifications;
drop view public.distributor_stats;
drop view public.order_totals;
create table public.order_totals as select * from frozen_orders;
create table public.distributor_stats as select * from frozen_stats;
create view public.notifications with(security_invoker=true) as ${notificationDefinition};
insert into public.payments(distributor_id,amount,paid_at)
  select id,1000000,current_date from public.distributors where company='Static stats regression';
do $$begin assert(select debt=3000000 from public.distributor_stats
  where company='Static stats regression'),'Fixture must reproduce the unchanged 3m debt';end $$;`);
await apply('restore tables to live views',read('outputs/prod-db/20261104-restore-live-debt-view.sql'));
await apply('restore live views rerun',read('outputs/prod-db/20261104-restore-live-debt-view.sql'));
await apply('live debt and private snapshot regression',`do $$declare d bigint; p bigint; o uuid; begin
select id into d from public.distributors where company='Static stats regression';
assert(select debt=2000000 from public.distributor_stats where distributor_id=d),'3m minus existing 1m payment must be 2m';
assert(select debt=3000000 from private.distributor_stats_snapshot_20261104 where distributor_id=d),'Original snapshot data must survive';
assert not has_table_privilege('authenticated','private.distributor_stats_snapshot_20261104','select'),'Snapshot must not be exposed';
assert position('snapshot_20261104' in pg_get_viewdef('public.notifications'::regclass,true))=0,'Dependent view must use live objects';
insert into public.payments(distributor_id,amount,paid_at) values(d,1000000,current_date);
assert(select debt=1000000 from public.distributor_stats where distributor_id=d),'New payments must update immediately';
insert into public.products(name,barcode,base_price) values('Live total','live-total-regression',100) returning id into p;
insert into public.orders(distributor_id,status) values(d,'pending') returning id into o;
insert into public.order_items(order_id,product_id,qty,unit_price) values(o,p,2,100);
assert(select total=200 from public.order_totals where order_id=o),'Order totals must include new lines immediately';
assert(select debt=1000200 from public.distributor_stats where distributor_id=d),'Pending orders must update credit debt';
end $$;`);
for (const file of ['pending_order_debt.sql','edit_month_opening_debt.sql','backdated_payment_rollover.sql'])
  await apply('restored live views: '+file,read('supabase/tests/'+file));
await db.close();
