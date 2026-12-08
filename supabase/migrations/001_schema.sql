-- =====================================================================
-- JALARAM IMITATION JEWELLERY - Material Inventory & Team Consumption
-- Schema: masters, stock-in/out, team issue / return / consumption
-- =====================================================================

-- ---------- Users allowed to use the software ----------
create table if not exists public.app_users (
  email       text primary key check (email = lower(email)),
  full_name   text,
  role        text not null default 'staff' check (role in ('admin','staff')),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create or replace function public.is_app_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users
                 where email = lower(auth.jwt()->>'email') and active);
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users
                 where email = lower(auth.jwt()->>'email') and active and role = 'admin');
$$;

create or replace function public.current_user_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select coalesce(nullif(full_name,''), email) from public.app_users
      where email = lower(auth.jwt()->>'email')),
    auth.jwt()->>'email', 'system');
$$;

-- The very first person who signs up becomes the admin.
create or replace function public.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.app_users) then
    insert into public.app_users(email, full_name, role)
    values (lower(new.email), coalesce(new.raw_user_meta_data->>'full_name', new.email), 'admin');
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ---------- Masters ----------
create table if not exists public.materials (
  id             bigint generated always as identity primary key,
  name           text not null,
  size_mm        numeric(8,2) not null check (size_mm >= 0),
  category       text,
  rate_per_piece numeric(14,4) not null default 0 check (rate_per_piece >= 0),
  opening_stock  integer not null default 0 check (opening_stock >= 0),
  max_capacity   integer not null default 0 check (max_capacity >= 0),
  active         boolean not null default true,
  created_at     timestamptz not null default now()
);
create unique index if not exists materials_name_size_uq on public.materials (lower(name), size_mm);

create table if not exists public.team_members (
  id            bigint generated always as identity primary key,
  emp_code      text not null unique,
  name          text not null,
  mobile        text,
  branch        text,
  joining_date  date,
  status        text not null default 'Active' check (status in ('Active','Inactive')),
  created_at    timestamptz not null default now()
);

create table if not exists public.designs (
  design_no    text primary key,
  design_name  text,
  created_at   timestamptz not null default now()
);

-- ---------- Transaction number sequences ----------
create sequence if not exists public.seq_purchase;
create sequence if not exists public.seq_out;
create sequence if not exists public.seq_issue;
create sequence if not exists public.seq_return;
create sequence if not exists public.seq_consume;

-- ---------- Stock In (purchase) ----------
create table if not exists public.purchases (
  id            bigint generated always as identity primary key,
  txn_no        text not null unique,
  purchase_date date not null,
  material_id   bigint not null references public.materials(id) on delete restrict,
  party_name    text,
  bill_no       text,
  qty           integer not null check (qty > 0),
  rate          numeric(14,4) not null default 0 check (rate >= 0),
  remarks       text,
  created_by    text not null,
  created_at    timestamptz not null default now()
);

-- ---------- Stock Out (general, non-team) ----------
create table if not exists public.stock_outs (
  id            bigint generated always as identity primary key,
  txn_no        text not null unique,
  out_date      date not null,
  material_id   bigint not null references public.materials(id) on delete restrict,
  qty           integer not null check (qty > 0),
  purpose       text,
  remarks       text,
  created_by    text not null,
  created_at    timestamptz not null default now()
);

-- ---------- Team issue ----------
create table if not exists public.issues (
  id          bigint generated always as identity primary key,
  issue_no    text not null unique,
  issue_date  date not null,
  member_id   bigint not null references public.team_members(id) on delete restrict,
  branch      text,
  design_no   text,
  remarks     text,
  created_by  text not null,
  created_at  timestamptz not null default now()
);

create table if not exists public.issue_items (
  id           bigint generated always as identity primary key,
  issue_id     bigint not null references public.issues(id) on delete cascade,
  material_id  bigint not null references public.materials(id) on delete restrict,
  qty          integer not null check (qty > 0)
);
create index if not exists issue_items_issue_idx on public.issue_items(issue_id);
create index if not exists issue_items_material_idx on public.issue_items(material_id);

-- ---------- Team return ----------
create table if not exists public.returns (
  id             bigint generated always as identity primary key,
  txn_no         text not null unique,
  return_date    date not null,
  issue_item_id  bigint not null references public.issue_items(id) on delete restrict,
  member_id      bigint not null references public.team_members(id),
  material_id    bigint not null references public.materials(id),
  qty            integer not null check (qty > 0),
  remarks        text,
  created_by     text not null,
  created_at     timestamptz not null default now()
);
create index if not exists returns_item_idx on public.returns(issue_item_id);

-- ---------- Team consumption (actual use in production) ----------
create table if not exists public.consumptions (
  id             bigint generated always as identity primary key,
  txn_no         text not null unique,
  cons_date      date not null,
  issue_item_id  bigint not null references public.issue_items(id) on delete restrict,
  member_id      bigint not null references public.team_members(id),
  material_id    bigint not null references public.materials(id),
  design_no      text not null references public.designs(design_no) on update cascade,
  design_name    text,
  branch         text,
  qty            integer not null check (qty > 0),
  remarks        text,
  created_by     text not null,
  created_at     timestamptz not null default now()
);
create index if not exists cons_item_idx on public.consumptions(issue_item_id);
create index if not exists cons_design_idx on public.consumptions(design_no);
