-- Material categories master (names always CAPITAL) + "+ CATEGORY" from Material Master
create table if not exists public.categories (
  id bigint generated always as identity primary key,
  name text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists categories_name_uq on public.categories (upper(name));
create or replace function public.categories_uppercase() returns trigger language plpgsql set search_path = public as $$
begin new.name := upper(trim(new.name)); if new.name = '' then raise exception 'Category name required'; end if; return new; end $$;
drop trigger if exists trg_categories_uppercase on public.categories;
create trigger trg_categories_uppercase before insert or update on public.categories for each row execute function public.categories_uppercase();
alter table public.categories enable row level security;
drop policy if exists categories_read on public.categories;
drop policy if exists categories_ins on public.categories;
drop policy if exists categories_del on public.categories;
create policy categories_read on public.categories for select to authenticated using (public.is_app_user());
create policy categories_ins on public.categories for insert to authenticated with check (public.is_app_user());
create policy categories_del on public.categories for delete to authenticated using (public.is_admin());
grant select, insert, delete on public.categories to authenticated;
insert into public.categories(name) values ('VERTICAL BALL'),('CHAIN'),('BLACK MOTI'),('ROW MATERIAL'),('PANDENT'),('CRYSTAL')
  on conflict do nothing;
