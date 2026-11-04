-- Restore computed debt/order views; preserve original snapshot tables privately.
-- Run ALL of this file in the affected TEST Supabase SQL Editor as postgres.
-- One DO statement: no temporary tables or session state; all changes are atomic.
do $repair$
declare
  item text;
  target oid;
  kind "char";
  dependent record;
  dependent_views jsonb;
begin
  perform pg_advisory_xact_lock(9242026,1);
  select coalesce(jsonb_agg(to_jsonb(saved)), '[]'::jsonb) into dependent_views
  from (
select distinct n.nspname as schema_name,c.relname as view_name,pg_get_viewdef(c.oid,true) as definition
from pg_depend d
join pg_rewrite r on r.oid=d.objid and d.classid='pg_rewrite'::regclass
join pg_class c on c.oid=r.ev_class
join pg_namespace n on n.oid=c.relnamespace
join pg_class source on source.oid=d.refobjid
where d.refclassid='pg_class'::regclass
  and source.oid in ('public.order_totals'::regclass,'public.distributor_stats'::regclass)
  and source.relkind='r' and c.relkind='v'
  and c.oid not in ('public.order_totals'::regclass,'public.distributor_stats'::regclass)
  ) saved;

  foreach item in array array['distributor_stats','order_totals'] loop
    target:=to_regclass('public.'||item);
    select relkind into kind from pg_class where oid=target;
    if kind='r' then
      if exists(select 1 from pg_constraint where confrelid=target and contype='f') then
        raise exception 'Foreign keys reference %. No changes committed; inspect dependencies first.',item;
      end if;
      if exists(select 1 from pg_depend d join pg_rewrite r on r.oid=d.objid
        and d.classid='pg_rewrite'::regclass join pg_class c on c.oid=r.ev_class
        where d.refclassid='pg_class'::regclass and d.refobjid=target and c.relkind='m') then
        raise exception 'Materialized view depends on %. No changes committed.',item;
      end if;
      if exists(select 1 from pg_depend d where d.refclassid='pg_class'::regclass
        and d.refobjid=target and d.classid='pg_proc'::regclass)
        or exists(select 1 from pg_depend d join pg_class c on c.reltype=d.refobjid
          where c.oid=target and d.refclassid='pg_type'::regclass and d.classid='pg_proc'::regclass) then
        raise exception 'Stored function has a bound dependency on %. No changes committed.',item;
      end if;
      if to_regclass('private.'||item) is not null
        or to_regclass('private.'||item||'_snapshot_20261104') is not null then
        raise exception 'Backup name for % already exists; nothing is overwritten.',item;
      end if;
      execute format('alter table public.%I set schema private',item);
      execute format('alter table private.%I rename to %I',item,item||'_snapshot_20261104');
      execute format('revoke all on private.%I from public,anon,authenticated',item||'_snapshot_20261104');
      execute format('alter table private.%I enable row level security',item||'_snapshot_20261104');
    elsif kind is distinct from 'v' then
      raise exception 'Unsupported object type for %: %. No changes committed.',item,kind;
    end if;
  end loop;

  execute $orders$
create or replace view public.order_totals
  with (security_invoker = true) as
  select o.id as order_id, o.distributor_id, o.status, o.created_at,
         coalesce(sum(i.amount), 0) as total
  from public.orders o
  left join public.order_items i on i.order_id = o.id
  group by o.id, o.distributor_id, o.status, o.created_at;
  $orders$;

  execute $stats$
create or replace view public.distributor_stats
  with (security_invoker = true) as
  select d.id as distributor_id, d.company, d.city, d.credit_limit, d.discount,
         coalesce(ach.achieved, 0) as achieved,
         coalesce(t.amount, 0)     as target,
         coalesce(dbt.debt, 0) + d.debt_adjustment as debt,
         greatest(0, d.credit_limit - (coalesce(dbt.debt, 0) + d.debt_adjustment)) as remaining_limit
  from public.distributors d
  left join public.targets t
    on t.distributor_id = d.id and t.period = public.current_half_year()
  left join lateral (
    select coalesce(sum(ot.total), 0) as achieved
    from public.order_totals ot
    where ot.distributor_id = d.id
      and ot.status = 'delivered'
      and public.half_year_of(ot.created_at::date) = public.current_half_year()
  ) ach on true
  left join lateral (
    select coalesce(sum(ot.total), 0)
           - coalesce((select sum(p.amount) from public.payments p where p.distributor_id = d.id), 0)
           as debt
    from public.order_totals ot
    where ot.distributor_id = d.id
      and ot.status in ('pending', 'confirmed', 'shipped', 'delivered')
  ) dbt on true;
  $stats$;

  for dependent in select * from jsonb_to_recordset(dependent_views)
    as definitions(schema_name text,view_name text,definition text) loop
    execute format('create or replace view %I.%I as %s',
      dependent.schema_name,dependent.view_name,dependent.definition);
  end loop;
  execute 'revoke all on public.order_totals,public.distributor_stats from anon';
  execute 'grant select on public.order_totals,public.distributor_stats to authenticated,service_role';
  perform pg_notify('pgrst','reload schema');
end $repair$;
