-- =====================================================================
-- CHAIN MASTER (separate from Material Master) linked to Chain Cutting and Chain Pieces Stock
--   Chain stock (meters) = opening + chain purchases − meters sent for cutting
--   Cut pieces stock     = opening + pieces returned from cutting − pieces out
--   Piece cost           = size (inch) × 0.0254 m × (average chain rate per meter + labour per meter)
-- Replaces the first chain version (011), which had no data yet.
-- =====================================================================

-- ---------- remove the first version ----------
drop view if exists public.v_chain_piece_outs;
drop view if exists public.v_cutting_returns;
drop view if exists public.v_cutting_jobs;
drop view if exists public.v_chain_piece_stock;
drop function if exists public.send_to_cutting(date,bigint,integer,text,numeric,text);
drop function if exists public.add_cutting_return(date,bigint,jsonb,text);
drop function if exists public.add_piece_out(date,bigint,integer,bigint,text,text,text);
drop function if exists public.piece_available(bigint) cascade;
drop table if exists public.chain_piece_outs, public.cutting_returns, public.chain_piece_sizes, public.cutting_jobs cascade;

-- Material Master back to pieces only
create or replace function public.material_available(p_id bigint) returns integer
language sql stable security definer set search_path = public as $$
  select m.opening_stock
       + coalesce((select sum(qty) from purchases   where material_id = p_id), 0)
       - coalesce((select sum(qty) from issue_items where material_id = p_id), 0)
       + coalesce((select sum(qty) from returns     where material_id = p_id), 0)
       - coalesce((select sum(qty) from stock_outs  where material_id = p_id), 0)
  from materials m where m.id = p_id;
$$;

drop view if exists public.v_consumptions;
drop view if exists public.v_material_stock;
alter table public.materials drop column if exists unit;

create view public.v_material_stock with (security_invoker = on) as
with p as (select material_id, sum(qty) q, sum(qty*rate) amt from purchases group by 1),
     i as (select material_id, sum(qty) q from issue_items group by 1),
     r as (select material_id, sum(qty) q from returns group by 1),
     c as (select material_id, sum(qty) q from consumptions group by 1),
     o as (select material_id, sum(qty) q from stock_outs group by 1)
select m.id, m.name, m.size_mm, m.category, m.active, m.rate_per_piece, m.opening_stock, m.max_capacity,
       coalesce(p.q,0)::int as purchased, coalesce(i.q,0)::int as issued, coalesce(r.q,0)::int as returned,
       coalesce(c.q,0)::int as consumed, coalesce(o.q,0)::int as other_out,
       (m.opening_stock + coalesce(p.q,0) - coalesce(i.q,0) + coalesce(r.q,0) - coalesce(o.q,0))::int as available,
       (coalesce(i.q,0) - coalesce(c.q,0) - coalesce(r.q,0))::int as with_team,
       case when coalesce(p.q,0) > 0 and coalesce(p.amt,0) > 0 then round(p.amt / p.q, 4) else m.rate_per_piece end as avg_rate,
       case when m.max_capacity > 0 then
         round(100.0 * (m.opening_stock + coalesce(p.q,0) - coalesce(i.q,0) + coalesce(r.q,0) - coalesce(o.q,0)) / m.max_capacity, 1)
       end as stock_pct
from materials m
left join p on p.material_id = m.id left join i on i.material_id = m.id
left join r on r.material_id = m.id left join c on c.material_id = m.id
left join o on o.material_id = m.id;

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

create or replace view public.v_stock_ledger with (security_invoker = on) as
with t as (
  select material_id, purchase_date as txn_date, created_at, txn_no, 'PURCHASE' as txn_type,
         qty as qty_in, 0 as qty_out, 0 as qty_used, party_name as party, null::text as member, null::text as design_no,
         bill_no as ref, created_by
  from purchases
  union all
  select ii.material_id, i.issue_date, i.created_at, i.issue_no, 'ISSUE', 0, ii.qty, 0, null, tm.name || ' (' || tm.emp_code || ')',
         i.design_no, null, i.created_by
  from issue_items ii join issues i on i.id = ii.issue_id join team_members tm on tm.id = i.member_id
  union all
  select r.material_id, r.return_date, r.created_at, r.txn_no, 'RETURN', r.qty, 0, 0, null, tm.name || ' (' || tm.emp_code || ')',
         null, i.issue_no, r.created_by
  from returns r join issue_items ii on ii.id = r.issue_item_id join issues i on i.id = ii.issue_id
  join team_members tm on tm.id = r.member_id
  union all
  select c.material_id, c.cons_date, c.created_at, c.txn_no, 'CONSUMED', 0, 0, c.qty, null, tm.name || ' (' || tm.emp_code || ')',
         c.design_no, i.issue_no, c.created_by
  from consumptions c join issue_items ii on ii.id = c.issue_item_id join issues i on i.id = ii.issue_id
  join team_members tm on tm.id = c.member_id
  union all
  select material_id, out_date, created_at, txn_no, 'STOCK OUT', 0, qty, 0, purpose, null, null, null, created_by
  from stock_outs
)
select t.*, m.name as material_name, m.size_mm, m.opening_stock,
       (m.opening_stock + sum(t.qty_in - t.qty_out) over (
          partition by t.material_id order by t.txn_date, t.created_at, t.txn_no
          rows between unbounded preceding and current row))::int as balance
from t join materials m on m.id = t.material_id;

-- ---------- 1. CHAIN MASTER ----------
create table public.chains (
  id              bigint generated always as identity primary key,
  name            text not null,
  size_mm         numeric(8,2) not null default 0 check (size_mm >= 0),
  rate_per_meter  numeric(12,4) not null default 0 check (rate_per_meter >= 0),
  opening_meters  numeric(12,2) not null default 0 check (opening_meters >= 0),
  max_meters      numeric(12,2) not null default 0 check (max_meters >= 0),
  supplier_id     bigint references public.suppliers(id) on delete set null,
  active          boolean not null default true,
  created_at      timestamptz not null default now()
);
create unique index chains_name_size_uq on public.chains (lower(name), size_mm);

create sequence if not exists public.seq_chain_pur;
create table public.chain_purchases (
  id             bigint generated always as identity primary key,
  txn_no         text not null unique,
  purchase_date  date not null,
  chain_id       bigint not null references public.chains(id) on delete restrict,
  party_name     text,
  bill_no        text,
  meters         numeric(12,2) not null check (meters > 0),
  rate           numeric(12,4) not null default 0 check (rate >= 0),
  remarks        text,
  created_by     text not null,
  created_at     timestamptz not null default clock_timestamp()
);

-- ---------- 2. CHAIN CUTTING ----------
create table public.cutting_jobs (
  id            bigint generated always as identity primary key,
  job_no        text not null unique,
  send_date     date not null,
  chain_id      bigint not null references public.chains(id) on delete restrict,
  meters        numeric(12,2) not null check (meters > 0),
  worker_name   text not null,
  labour_amount numeric(12,2) not null default 0 check (labour_amount >= 0),
  remarks       text,
  created_by    text not null,
  created_at    timestamptz not null default clock_timestamp()
);

-- ---------- 3. CHAIN PIECES STOCK ----------
create table public.chain_piece_sizes (
  id            bigint generated always as identity primary key,
  chain_id      bigint not null references public.chains(id) on delete restrict,
  size_inch     numeric(6,2) not null check (size_inch > 0),
  opening_stock integer not null default 0 check (opening_stock >= 0),
  max_capacity  integer not null default 0 check (max_capacity >= 0),
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (chain_id, size_inch)
);

create table public.cutting_returns (
  id          bigint generated always as identity primary key,
  return_no   text not null,
  return_date date not null,
  job_id      bigint not null references public.cutting_jobs(id) on delete restrict,
  size_id     bigint not null references public.chain_piece_sizes(id) on delete restrict,
  pieces      integer not null check (pieces > 0),
  remarks     text,
  created_by  text not null,
  created_at  timestamptz not null default clock_timestamp()
);
create index cutting_returns_job_idx on public.cutting_returns(job_id);

create table public.chain_piece_outs (
  id          bigint generated always as identity primary key,
  txn_no      text not null unique,
  out_date    date not null,
  size_id     bigint not null references public.chain_piece_sizes(id) on delete restrict,
  pieces      integer not null check (pieces > 0),
  member_id   bigint references public.team_members(id) on delete set null,
  design_no   text,
  purpose     text,
  remarks     text,
  created_by  text not null,
  created_at  timestamptz not null default clock_timestamp()
);

-- ---------- stock functions ----------
create or replace function public.chain_available(p_chain bigint) returns numeric
language sql stable security definer set search_path = public as $$
  select c.opening_meters
       + coalesce((select sum(meters) from chain_purchases where chain_id = p_chain), 0)
       - coalesce((select sum(meters) from cutting_jobs    where chain_id = p_chain), 0)
  from chains c where c.id = p_chain;
$$;

create or replace function public.piece_available(p_size bigint) returns integer
language sql stable security definer set search_path = public as $$
  select s.opening_stock
       + coalesce((select sum(pieces) from cutting_returns  where size_id = p_size), 0)
       - coalesce((select sum(pieces) from chain_piece_outs where size_id = p_size), 0)
  from chain_piece_sizes s where s.id = p_size;
$$;

create or replace function public._chain_label(p_chain bigint) returns text
language sql stable as $$ select name || case when size_mm > 0 then ' ' || size_mm::text || ' MM' else '' end from public.chains where id = p_chain $$;

-- ---------- linked views ----------
-- per chain: meters, money, cutting, pieces — everything together
create view public.v_chain_stock with (security_invoker = on) as
with p as (select chain_id, sum(meters) m, sum(meters*rate) amt from chain_purchases group by 1),
     k as (select chain_id, sum(meters) m, sum(labour_amount) lab, count(*) jobs from cutting_jobs group by 1),
     b as (
       select c.*, coalesce(p.m,0) as purchased_meters, coalesce(p.amt,0) as purchase_amount,
              coalesce(k.m,0) as sent_cutting, coalesce(k.lab,0) as labour_total, coalesce(k.jobs,0)::int as cutting_jobs,
              c.opening_meters + coalesce(p.m,0) - coalesce(k.m,0) as available_meters,
              case when coalesce(p.m,0) > 0 and coalesce(p.amt,0) > 0 then round(p.amt / p.m, 4) else c.rate_per_meter end as avg_rate,
              case when coalesce(k.m,0) > 0 then round(coalesce(k.lab,0) / k.m, 4) else 0 end as labour_per_meter
       from chains c left join p on p.chain_id = c.id left join k on k.chain_id = c.id),
     pcs as (
       select s.chain_id,
              sum(s.opening_stock + coalesce((select sum(pieces) from cutting_returns r where r.size_id = s.id),0)
                                  - coalesce((select sum(pieces) from chain_piece_outs o where o.size_id = s.id),0)) as pieces_available,
              sum((s.opening_stock + coalesce((select sum(pieces) from cutting_returns r where r.size_id = s.id),0)
                                   - coalesce((select sum(pieces) from chain_piece_outs o where o.size_id = s.id),0)) * s.size_inch) as inches_available,
              count(*) as sizes
       from chain_piece_sizes s group by s.chain_id),
     rr as (select j.chain_id, sum(r.pieces * s.size_inch) inches_back from cutting_returns r
            join cutting_jobs j on j.id = r.job_id join chain_piece_sizes s on s.id = r.size_id group by 1)
select b.id, b.name, b.size_mm, b.rate_per_meter, b.opening_meters, b.max_meters, b.supplier_id, b.active,
       b.purchased_meters, round(b.purchase_amount, 2) as purchase_amount, b.avg_rate,
       b.sent_cutting, b.cutting_jobs, round(b.labour_total, 2) as labour_total, b.labour_per_meter,
       b.available_meters,
       case when b.max_meters > 0 then round(100.0 * b.available_meters / b.max_meters, 1) end as stock_pct,
       round(b.available_meters * b.avg_rate, 2) as roll_value,
       round(b.sent_cutting - coalesce(rr.inches_back,0) * 0.0254, 2) as meters_in_cutting,
       coalesce(pcs.pieces_available,0)::int as pieces_available, coalesce(pcs.sizes,0)::int as piece_sizes,
       round(coalesce(pcs.inches_available,0) * 0.0254 * (b.avg_rate + b.labour_per_meter), 2) as pieces_value,
       round(b.available_meters * b.avg_rate + coalesce(pcs.inches_available,0) * 0.0254 * (b.avg_rate + b.labour_per_meter), 2) as total_value
from b left join pcs on pcs.chain_id = b.id left join rr on rr.chain_id = b.id;

create view public.v_chain_piece_stock with (security_invoker = on) as
with rc as (select size_id, sum(pieces) q from cutting_returns group by 1),
     ou as (select size_id, sum(pieces) q from chain_piece_outs group by 1)
select s.id, s.chain_id, c.name as chain_name, c.size_mm as chain_mm, s.size_inch, s.opening_stock, s.max_capacity, s.active,
       coalesce(rc.q,0)::int as received, coalesce(ou.q,0)::int as used,
       (s.opening_stock + coalesce(rc.q,0) - coalesce(ou.q,0))::int as available,
       case when s.max_capacity > 0 then round(100.0 * (s.opening_stock + coalesce(rc.q,0) - coalesce(ou.q,0)) / s.max_capacity, 1) end as stock_pct,
       round(s.size_inch * 0.0254 * (cs.avg_rate + cs.labour_per_meter), 4) as piece_cost,
       round((s.opening_stock + coalesce(rc.q,0) - coalesce(ou.q,0)) * s.size_inch * 0.0254 * (cs.avg_rate + cs.labour_per_meter), 2) as stock_value
from chain_piece_sizes s
join chains c on c.id = s.chain_id
join v_chain_stock cs on cs.id = s.chain_id
left join rc on rc.size_id = s.id left join ou on ou.size_id = s.id;

create view public.v_cutting_jobs with (security_invoker = on) as
with rr as (select r.job_id, sum(r.pieces) pieces, sum(r.pieces * s.size_inch) inches, max(r.return_date) last_return
            from cutting_returns r join chain_piece_sizes s on s.id = r.size_id group by 1)
select j.id, j.job_no, j.send_date, j.chain_id, c.name as chain_name, c.size_mm as chain_mm, j.meters, j.worker_name,
       j.labour_amount, j.remarks, j.created_by, j.created_at,
       coalesce(rr.pieces,0)::int as pieces_received,
       round(coalesce(rr.inches,0) * 0.0254, 2) as meters_received,
       round(j.meters - coalesce(rr.inches,0) * 0.0254, 2) as meters_pending,
       rr.last_return
from cutting_jobs j join chains c on c.id = j.chain_id
left join rr on rr.job_id = j.id;

create view public.v_cutting_returns with (security_invoker = on) as
select r.id, r.return_no, r.return_date, r.pieces, r.remarks, r.created_by, r.created_at,
       j.job_no, j.worker_name, c.name as chain_name, c.size_mm as chain_mm, s.size_inch, s.id as size_id
from cutting_returns r
join cutting_jobs j on j.id = r.job_id
join chain_piece_sizes s on s.id = r.size_id
join chains c on c.id = s.chain_id;

create view public.v_chain_piece_outs with (security_invoker = on) as
select o.id, o.txn_no, o.out_date, o.pieces, o.design_no, o.purpose, o.remarks, o.created_by, o.created_at,
       c.name as chain_name, c.size_mm as chain_mm, s.size_inch, t.name as member_name
from chain_piece_outs o
join chain_piece_sizes s on s.id = o.size_id
join chains c on c.id = s.chain_id
left join team_members t on t.id = o.member_id;

create view public.v_chain_purchases with (security_invoker = on) as
select p.id, p.txn_no, p.purchase_date, p.chain_id, c.name as chain_name, c.size_mm as chain_mm, p.party_name, p.bill_no,
       p.meters, p.rate, round(p.meters * p.rate, 2) as amount, p.remarks, p.created_by, p.created_at
from chain_purchases p join chains c on c.id = p.chain_id;

-- ---------- entry functions (nothing goes negative) ----------
create or replace function public.add_chain_purchase(
  p_date date, p_chain_id bigint, p_party text, p_bill_no text, p_meters numeric, p_rate numeric, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_no text;
begin
  if p_meters is null or p_meters <= 0 then raise exception 'Meters must be more than 0'; end if;
  if not exists (select 1 from chains where id = p_chain_id) then raise exception 'Chain not found'; end if;
  v_no := 'CHP-' || lpad(nextval('seq_chain_pur')::text, 5, '0');
  insert into chain_purchases(txn_no, purchase_date, chain_id, party_name, bill_no, meters, rate, remarks, created_by)
  values (v_no, coalesce(p_date, current_date), p_chain_id, p_party, p_bill_no, round(p_meters, 2), coalesce(p_rate,0), p_remarks, v_user);
  if coalesce(p_rate,0) > 0 then update chains set rate_per_meter = p_rate where id = p_chain_id; end if;
  return v_no;
end $$;

create or replace function public.send_to_cutting(
  p_date date, p_chain_id bigint, p_meters numeric, p_worker text, p_labour numeric, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_no text; v_av numeric;
begin
  if p_meters is null or p_meters <= 0 then raise exception 'Meters must be more than 0'; end if;
  if coalesce(trim(p_worker),'') = '' then raise exception 'Cutting worker name is required'; end if;
  perform 1 from chains where id = p_chain_id for update;
  if not found then raise exception 'Chain not found'; end if;
  v_av := chain_available(p_chain_id);
  if v_av < p_meters then
    raise exception 'Not enough chain for %: available % m, requested % m', _chain_label(p_chain_id), v_av, p_meters;
  end if;
  v_no := 'CUT-' || lpad(nextval('seq_cut')::text, 5, '0');
  insert into cutting_jobs(job_no, send_date, chain_id, meters, worker_name, labour_amount, remarks, created_by)
  values (v_no, coalesce(p_date, current_date), p_chain_id, round(p_meters, 2), trim(p_worker), coalesce(p_labour,0), p_remarks, v_user);
  return v_no;
end $$;

-- p_lines: [{"size_inch": 0.5, "pieces": 2000}, ...]
create or replace function public.add_cutting_return(
  p_date date, p_job_id bigint, p_lines jsonb, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_no text; v_job cutting_jobs; x jsonb; v_size bigint; v_inch numeric; v_pcs integer;
begin
  select * into v_job from cutting_jobs where id = p_job_id;
  if not found then raise exception 'Cutting job not found'; end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one size'; end if;
  v_no := 'CRT-' || lpad(nextval('seq_cut_ret')::text, 5, '0');
  for x in select * from jsonb_array_elements(p_lines) loop
    v_inch := round((x->>'size_inch')::numeric, 2);
    v_pcs := (x->>'pieces')::integer;
    if v_inch is null or v_inch <= 0 then raise exception 'Size (inch) must be more than 0'; end if;
    if v_pcs is null or v_pcs <= 0 then raise exception 'Pieces must be more than 0'; end if;
    insert into chain_piece_sizes(chain_id, size_inch) values (v_job.chain_id, v_inch) on conflict (chain_id, size_inch) do nothing;
    select id into v_size from chain_piece_sizes where chain_id = v_job.chain_id and size_inch = v_inch;
    insert into cutting_returns(return_no, return_date, job_id, size_id, pieces, remarks, created_by)
    values (v_no, coalesce(p_date, current_date), p_job_id, v_size, v_pcs, p_remarks, v_user);
  end loop;
  return v_no;
end $$;

create or replace function public.add_piece_out(
  p_date date, p_size_id bigint, p_pieces integer, p_member_id bigint, p_design_no text, p_purpose text, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_no text; v_av integer;
begin
  if p_pieces is null or p_pieces <= 0 then raise exception 'Pieces must be more than 0'; end if;
  perform 1 from chain_piece_sizes where id = p_size_id for update;
  if not found then raise exception 'Chain piece size not found'; end if;
  v_av := piece_available(p_size_id);
  if v_av < p_pieces then raise exception 'Not enough chain pieces: available %, requested %', v_av, p_pieces; end if;
  v_no := 'CPO-' || lpad(nextval('seq_piece_out')::text, 5, '0');
  insert into chain_piece_outs(txn_no, out_date, size_id, pieces, member_id, design_no, purpose, remarks, created_by)
  values (v_no, coalesce(p_date, current_date), p_size_id, p_pieces, p_member_id, nullif(upper(trim(p_design_no)),''), p_purpose, p_remarks, v_user);
  return v_no;
end $$;

-- guards for opening stock edits
create or replace function public.trg_chain_guard() returns trigger language plpgsql as $$
begin
  if public.chain_available(new.id) < 0 then raise exception 'Opening meters too low: chain stock would become negative'; end if;
  return new;
end $$;
create trigger chain_guard after update of opening_meters on public.chains for each row execute function public.trg_chain_guard();
create or replace function public.trg_piece_guard() returns trigger language plpgsql as $$
begin
  if public.piece_available(new.id) < 0 then raise exception 'Opening stock too low: chain piece stock would become negative'; end if;
  return new;
end $$;
create trigger piece_guard after update of opening_stock on public.chain_piece_sizes for each row execute function public.trg_piece_guard();

-- delete wrong entries (admin), never negative
create or replace function public.delete_txn(p_type text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_mat bigint; v_qty numeric; v_av numeric; r record;
begin
  if not public.is_admin() then raise exception 'Only admin can delete entries'; end if;
  if p_type = 'purchase' then
    select material_id, qty into v_mat, v_qty from purchases where id = p_id;
    perform 1 from materials where id = v_mat for update;
    v_av := material_available(v_mat);
    if v_av - v_qty < 0 then raise exception 'Cannot delete: stock would become negative (available %)', v_av; end if;
    delete from purchases where id = p_id;
  elsif p_type = 'stock_out' then
    delete from stock_outs where id = p_id;
  elsif p_type = 'return' then
    select material_id, qty into v_mat, v_qty from returns where id = p_id;
    perform 1 from materials where id = v_mat for update;
    v_av := material_available(v_mat);
    if v_av - v_qty < 0 then raise exception 'Cannot delete: returned pieces are already re-issued (available %)', v_av; end if;
    delete from returns where id = p_id;
  elsif p_type = 'consumption' then
    delete from consumptions where id = p_id;
  elsif p_type = 'issue' then
    if exists (select 1 from issue_items ii where ii.issue_id = p_id and
               (exists (select 1 from returns r where r.issue_item_id = ii.id) or
                exists (select 1 from consumptions c where c.issue_item_id = ii.id))) then
      raise exception 'Cannot delete: this issue already has return / consumption entries';
    end if;
    delete from issues where id = p_id;
  elsif p_type = 'chain_purchase' then
    select chain_id, meters into v_mat, v_qty from chain_purchases where id = p_id;
    perform 1 from chains where id = v_mat for update;
    v_av := chain_available(v_mat);
    if v_av - v_qty < 0 then raise exception 'Cannot delete: this chain is already sent for cutting (available % m)', v_av; end if;
    delete from chain_purchases where id = p_id;
  elsif p_type = 'cutting' then
    if exists (select 1 from cutting_returns where job_id = p_id) then
      raise exception 'Cannot delete: cut pieces are already returned for this job';
    end if;
    delete from cutting_jobs where id = p_id;
  elsif p_type = 'cutting_return' then
    for r in select size_id, sum(pieces) pcs from cutting_returns
             where return_no = (select return_no from cutting_returns where id = p_id) group by size_id loop
      if piece_available(r.size_id) - r.pcs < 0 then raise exception 'Cannot delete: these pieces are already used'; end if;
    end loop;
    delete from cutting_returns where return_no = (select return_no from cutting_returns where id = p_id);
  elsif p_type = 'piece_out' then
    delete from chain_piece_outs where id = p_id;
  else
    raise exception 'Unknown entry type %', p_type;
  end if;
end $$;

-- ---------- security ----------
alter table public.chains            enable row level security;
alter table public.chain_purchases   enable row level security;
alter table public.cutting_jobs      enable row level security;
alter table public.chain_piece_sizes enable row level security;
alter table public.cutting_returns   enable row level security;
alter table public.chain_piece_outs  enable row level security;
do $$ declare t text; begin
  foreach t in array array['chains','chain_purchases','cutting_jobs','chain_piece_sizes','cutting_returns','chain_piece_outs'] loop
    execute format('create policy %I on public.%I for select to authenticated using (public.is_app_user())', t||'_read', t);
  end loop;
  foreach t in array array['chains','chain_piece_sizes'] loop
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_app_user())', t||'_ins', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_app_user()) with check (public.is_app_user())', t||'_upd', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.is_admin())', t||'_del', t);
  end loop;
end $$;

revoke all on public.chains, public.chain_purchases, public.cutting_jobs, public.chain_piece_sizes,
  public.cutting_returns, public.chain_piece_outs from anon;
revoke insert, update, delete on public.chain_purchases, public.cutting_jobs, public.cutting_returns, public.chain_piece_outs from authenticated;
grant select on public.chain_purchases, public.cutting_jobs, public.cutting_returns, public.chain_piece_outs to authenticated;
grant select, insert, update, delete on public.chains, public.chain_piece_sizes to authenticated;

revoke all on public.v_material_stock, public.v_consumptions, public.v_stock_ledger, public.v_chain_stock, public.v_chain_piece_stock,
  public.v_cutting_jobs, public.v_cutting_returns, public.v_chain_piece_outs, public.v_chain_purchases from anon;
grant select on public.v_material_stock, public.v_consumptions, public.v_stock_ledger, public.v_chain_stock, public.v_chain_piece_stock,
  public.v_cutting_jobs, public.v_cutting_returns, public.v_chain_piece_outs, public.v_chain_purchases to authenticated;

revoke execute on function public.add_chain_purchase(date,bigint,text,text,numeric,numeric,text),
  public.send_to_cutting(date,bigint,numeric,text,numeric,text),
  public.add_cutting_return(date,bigint,jsonb,text),
  public.add_piece_out(date,bigint,integer,bigint,text,text,text),
  public.chain_available(bigint), public.piece_available(bigint), public._chain_label(bigint),
  public.trg_chain_guard(), public.trg_piece_guard() from anon, public;
grant execute on function public.add_chain_purchase(date,bigint,text,text,numeric,numeric,text),
  public.send_to_cutting(date,bigint,numeric,text,numeric,text),
  public.add_cutting_return(date,bigint,jsonb,text),
  public.add_piece_out(date,bigint,integer,bigint,text,text,text),
  public.chain_available(bigint), public.piece_available(bigint), public._chain_label(bigint),
  public.delete_txn(text,bigint), public.material_available(bigint) to authenticated;

alter publication supabase_realtime add table public.chains, public.chain_purchases, public.cutting_jobs,
  public.cutting_returns, public.chain_piece_outs;
