-- =====================================================================
-- CHAIN (roll based)
--   Stock is kept in ROLLS (bought in lots of 500–1000 rolls).
--   Optional sample check per lot: measure a few rolls (meters + grams) → actual meters per roll.
--   Cutting labour is paid per roll. Worker returns cut pieces (by inch) and broken chain (scrap).
--   Software works out: supplier shortage, cutting wastage, missing chain, cost per piece.
--   1 inch = 0.0254 m
-- =====================================================================

create table public.chains (
  id                   bigint generated always as identity primary key,
  name                 text not null,
  size_mm              numeric(8,2) not null default 0 check (size_mm >= 0),
  bill_meters_per_roll numeric(10,2) not null default 100 check (bill_meters_per_roll > 0),
  rate_per_roll        numeric(12,2) not null default 0 check (rate_per_roll >= 0),
  max_rolls            integer not null default 0 check (max_rolls >= 0),
  wastage_limit_pct    numeric(5,2) not null default 3 check (wastage_limit_pct >= 0),
  supplier_id          bigint references public.suppliers(id) on delete set null,
  active               boolean not null default true,
  created_at           timestamptz not null default now()
);
create unique index chains_name_size_uq on public.chains (lower(name), size_mm);

create sequence public.seq_chain_lot;
create sequence public.seq_cut;
create sequence public.seq_cut_ret;
create sequence public.seq_piece_out;

-- a purchase lot of rolls
create table public.chain_lots (
  id                   bigint generated always as identity primary key,
  lot_no               text not null unique,
  lot_date             date not null,
  chain_id             bigint not null references public.chains(id) on delete restrict,
  supplier_id          bigint references public.suppliers(id) on delete set null,
  party_name           text,
  bill_no              text,
  rolls                integer not null check (rolls > 0),
  bill_meters_per_roll numeric(10,2) not null check (bill_meters_per_roll > 0),
  rate_per_roll        numeric(12,2) not null default 0 check (rate_per_roll >= 0),
  sample_rolls         integer check (sample_rolls > 0),
  sample_meters        numeric(10,2) check (sample_meters > 0),     -- total meters of the sample rolls
  sample_grams         numeric(10,2) check (sample_grams > 0),      -- total weight of the sample rolls
  remarks              text,
  created_by           text not null,
  created_at           timestamptz not null default clock_timestamp(),
  check ((sample_rolls is null) = (sample_meters is null)),
  check (sample_grams is null or sample_meters is not null)
);

-- rolls sent to the cutting worker (labour per roll)
create table public.cutting_jobs (
  id               bigint generated always as identity primary key,
  job_no           text not null unique,
  send_date        date not null,
  lot_id           bigint not null references public.chain_lots(id) on delete restrict,
  chain_id         bigint not null references public.chains(id) on delete restrict,
  rolls            integer not null check (rolls > 0),
  worker_name      text not null,
  labour_per_roll  numeric(12,2) not null default 0 check (labour_per_roll >= 0),
  remarks          text,
  created_by       text not null,
  created_at       timestamptz not null default clock_timestamp()
);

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

-- what came back from cutting: pieces (lines) + broken chain (scrap)
create table public.cutting_returns (
  id            bigint generated always as identity primary key,
  return_no     text not null unique,
  return_date   date not null,
  job_id        bigint not null references public.cutting_jobs(id) on delete restrict,
  scrap_meters  numeric(10,2) not null default 0 check (scrap_meters >= 0),
  scrap_grams   numeric(10,2) not null default 0 check (scrap_grams >= 0),
  remarks       text,
  created_by    text not null,
  created_at    timestamptz not null default clock_timestamp()
);
create table public.cutting_return_lines (
  id         bigint generated always as identity primary key,
  return_id  bigint not null references public.cutting_returns(id) on delete cascade,
  size_id    bigint not null references public.chain_piece_sizes(id) on delete restrict,
  pieces     integer not null check (pieces > 0)
);
create index cutting_return_lines_ret_idx on public.cutting_return_lines(return_id);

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

-- ---------- stock helpers ----------
create function public.lot_rolls_available(p_lot bigint) returns integer
language sql stable security definer set search_path = public as $$
  select l.rolls - coalesce((select sum(rolls) from cutting_jobs where lot_id = p_lot), 0)::int
  from chain_lots l where l.id = p_lot;
$$;
create function public.piece_available(p_size bigint) returns integer
language sql stable security definer set search_path = public as $$
  select s.opening_stock
       + coalesce((select sum(l.pieces) from cutting_return_lines l where l.size_id = p_size), 0)::int
       - coalesce((select sum(pieces) from chain_piece_outs where size_id = p_size), 0)::int
  from chain_piece_sizes s where s.id = p_size;
$$;

-- ---------- views ----------
create view public.v_chain_lots with (security_invoker = on) as
select l.id, l.lot_no, l.lot_date, l.chain_id, c.name as chain_name, c.size_mm as chain_mm,
       l.supplier_id, coalesce(s.name, l.party_name) as supplier, l.party_name, l.bill_no,
       l.rolls, l.bill_meters_per_roll, l.rate_per_roll, round(l.rolls * l.rate_per_roll, 2) as amount,
       l.sample_rolls, l.sample_meters, l.sample_grams,
       round(l.sample_meters / l.sample_rolls, 2) as actual_m_per_roll,
       round(l.sample_grams / l.sample_meters, 4) as grams_per_meter,
       coalesce(round(l.sample_meters / l.sample_rolls, 2), l.bill_meters_per_roll) as m_per_roll,
       case when l.sample_rolls is not null then round(100.0 * (l.bill_meters_per_roll - l.sample_meters / l.sample_rolls) / l.bill_meters_per_roll, 2) end as supplier_short_pct,
       coalesce((select sum(rolls) from cutting_jobs j where j.lot_id = l.id), 0)::int as rolls_sent,
       (l.rolls - coalesce((select sum(rolls) from cutting_jobs j where j.lot_id = l.id), 0))::int as rolls_available,
       l.remarks, l.created_by, l.created_at
from chain_lots l join chains c on c.id = l.chain_id left join suppliers s on s.id = l.supplier_id;

create view public.v_cutting_jobs with (security_invoker = on) as
with ret as (
  select r.job_id, count(distinct r.id) as returns, max(r.return_date) as last_return,
         sum(r.scrap_meters) as scrap_m_direct, sum(r.scrap_grams) as scrap_g
  from cutting_returns r group by r.job_id),
lin as (
  select r.job_id, sum(l.pieces) as pieces, sum(l.pieces * s.size_inch) as inches
  from cutting_returns r join cutting_return_lines l on l.return_id = r.id join chain_piece_sizes s on s.id = l.size_id
  group by r.job_id),
b as (
  select j.*, c.name as chain_name, c.size_mm as chain_mm, c.wastage_limit_pct,
         lt.lot_no, lt.supplier, lt.m_per_roll, lt.bill_meters_per_roll, lt.rate_per_roll, lt.grams_per_meter,
         round(j.rolls * lt.m_per_roll, 2) as expected_m,
         round(j.rolls * j.labour_per_roll, 2) as labour_amount,
         round(j.rolls * lt.rate_per_roll, 2) as chain_cost,
         coalesce(lin.pieces, 0)::int as pieces_received,
         round(coalesce(lin.inches, 0) * 0.0254, 2) as good_m,
         round(coalesce(ret.scrap_m_direct, 0) + case when lt.grams_per_meter > 0 then coalesce(ret.scrap_g, 0) / lt.grams_per_meter else 0 end, 2) as scrap_m,
         coalesce(ret.scrap_g, 0) as scrap_grams,
         coalesce(ret.returns, 0)::int as returns, ret.last_return
  from cutting_jobs j join chains c on c.id = j.chain_id join v_chain_lots lt on lt.id = j.lot_id
  left join ret on ret.job_id = j.id left join lin on lin.job_id = j.id)
select b.id, b.job_no, b.send_date, b.lot_id, b.lot_no, b.chain_id, b.chain_name, b.chain_mm, b.supplier, b.rolls, b.worker_name,
       b.labour_per_roll, b.labour_amount, b.chain_cost, b.m_per_roll, b.expected_m, b.pieces_received, b.good_m, b.scrap_m, b.scrap_grams,
       case when b.returns > 0 then round(b.expected_m - b.good_m - b.scrap_m, 2) end as missing_m,
       case when b.returns > 0 then round(100.0 * (b.expected_m - b.good_m) / b.expected_m, 2) end as wastage_pct,
       b.wastage_limit_pct,
       (b.returns > 0 and 100.0 * (b.expected_m - b.good_m) / b.expected_m > b.wastage_limit_pct) as over_limit,
       case when b.returns > 0 then round(b.good_m / b.rolls, 2) end as good_m_per_roll,
       case when b.good_m > 0 then round((b.chain_cost + b.labour_amount) / b.good_m, 4) end as cost_per_good_m,
       b.returns, b.last_return, b.remarks, b.created_by, b.created_at
from b;

create view public.v_chain_stock with (security_invoker = on) as
with lots as (select chain_id, sum(rolls) rolls, sum(rolls_available) rolls_av, sum(rolls_available * rate_per_roll) roll_value,
                     sum(amount) amount, sum(rolls_available * m_per_roll) meters_av,
                     sum(sample_meters) sm, sum(sample_rolls) sr from v_chain_lots group by 1),
     jobs as (select chain_id, sum(rolls) rolls_sent, sum(rolls) filter (where returns = 0) rolls_in_cutting,
                     sum(labour_amount) labour, sum(chain_cost + labour_amount) filter (where good_m > 0) cost_done,
                     sum(good_m) filter (where good_m > 0) good_done, sum(expected_m) filter (where returns > 0) exp_done,
                     sum(good_m) filter (where returns > 0) good_ret from v_cutting_jobs group by 1),
     pcs as (select s.chain_id, sum(piece_available(s.id)) pieces, sum(piece_available(s.id) * s.size_inch) inches
             from chain_piece_sizes s group by 1),
     b as (select c.*, coalesce(lots.rolls,0) as rolls_bought, coalesce(lots.rolls_av,0) as rolls_available,
                  coalesce(lots.roll_value,0) as roll_value, coalesce(lots.amount,0) as purchase_amount, coalesce(lots.meters_av,0) as meters_available,
                  case when lots.sr > 0 then round(lots.sm / lots.sr, 2) end as avg_actual_m_per_roll,
                  coalesce(jobs.rolls_sent,0) as rolls_sent, coalesce(jobs.rolls_in_cutting,0) as rolls_in_cutting, coalesce(jobs.labour,0) as labour_total,
                  case when jobs.good_done > 0 then jobs.cost_done / jobs.good_done
                       else (c.rate_per_roll / c.bill_meters_per_roll) end as cost_per_m,
                  case when jobs.exp_done > 0 then round(100.0 * (jobs.exp_done - jobs.good_ret) / jobs.exp_done, 2) end as avg_wastage_pct,
                  coalesce(pcs.pieces,0) as pieces_available, coalesce(pcs.inches,0) as inches_available
           from chains c left join lots on lots.chain_id = c.id left join jobs on jobs.chain_id = c.id left join pcs on pcs.chain_id = c.id)
select id, name, size_mm, bill_meters_per_roll, rate_per_roll, max_rolls, wastage_limit_pct, supplier_id, active,
       rolls_bought::int, rolls_sent::int, rolls_available::int, rolls_in_cutting::int,
       case when max_rolls > 0 then round(100.0 * rolls_available / max_rolls, 1) end as stock_pct,
       round(meters_available, 2) as meters_available, avg_actual_m_per_roll,
       round(purchase_amount, 2) as purchase_amount, round(roll_value, 2) as roll_value, round(labour_total, 2) as labour_total,
       round(cost_per_m, 4) as cost_per_good_m, avg_wastage_pct,
       pieces_available::int, round(inches_available * 0.0254 * cost_per_m, 2) as pieces_value,
       round(roll_value + inches_available * 0.0254 * cost_per_m, 2) as total_value
from b;

create view public.v_chain_piece_stock with (security_invoker = on) as
with rc as (select l.size_id, sum(l.pieces) q from cutting_return_lines l group by 1),
     ou as (select size_id, sum(pieces) q from chain_piece_outs group by 1)
select s.id, s.chain_id, c.name as chain_name, c.size_mm as chain_mm, s.size_inch, s.opening_stock, s.max_capacity, s.active,
       coalesce(rc.q,0)::int as received, coalesce(ou.q,0)::int as used,
       (s.opening_stock + coalesce(rc.q,0) - coalesce(ou.q,0))::int as available,
       case when s.max_capacity > 0 then round(100.0 * (s.opening_stock + coalesce(rc.q,0) - coalesce(ou.q,0)) / s.max_capacity, 1) end as stock_pct,
       round(s.size_inch * 0.0254 * cs.cost_per_good_m, 4) as piece_cost,
       round((s.opening_stock + coalesce(rc.q,0) - coalesce(ou.q,0)) * s.size_inch * 0.0254 * cs.cost_per_good_m, 2) as stock_value
from chain_piece_sizes s join chains c on c.id = s.chain_id join v_chain_stock cs on cs.id = s.chain_id
left join rc on rc.size_id = s.id left join ou on ou.size_id = s.id;

create view public.v_cutting_return_lines with (security_invoker = on) as
select l.id, r.id as return_id, r.return_no, r.return_date, r.scrap_meters, r.scrap_grams, r.remarks, r.created_by, r.created_at,
       j.job_no, j.worker_name, c.name as chain_name, c.size_mm as chain_mm, s.size_inch, l.pieces
from cutting_return_lines l join cutting_returns r on r.id = l.return_id
join cutting_jobs j on j.id = r.job_id join chain_piece_sizes s on s.id = l.size_id join chains c on c.id = s.chain_id;

create view public.v_chain_piece_outs with (security_invoker = on) as
select o.id, o.txn_no, o.out_date, o.pieces, o.design_no, o.purpose, o.remarks, o.created_by, o.created_at,
       c.name as chain_name, c.size_mm as chain_mm, s.size_inch, t.name as member_name
from chain_piece_outs o join chain_piece_sizes s on s.id = o.size_id join chains c on c.id = s.chain_id
left join team_members t on t.id = o.member_id;

-- supplier report: who gives full rolls, real cost per good meter
create view public.v_chain_supplier_report with (security_invoker = on) as
select lt.supplier, lt.chain_name, lt.chain_mm,
       count(distinct lt.id)::int as lots, sum(lt.rolls)::int as rolls, round(sum(lt.amount), 2) as amount,
       round(sum(lt.sample_meters) / nullif(sum(lt.sample_rolls), 0), 2) as sample_m_per_roll,
       round(avg(lt.bill_meters_per_roll), 2) as bill_m_per_roll,
       (select round(sum(j.good_m) / nullif(sum(j.rolls), 0), 2) from v_cutting_jobs j
         where j.returns > 0 and j.lot_id in (select id from v_chain_lots x where x.supplier is not distinct from lt.supplier and x.chain_id = lt.chain_id)) as good_m_per_roll,
       (select round(sum(j.chain_cost) / nullif(sum(j.good_m), 0), 4) from v_cutting_jobs j
         where j.good_m > 0 and j.lot_id in (select id from v_chain_lots x where x.supplier is not distinct from lt.supplier and x.chain_id = lt.chain_id)) as chain_cost_per_good_m
from v_chain_lots lt group by lt.supplier, lt.chain_id, lt.chain_name, lt.chain_mm;

-- worker report: cutting wastage per worker
create view public.v_chain_worker_report with (security_invoker = on) as
select worker_name, count(*)::int as jobs, sum(rolls)::int as rolls, round(sum(labour_amount), 2) as labour,
       round(sum(expected_m) filter (where returns > 0), 2) as expected_m, round(sum(good_m), 2) as good_m,
       round(sum(scrap_m), 2) as scrap_m, round(sum(missing_m), 2) as missing_m,
       round(100.0 * (sum(expected_m) filter (where returns > 0) - sum(good_m) filter (where returns > 0)) / nullif(sum(expected_m) filter (where returns > 0), 0), 2) as wastage_pct,
       sum(rolls) filter (where returns = 0)::int as rolls_pending
from v_cutting_jobs group by worker_name;

-- ---------- entry functions ----------
create function public.add_chain_lot(
  p_date date, p_chain_id bigint, p_supplier_id bigint, p_party text, p_bill_no text, p_rolls integer,
  p_bill_m numeric, p_rate numeric, p_sample_rolls integer, p_sample_meters numeric, p_sample_grams numeric, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_no text; c chains;
begin
  select * into c from chains where id = p_chain_id;
  if not found then raise exception 'Chain not found'; end if;
  if p_rolls is null or p_rolls <= 0 then raise exception 'Rolls must be more than 0'; end if;
  if (coalesce(p_sample_rolls,0) > 0) <> (coalesce(p_sample_meters,0) > 0) then
    raise exception 'Sample check: enter both number of sample rolls and their total meters';
  end if;
  if coalesce(p_sample_rolls,0) > p_rolls then raise exception 'Sample rolls cannot be more than total rolls'; end if;
  v_no := 'LOT-' || lpad(nextval('seq_chain_lot')::text, 5, '0');
  insert into chain_lots(lot_no, lot_date, chain_id, supplier_id, party_name, bill_no, rolls, bill_meters_per_roll, rate_per_roll,
                         sample_rolls, sample_meters, sample_grams, remarks, created_by)
  values (v_no, coalesce(p_date, current_date), p_chain_id, p_supplier_id,
          coalesce(nullif(trim(p_party),''), (select name from suppliers where id = p_supplier_id)), p_bill_no, p_rolls,
          coalesce(nullif(p_bill_m,0), c.bill_meters_per_roll), coalesce(p_rate, c.rate_per_roll),
          nullif(p_sample_rolls,0), nullif(p_sample_meters,0), nullif(p_sample_grams,0), p_remarks, v_user);
  if coalesce(p_rate,0) > 0 then update chains set rate_per_roll = p_rate where id = p_chain_id; end if;
  return v_no;
end $$;

create function public.send_to_cutting(
  p_date date, p_lot_id bigint, p_rolls integer, p_worker text, p_labour_per_roll numeric, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_no text; v_av integer; l chain_lots;
begin
  if p_rolls is null or p_rolls <= 0 then raise exception 'Rolls must be more than 0'; end if;
  if coalesce(trim(p_worker),'') = '' then raise exception 'Cutting worker name is required'; end if;
  select * into l from chain_lots where id = p_lot_id for update;
  if not found then raise exception 'Lot not found'; end if;
  v_av := lot_rolls_available(p_lot_id);
  if v_av < p_rolls then raise exception 'Not enough rolls in lot %: available %, requested %', l.lot_no, v_av, p_rolls; end if;
  v_no := 'CUT-' || lpad(nextval('seq_cut')::text, 5, '0');
  insert into cutting_jobs(job_no, send_date, lot_id, chain_id, rolls, worker_name, labour_per_roll, remarks, created_by)
  values (v_no, coalesce(p_date, current_date), p_lot_id, l.chain_id, p_rolls, trim(p_worker), coalesce(p_labour_per_roll,0), p_remarks, v_user);
  return v_no;
end $$;

-- p_lines: [{"size_inch": 0.5, "pieces": 2000}, ...]   scrap: meters and/or grams
create function public.add_cutting_return(
  p_date date, p_job_id bigint, p_lines jsonb, p_scrap_meters numeric, p_scrap_grams numeric, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_no text; j cutting_jobs; x jsonb; v_size bigint; v_inch numeric; v_pcs integer; v_ret bigint;
begin
  select * into j from cutting_jobs where id = p_job_id;
  if not found then raise exception 'Cutting job not found'; end if;
  if (p_lines is null or jsonb_array_length(p_lines) = 0) and coalesce(p_scrap_meters,0) = 0 and coalesce(p_scrap_grams,0) = 0 then
    raise exception 'Enter pieces or scrap';
  end if;
  v_no := 'CRT-' || lpad(nextval('seq_cut_ret')::text, 5, '0');
  insert into cutting_returns(return_no, return_date, job_id, scrap_meters, scrap_grams, remarks, created_by)
  values (v_no, coalesce(p_date, current_date), p_job_id, coalesce(p_scrap_meters,0), coalesce(p_scrap_grams,0), p_remarks, v_user)
  returning id into v_ret;
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_inch := round((x->>'size_inch')::numeric, 2);
    v_pcs := (x->>'pieces')::integer;
    if v_inch is null or v_inch <= 0 then raise exception 'Size (inch) must be more than 0'; end if;
    if v_pcs is null or v_pcs <= 0 then raise exception 'Pieces must be more than 0'; end if;
    insert into chain_piece_sizes(chain_id, size_inch) values (j.chain_id, v_inch) on conflict (chain_id, size_inch) do nothing;
    select id into v_size from chain_piece_sizes where chain_id = j.chain_id and size_inch = v_inch;
    insert into cutting_return_lines(return_id, size_id, pieces) values (v_ret, v_size, v_pcs);
  end loop;
  return v_no;
end $$;

create function public.add_piece_out(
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

create function public.trg_piece_guard() returns trigger language plpgsql as $$
begin
  if public.piece_available(new.id) < 0 then raise exception 'Opening stock too low: chain piece stock would become negative'; end if;
  return new;
end $$;
create trigger piece_guard after update of opening_stock on public.chain_piece_sizes for each row execute function public.trg_piece_guard();

create or replace function public.delete_txn(p_type text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_mat bigint; v_qty integer; v_av integer; r record;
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
  elsif p_type = 'chain_lot' then
    if exists (select 1 from cutting_jobs where lot_id = p_id) then raise exception 'Cannot delete: rolls of this lot are already sent for cutting'; end if;
    delete from chain_lots where id = p_id;
  elsif p_type = 'cutting' then
    if exists (select 1 from cutting_returns where job_id = p_id) then raise exception 'Cannot delete: pieces are already returned for this job'; end if;
    delete from cutting_jobs where id = p_id;
  elsif p_type = 'cutting_return' then
    for r in select size_id, sum(pieces) pcs from cutting_return_lines where return_id = p_id group by size_id loop
      if piece_available(r.size_id) - r.pcs < 0 then raise exception 'Cannot delete: these pieces are already used'; end if;
    end loop;
    delete from cutting_returns where id = p_id;
  elsif p_type = 'piece_out' then
    delete from chain_piece_outs where id = p_id;
  else
    raise exception 'Unknown entry type %', p_type;
  end if;
end $$;

-- ---------- security ----------
do $$ declare t text; begin
  foreach t in array array['chains','chain_lots','cutting_jobs','chain_piece_sizes','cutting_returns','cutting_return_lines','chain_piece_outs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_app_user())', t||'_read', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
  foreach t in array array['chains','chain_piece_sizes'] loop
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_app_user())', t||'_ins', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_app_user()) with check (public.is_app_user())', t||'_upd', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.is_admin())', t||'_del', t);
  end loop;
end $$;
revoke insert, update, delete on public.chain_lots, public.cutting_jobs, public.cutting_returns, public.cutting_return_lines, public.chain_piece_outs from authenticated;
grant select on public.chain_lots, public.cutting_jobs, public.cutting_returns, public.cutting_return_lines, public.chain_piece_outs to authenticated;
grant select, insert, update, delete on public.chains, public.chain_piece_sizes to authenticated;

do $$ declare v text; begin
  foreach v in array array['v_chain_lots','v_cutting_jobs','v_chain_stock','v_chain_piece_stock','v_cutting_return_lines',
                           'v_chain_piece_outs','v_chain_supplier_report','v_chain_worker_report'] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;

revoke execute on function public.add_chain_lot(date,bigint,bigint,text,text,integer,numeric,numeric,integer,numeric,numeric,text),
  public.send_to_cutting(date,bigint,integer,text,numeric,text),
  public.add_cutting_return(date,bigint,jsonb,numeric,numeric,text),
  public.add_piece_out(date,bigint,integer,bigint,text,text,text),
  public.lot_rolls_available(bigint), public.piece_available(bigint), public.trg_piece_guard() from anon, public;
grant execute on function public.add_chain_lot(date,bigint,bigint,text,text,integer,numeric,numeric,integer,numeric,numeric,text),
  public.send_to_cutting(date,bigint,integer,text,numeric,text),
  public.add_cutting_return(date,bigint,jsonb,numeric,numeric,text),
  public.add_piece_out(date,bigint,integer,bigint,text,text,text),
  public.lot_rolls_available(bigint), public.piece_available(bigint) to authenticated;

alter publication supabase_realtime add table public.chains, public.chain_lots, public.cutting_jobs,
  public.cutting_returns, public.chain_piece_outs;
