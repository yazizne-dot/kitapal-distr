-- Run in TEST after 20261203090000_historical_goal_payments.sql.
-- Replace the period's imported total with the sum of the three monthly amounts.
begin;

-- Restored test snapshots can lack the original distributors primary key.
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

with source (sheet_name, company, city, july, august, september) as (
  values
    ('Ақтау - ИП Ruhanyat', 'Руханият', 'Ақтау', 4372671, 3000171, 3000171),
    ('Астана', 'Paidaly', 'Астана', 8000000, 11336091, 11151464),
    ('Қызылорда', 'Aidyn Kitap', 'Қызылорда', 2770632, 3136081, 3304169),
    ('Қалдеке', 'Рахманов', 'Барахолка', 7781208, 7996167, 8423860),
    ('Орал', 'Kitapal Oral', 'Орал', 3976072, 4367118, 5426000),
    ('Павлодар', 'Закария', 'Павлодар', -64295, 1348050, 1535665),
    ('Тараз ИП Байгелов А.Р.', 'Байгелов', 'Тараз', 2106041, 2199821, 2271915),
    ('Шымкент', 'Олжабаев', 'Шымкент', 12599938, 12778847, 13500000),
    ('Нұртас ағай', 'Нұртас', 'Алматы', 3673439, 3516668, 3353711),
    ('Ақтау Франшиза New', 'Ақтау франшиза', 'Ақтау', 3741159, 3622778, 3622778),
    ('Тараз (ИП Жаско)', 'ЖасКО', 'Тараз', 2913727, 2513234, 2044473)
),
resolved as (
  select s.*, m.distributor_id, m.match_count,
         s.july + s.august + s.september as total_paid
  from source s
  cross join lateral (
    select min(d.id) as distributor_id, count(*) as match_count
    from public.distributors d
    where d.company = s.company and d.city = s.city
  ) m
),
archived as (
  insert into public.historical_monthly_payments (distributor_id, month_start, amount)
  select r.distributor_id, monthly.month_start, monthly.amount
  from resolved r
  cross join lateral (values
    (date '2026-07-01', r.july),
    (date '2026-08-01', r.august),
    (date '2026-09-01', r.september)
  ) monthly(month_start, amount)
  where r.match_count = 1
  on conflict (distributor_id, month_start) do update set amount = excluded.amount
  returning distributor_id
),
updated as (
  update public.targets t
  set historical_paid = r.total_paid
  from resolved r
  where r.match_count = 1
    and t.distributor_id = r.distributor_id
    and t.period = '2026-H2'
  returning t.distributor_id, t.amount, t.historical_paid
)
select r.sheet_name, r.company, r.july, r.august, r.september,
       r.total_paid, u.amount as target_amount, u.historical_paid,
       (select count(*) from archived a where a.distributor_id = r.distributor_id) as months_saved,
       case
         when r.match_count = 0 then 'distributor_not_found'
         when r.match_count > 1 then 'ambiguous_distributor'
         when u.distributor_id is null then 'target_not_found'
         else 'updated'
       end as result
from resolved r
left join updated u on u.distributor_id = r.distributor_id
order by r.sheet_name;

notify pgrst, 'reload schema';
commit;
