-- Suppliers (વેપારી) with WhatsApp number, default supplier per material, and a log of WhatsApp orders.
create table if not exists public.suppliers (
  id             bigint generated always as identity primary key,
  name           text not null,
  whatsapp       text not null check (whatsapp ~ '^[0-9]{10}$'),
  contact_person text,
  city           text,
  notes          text,
  active         boolean not null default true,
  created_at     timestamptz not null default now()
);
create unique index if not exists suppliers_name_uq on public.suppliers (lower(name));

alter table public.materials add column if not exists supplier_id bigint references public.suppliers(id) on delete set null;

create sequence if not exists public.seq_po;
create table if not exists public.purchase_orders (
  id          bigint generated always as identity primary key,
  order_no    text not null unique default ('PO-' || lpad(nextval('public.seq_po')::text, 5, '0')),
  order_date  date not null default current_date,
  supplier_id bigint references public.suppliers(id) on delete set null,
  supplier_name text not null,
  whatsapp    text not null,
  items       jsonb not null,          -- [{material, size_mm, qty}]
  message     text not null,
  created_by  text not null default public.current_user_name(),
  created_at  timestamptz not null default clock_timestamp()
);

alter table public.suppliers enable row level security;
alter table public.purchase_orders enable row level security;

drop policy if exists suppliers_read on public.suppliers;
drop policy if exists suppliers_ins on public.suppliers;
drop policy if exists suppliers_upd on public.suppliers;
drop policy if exists suppliers_del on public.suppliers;
create policy suppliers_read on public.suppliers for select to authenticated using (public.is_app_user());
create policy suppliers_ins on public.suppliers for insert to authenticated with check (public.is_app_user());
create policy suppliers_upd on public.suppliers for update to authenticated using (public.is_app_user()) with check (public.is_app_user());
create policy suppliers_del on public.suppliers for delete to authenticated using (public.is_admin());

drop policy if exists po_read on public.purchase_orders;
drop policy if exists po_ins on public.purchase_orders;
drop policy if exists po_del on public.purchase_orders;
create policy po_read on public.purchase_orders for select to authenticated using (public.is_app_user());
create policy po_ins on public.purchase_orders for insert to authenticated with check (public.is_app_user());
create policy po_del on public.purchase_orders for delete to authenticated using (public.is_admin());

revoke all on public.suppliers, public.purchase_orders from anon;
grant select, insert, update, delete on public.suppliers to authenticated;
grant select, insert, delete on public.purchase_orders to authenticated;
grant usage on sequence public.seq_po to authenticated;

-- the WhatsApp message (which contains the order number) is saved right after the row is created
drop policy if exists po_upd on public.purchase_orders;
create policy po_upd on public.purchase_orders for update to authenticated using (public.is_app_user()) with check (public.is_app_user());
grant update (message) on public.purchase_orders to authenticated;
