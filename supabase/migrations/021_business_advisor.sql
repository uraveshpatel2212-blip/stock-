-- Business advisor: settings, dismissed alerts, daily AI advice/tips
create table if not exists public.advisor_settings (
  id               int primary key default 1 check (id = 1),
  non_moving_days  int not null default 60 check (non_moving_days between 7 and 365),
  issue_open_days  int not null default 15 check (issue_open_days between 3 and 180),
  idle_member_days int not null default 30 check (idle_member_days between 7 and 365),
  runout_days      int not null default 15 check (runout_days between 3 and 90),
  tips_per_day     int not null default 5 check (tips_per_day between 3 and 10),
  updated_at       timestamptz not null default now()
);
insert into public.advisor_settings(id) values (1) on conflict do nothing;

create table if not exists public.advisor_dismissed (
  key        text primary key,
  status     text not null check (status in ('done','ignore')),
  until_date date not null,
  created_by text not null default public.current_user_name(),
  created_at timestamptz not null default now()
);

create table if not exists public.advisor_daily (
  day        date primary key,
  summary    text,
  advice     jsonb not null default '{}'::jsonb,
  tips       jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.advisor_settings enable row level security;
alter table public.advisor_dismissed enable row level security;
alter table public.advisor_daily enable row level security;
drop policy if exists adv_set_rw on public.advisor_settings;
drop policy if exists adv_dis_rw on public.advisor_dismissed;
drop policy if exists adv_day_rw on public.advisor_daily;
create policy adv_set_rw on public.advisor_settings for all to authenticated using (public.is_app_user()) with check (public.is_app_user());
create policy adv_dis_rw on public.advisor_dismissed for all to authenticated using (public.is_app_user()) with check (public.is_app_user());
create policy adv_day_rw on public.advisor_daily for all to authenticated using (public.is_app_user()) with check (public.is_app_user());
grant select, update on public.advisor_settings to authenticated;
grant select, insert, update, delete on public.advisor_dismissed, public.advisor_daily to authenticated;
