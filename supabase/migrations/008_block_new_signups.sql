-- Private, single-user software: nobody can create a new login account.
-- To allow a new user later: drop trigger block_new_signups on auth.users;
create or replace function public.block_new_signups() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  raise exception 'New accounts are disabled for this software';
end $$;
revoke execute on function public.block_new_signups() from anon, authenticated, public;
drop trigger if exists block_new_signups on auth.users;
create trigger block_new_signups before insert on auth.users
  for each row execute function public.block_new_signups();
