-- Maximum Stock Capacity → Minimum Stock (alert level).
-- stock_pct = available ÷ minimum × 100
--   below 100%  = RED (below minimum → alert)
--   100–150%    = ORANGE
--   150–200%    = YELLOW
--   above 200%  = GREEN
alter table public.materials rename column max_capacity to min_stock;
update public.materials set min_stock = 0;   -- owner enters his own minimum levels

drop view if exists public.v_consumptions;
drop view if exists public.v_material_stock;

create view public.v_material_stock with (security_invoker = on) as
with p as (select material_id, sum(qty) q, sum(qty*rate) amt from purchases group by 1),
     i as (select material_id, sum(qty) q from issue_items group by 1),
     r as (select material_id, sum(qty) q from returns group by 1),
     c as (select material_id, sum(qty) q from consumptions group by 1),
     o as (select material_id, sum(qty) q from stock_outs group by 1),
     b as (
       select m.*, coalesce(p.q,0)::int as purchased, coalesce(i.q,0)::int as issued, coalesce(r.q,0)::int as returned,
              coalesce(c.q,0)::int as consumed, coalesce(o.q,0)::int as other_out,
              (m.opening_stock + coalesce(p.q,0) - coalesce(i.q,0) + coalesce(r.q,0) - coalesce(o.q,0))::int as available,
              (coalesce(i.q,0) - coalesce(c.q,0) - coalesce(r.q,0))::int as with_team,
              case when coalesce(p.q,0) > 0 and coalesce(p.amt,0) > 0 then round(p.amt / p.q, 4) else m.rate_per_piece end as avg_rate
       from materials m
       left join p on p.material_id = m.id left join i on i.material_id = m.id
       left join r on r.material_id = m.id left join c on c.material_id = m.id
       left join o on o.material_id = m.id)
select id, name, size_mm, category, active, rate_per_piece, opening_stock, min_stock,
       purchased, issued, returned, consumed, other_out, available, with_team, avg_rate,
       case when min_stock > 0 then round(100.0 * available / min_stock, 1) end as stock_pct,
       (min_stock > 0 and available < min_stock) as below_min,
       greatest(min_stock - available, 0)::int as shortage
from b;

create view public.v_consumptions with (security_invoker = on) as
select c.id, c.txn_no, c.cons_date, c.qty, c.design_no, coalesce(c.design_name, d.design_name) as design_name,
       c.branch, c.remarks, c.created_by, c.created_at, c.issue_item_id,
       i.issue_no, ii.qty as line_issued, t.id as member_id, t.emp_code, t.name as member_name,
       m.id as material_id, m.name as material_name, m.size_mm, s.avg_rate,
       round(c.qty * s.avg_rate, 2) as cost
from consumptions c
join issue_items ii on ii.id = c.issue_item_id
join issues i on i.id = ii.issue_id
join team_members t on t.id = c.member_id
join materials m on m.id = c.material_id
join v_material_stock s on s.id = c.material_id
left join designs d on d.design_no = c.design_no;

revoke all on public.v_material_stock, public.v_consumptions from anon;
grant select on public.v_material_stock, public.v_consumptions to authenticated;
