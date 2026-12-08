-- =====================================================================
-- Automatic stock rules, views and transaction functions
-- Available Company Stock = Opening + Purchase In - Issued + Returned - Other Out
-- Team Member Pending     = Issued - Actually Used - Returned
-- No stock may go negative.
-- =====================================================================

create or replace function public.material_available(p_id bigint) returns integer
language sql stable security definer set search_path = public as $$
  select m.opening_stock
       + coalesce((select sum(qty) from purchases   where material_id = p_id), 0)
       - coalesce((select sum(qty) from issue_items where material_id = p_id), 0)
       + coalesce((select sum(qty) from returns     where material_id = p_id), 0)
       - coalesce((select sum(qty) from stock_outs  where material_id = p_id), 0)
  from materials m where m.id = p_id;
$$;

create or replace function public.issue_item_pending(p_item bigint) returns integer
language sql stable security definer set search_path = public as $$
  select ii.qty
       - coalesce((select sum(qty) from consumptions where issue_item_id = p_item), 0)
       - coalesce((select sum(qty) from returns      where issue_item_id = p_item), 0)
  from issue_items ii where ii.id = p_item;
$$;

-- Opening stock may be edited, but never so that available stock goes negative
create or replace function public.trg_material_guard() returns trigger
language plpgsql as $$
begin
  if public.material_available(new.id) < 0 then
    raise exception 'Opening stock is too low: available stock would become negative for %', new.name;
  end if;
  return new;
end $$;
drop trigger if exists material_guard on public.materials;
create trigger material_guard after update of opening_stock on public.materials
  for each row execute function public.trg_material_guard();

create or replace function public._require_user() returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_app_user() then
    raise exception 'Access denied. Ask the admin to add your email in Users.';
  end if;
  return public.current_user_name();
end $$;

create or replace function public._mat_label(p_id bigint) returns text
language sql stable as $$ select name || ' ' || size_mm::text || ' MM' from public.materials where id = p_id $$;

-- ---------- Purchase (Material In-Stock) ----------
create or replace function public.add_purchase(
  p_date date, p_material_id bigint, p_party text, p_bill_no text,
  p_qty integer, p_rate numeric, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_no text;
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be more than 0'; end if;
  v_no := 'PUR-' || lpad(nextval('seq_purchase')::text, 6, '0');
  insert into purchases(txn_no, purchase_date, material_id, party_name, bill_no, qty, rate, remarks, created_by)
  values (v_no, coalesce(p_date, current_date), p_material_id, p_party, p_bill_no, p_qty, coalesce(p_rate,0), p_remarks, v_user);
  if coalesce(p_rate,0) > 0 then
    update materials set rate_per_piece = p_rate where id = p_material_id;
  end if;
  return v_no;
end $$;

-- ---------- General Stock Out ----------
create or replace function public.add_stock_out(
  p_date date, p_material_id bigint, p_qty integer, p_purpose text, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_no text; v_av integer;
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be more than 0'; end if;
  perform 1 from materials where id = p_material_id for update;
  v_av := material_available(p_material_id);
  if v_av < p_qty then
    raise exception 'Not enough stock for %: available %, requested %', _mat_label(p_material_id), v_av, p_qty;
  end if;
  v_no := 'OUT-' || lpad(nextval('seq_out')::text, 6, '0');
  insert into stock_outs(txn_no, out_date, material_id, qty, purpose, remarks, created_by)
  values (v_no, coalesce(p_date, current_date), p_material_id, p_qty, p_purpose, p_remarks, v_user);
  return v_no;
end $$;

-- ---------- Team Member Issue (many materials in one entry) ----------
-- p_items: [{"material_id": 1, "qty": 500}, ...]
create or replace function public.create_issue(
  p_date date, p_member_id bigint, p_design_no text, p_remarks text, p_items jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_user text := public._require_user();
  v_no text; v_issue_id bigint; v_member team_members; r record; v_av integer;
begin
  select * into v_member from team_members where id = p_member_id;
  if not found then raise exception 'Team member not found'; end if;
  if v_member.status <> 'Active' then raise exception 'Team member % is Inactive', v_member.name; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one material'; end if;

  -- validate & lock (same material on two lines is checked as a total)
  for r in
    select (x->>'material_id')::bigint as material_id, sum((x->>'qty')::integer) as qty
    from jsonb_array_elements(p_items) x group by 1 order by 1
  loop
    if r.qty is null or r.qty <= 0 then raise exception 'Quantity must be more than 0'; end if;
    perform 1 from materials where id = r.material_id for update;
    if not found then raise exception 'Material not found'; end if;
    v_av := material_available(r.material_id);
    if v_av < r.qty then
      raise exception 'Not enough stock for %: available %, requested %', _mat_label(r.material_id), v_av, r.qty;
    end if;
  end loop;
  if exists (select 1 from jsonb_array_elements(p_items) x where coalesce((x->>'qty')::integer,0) <= 0) then
    raise exception 'Quantity must be more than 0';
  end if;

  v_no := 'ISS-' || to_char(coalesce(p_date, current_date), 'YYMM') || '-' || lpad(nextval('seq_issue')::text, 5, '0');
  insert into issues(issue_no, issue_date, member_id, branch, design_no, remarks, created_by)
  values (v_no, coalesce(p_date, current_date), p_member_id, v_member.branch, nullif(upper(trim(p_design_no)),''), p_remarks, v_user)
  returning id into v_issue_id;

  insert into issue_items(issue_id, material_id, qty)
  select v_issue_id, (x->>'material_id')::bigint, (x->>'qty')::integer
  from jsonb_array_elements(p_items) x;

  return v_no;
end $$;

-- ---------- Team Member Return ----------
create or replace function public.add_return(
  p_date date, p_issue_item_id bigint, p_qty integer, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_no text; v_item record; v_pending integer;
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be more than 0'; end if;
  select ii.id, ii.material_id, i.member_id into v_item
    from issue_items ii join issues i on i.id = ii.issue_id where ii.id = p_issue_item_id for update of ii;
  if not found then raise exception 'Issue line not found'; end if;
  v_pending := issue_item_pending(p_issue_item_id);
  if p_qty > v_pending then
    raise exception 'Return quantity % is more than pending % with the team member', p_qty, v_pending;
  end if;
  v_no := 'RET-' || lpad(nextval('seq_return')::text, 6, '0');
  insert into returns(txn_no, return_date, issue_item_id, member_id, material_id, qty, remarks, created_by)
  values (v_no, coalesce(p_date, current_date), p_issue_item_id, v_item.member_id, v_item.material_id, p_qty, p_remarks, v_user);
  return v_no;
end $$;

-- ---------- Team Member Consumption (design-wise) ----------
create or replace function public.add_consumption(
  p_date date, p_issue_item_id bigint, p_design_no text, p_design_name text,
  p_qty integer, p_branch text, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_no text; v_item record; v_pending integer; v_dn text;
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be more than 0'; end if;
  v_dn := upper(trim(coalesce(p_design_no,'')));
  if v_dn = '' then raise exception 'Design Number is required'; end if;
  select ii.id, ii.material_id, i.member_id, i.branch into v_item
    from issue_items ii join issues i on i.id = ii.issue_id where ii.id = p_issue_item_id for update of ii;
  if not found then raise exception 'Issue line not found'; end if;
  v_pending := issue_item_pending(p_issue_item_id);
  if p_qty > v_pending then
    raise exception 'Used quantity % is more than pending % with the team member', p_qty, v_pending;
  end if;
  insert into designs(design_no, design_name) values (v_dn, nullif(trim(p_design_name),''))
  on conflict (design_no) do update
    set design_name = coalesce(nullif(trim(excluded.design_name),''), designs.design_name);
  v_no := 'CON-' || lpad(nextval('seq_consume')::text, 6, '0');
  insert into consumptions(txn_no, cons_date, issue_item_id, member_id, material_id, design_no, design_name, branch, qty, remarks, created_by)
  values (v_no, coalesce(p_date, current_date), p_issue_item_id, v_item.member_id, v_item.material_id, v_dn,
          (select design_name from designs where design_no = v_dn),
          coalesce(nullif(trim(p_branch),''), v_item.branch), p_qty, p_remarks, v_user);
  return v_no;
end $$;

-- ---------- Delete a wrong entry (admin only, never allows negative stock) ----------
create or replace function public.delete_txn(p_type text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_mat bigint; v_qty integer; v_av integer;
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
  else
    raise exception 'Unknown entry type %', p_type;
  end if;
end $$;

-- =====================================================================
-- VIEWS (security_invoker so table RLS applies)
-- =====================================================================
create or replace view public.v_material_stock with (security_invoker = on) as
with p as (select material_id, sum(qty) q, sum(qty*rate) amt from purchases group by 1),
     i as (select material_id, sum(qty) q from issue_items group by 1),
     r as (select material_id, sum(qty) q from returns group by 1),
     c as (select material_id, sum(qty) q from consumptions group by 1),
     o as (select material_id, sum(qty) q from stock_outs group by 1)
select m.id, m.name, m.size_mm, m.category, m.active, m.rate_per_piece, m.opening_stock, m.max_capacity,
       coalesce(p.q,0)::int as purchased,
       coalesce(i.q,0)::int as issued,
       coalesce(r.q,0)::int as returned,
       coalesce(c.q,0)::int as consumed,
       coalesce(o.q,0)::int as other_out,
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

create or replace view public.v_issue_items with (security_invoker = on) as
with u as (select issue_item_id, sum(qty) q from consumptions group by 1),
     r as (select issue_item_id, sum(qty) q from returns group by 1)
select ii.id as issue_item_id, i.id as issue_id, i.issue_no, i.issue_date, i.design_no, i.remarks, i.created_by, i.created_at,
       t.id as member_id, t.emp_code, t.name as member_name, coalesce(i.branch, t.branch) as branch,
       m.id as material_id, m.name as material_name, m.size_mm,
       ii.qty as issued, coalesce(u.q,0)::int as used, coalesce(r.q,0)::int as returned,
       (ii.qty - coalesce(u.q,0) - coalesce(r.q,0))::int as pending
from issue_items ii
join issues i on i.id = ii.issue_id
join team_members t on t.id = i.member_id
join materials m on m.id = ii.material_id
left join u on u.issue_item_id = ii.id
left join r on r.issue_item_id = ii.id;

create or replace view public.v_returns with (security_invoker = on) as
select r.id, r.txn_no, r.return_date, r.qty, r.remarks, r.created_by, r.created_at,
       i.issue_no, t.emp_code, t.name as member_name, coalesce(i.branch, t.branch) as branch,
       m.name as material_name, m.size_mm
from returns r
join issue_items ii on ii.id = r.issue_item_id
join issues i on i.id = ii.issue_id
join team_members t on t.id = r.member_id
join materials m on m.id = r.material_id;

create or replace view public.v_consumptions with (security_invoker = on) as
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

create or replace view public.v_member_account with (security_invoker = on) as
select v.member_id, v.emp_code, v.member_name, v.branch, v.material_id, v.material_name, v.size_mm,
       sum(v.issued)::int as issued, sum(v.used)::int as used,
       sum(v.returned)::int as returned, sum(v.pending)::int as pending
from v_issue_items v
group by v.member_id, v.emp_code, v.member_name, v.branch, v.material_id, v.material_name, v.size_mm;

-- Complete material ledger: purchase -> issue -> use -> return, with running company balance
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

-- =====================================================================
-- ROW LEVEL SECURITY
-- =====================================================================
alter table public.app_users    enable row level security;
alter table public.materials    enable row level security;
alter table public.team_members enable row level security;
alter table public.designs      enable row level security;
alter table public.purchases    enable row level security;
alter table public.stock_outs   enable row level security;
alter table public.issues       enable row level security;
alter table public.issue_items  enable row level security;
alter table public.returns      enable row level security;
alter table public.consumptions enable row level security;

-- read for every approved user
do $$ declare t text; begin
  foreach t in array array['app_users','materials','team_members','designs','purchases','stock_outs',
                           'issues','issue_items','returns','consumptions'] loop
    execute format('drop policy if exists %I on public.%I', t||'_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_app_user())', t||'_read', t);
  end loop;
end $$;

-- masters: approved users can add / edit, admin can delete
do $$ declare t text; begin
  foreach t in array array['materials','team_members','designs'] loop
    execute format('drop policy if exists %I on public.%I', t||'_ins', t);
    execute format('drop policy if exists %I on public.%I', t||'_upd', t);
    execute format('drop policy if exists %I on public.%I', t||'_del', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_app_user())', t||'_ins', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_app_user()) with check (public.is_app_user())', t||'_upd', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.is_admin())', t||'_del', t);
  end loop;
end $$;

-- users: only admin manages
drop policy if exists app_users_admin on public.app_users;
create policy app_users_admin on public.app_users for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- transactions: no direct writes; only through the functions above (which enforce stock rules)
revoke insert, update, delete on public.purchases, public.stock_outs, public.issues,
       public.issue_items, public.returns, public.consumptions from anon, authenticated;

revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant execute on function public.is_app_user(), public.is_admin(), public.current_user_name(),
  public.add_purchase(date,bigint,text,text,integer,numeric,text),
  public.add_stock_out(date,bigint,integer,text,text),
  public.create_issue(date,bigint,text,text,jsonb),
  public.add_return(date,bigint,integer,text),
  public.add_consumption(date,bigint,text,text,integer,text,text),
  public.delete_txn(text,bigint),
  public.material_available(bigint), public.issue_item_pending(bigint),
  public._require_user(), public._mat_label(bigint)
  to authenticated;
