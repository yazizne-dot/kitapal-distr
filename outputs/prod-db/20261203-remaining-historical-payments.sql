-- Production project: tgiwtfavkuphllpgtuck.
-- Run after the Paidaly production pilot. This imports the remaining distributors.
begin isolation level repeatable read;

create temporary table historical_payment_import on commit drop as
with source (sheet_name, company, city, july, august, september) as (
  values
    ('Ақтау - ИП Ruhanyat', 'Руханият', 'Ақтау', 4372671, 3000171, 3000171),
    ('Қызылорда', 'Aidyn Kitap', 'Қызылорда', 2770632, 3136081, 3304169),
    ('Қалдеке', 'Рахманов', 'Барахолка', 7781208, 7996167, 8423860),
    ('Орал', 'Kitapal Oral', 'Орал', 3976072, 4367118, 5426000),
    ('Павлодар', 'Закария', 'Павлодар', -64295, 1348050, 1535665),
    ('Тараз ИП Байгелов А.Р.', 'Байгелов', 'Тараз', 2106041, 2199821, 2271915),
    ('Шымкент', 'Олжабаев', 'Шымкент', 12599938, 12778847, 13500000),
    ('Нұртас ағай', 'Нұртас', 'Алматы', 3673439, 3516668, 3353711),
    ('Ақтау Франшиза New', 'Ақтау франшиза', 'Ақтау', 3741159, 3622778, 3622778),
    ('Тараз (ИП Жаско)', 'ЖасКО', 'Тараз', 2913727, 2513234, 2044473)
)
select s.*, m.distributor_id, m.match_count, t.amount as target_amount,
       s.july + s.august + s.september as total_paid,
       stats.debt as debt_before
from source s
cross join lateral (
  select min(d.id) as distributor_id, count(*) as match_count
  from public.distributors d
  where d.company = s.company and d.city = s.city
) m
left join public.targets t
  on m.match_count = 1 and t.distributor_id = m.distributor_id and t.period = '2026-H2'
left join public.distributor_stats stats
  on m.match_count = 1 and stats.distributor_id = m.distributor_id;

update public.targets t
set historical_paid = i.total_paid
from pg_temp.historical_payment_import i
where i.match_count = 1
  and i.target_amount is not null and i.debt_before is not null
  and t.distributor_id = i.distributor_id and t.period = '2026-H2';

insert into public.historical_monthly_payments (distributor_id, month_start, amount)
select i.distributor_id, monthly.month_start, monthly.amount
from pg_temp.historical_payment_import i
cross join lateral (values
  (date '2026-07-01', i.july),
  (date '2026-08-01', i.august),
  (date '2026-09-01', i.september)
) monthly(month_start, amount)
where i.match_count = 1 and i.target_amount is not null and i.debt_before is not null
on conflict (distributor_id, month_start) do update set amount = excluded.amount;

do $$
begin
  if exists (
    select 1
    from pg_temp.historical_payment_import i
    left join public.distributor_stats s on s.distributor_id = i.distributor_id
    where i.match_count = 1 and i.target_amount is not null and i.debt_before is not null
      and i.debt_before is distinct from s.debt
  ) then
    raise exception 'Debt verification failed; the import was rolled back';
  end if;
end;
$$;

select i.company, i.city, i.target_amount, i.total_paid as historical_paid,
       i.debt_before, s.debt as debt_after,
       case
         when i.match_count = 0 then 'distributor_not_found'
         when i.match_count > 1 then 'ambiguous_distributor'
         when i.target_amount is null then 'target_not_found'
         when i.debt_before is null then 'debt_unavailable'
         else 'updated'
       end as result
from pg_temp.historical_payment_import i
left join public.distributor_stats s
  on i.match_count = 1 and s.distributor_id = i.distributor_id
order by i.company;

commit;
