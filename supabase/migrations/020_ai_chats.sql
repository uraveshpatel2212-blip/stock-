-- Saved AI chats (per login). Each user sees only their own chats.
create table if not exists public.ai_chats (
  id         bigint generated always as identity primary key,
  owner      text not null default (auth.jwt() ->> 'email'),
  title      text not null default 'નવી ચેટ',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.ai_messages (
  id         bigint generated always as identity primary key,
  chat_id    bigint not null references public.ai_chats(id) on delete cascade,
  owner      text not null default (auth.jwt() ->> 'email'),
  role       text not null check (role in ('user','assistant')),
  content    text not null,
  actions    jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists ai_chats_owner_idx on public.ai_chats(owner, updated_at desc);
create index if not exists ai_messages_chat_idx on public.ai_messages(chat_id, id);

alter table public.ai_chats enable row level security;
alter table public.ai_messages enable row level security;
drop policy if exists ai_chats_own on public.ai_chats;
drop policy if exists ai_messages_own on public.ai_messages;
create policy ai_chats_own on public.ai_chats for all to authenticated
  using (public.is_app_user() and owner = auth.jwt() ->> 'email') with check (public.is_app_user() and owner = auth.jwt() ->> 'email');
create policy ai_messages_own on public.ai_messages for all to authenticated
  using (public.is_app_user() and owner = auth.jwt() ->> 'email') with check (public.is_app_user() and owner = auth.jwt() ->> 'email');
grant select, insert, update, delete on public.ai_chats, public.ai_messages to authenticated;
