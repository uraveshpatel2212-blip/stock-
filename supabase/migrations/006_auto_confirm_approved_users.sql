-- Approved users (and the very first admin) are confirmed automatically, so no email link is needed.
create or replace function public.auto_confirm_approved_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is null and (
       not exists (select 1 from public.app_users)
       or exists (select 1 from public.app_users where email = lower(new.email) and active)) then
    new.email_confirmed_at := now();
  end if;
  return new;
end $$;
revoke execute on function public.auto_confirm_approved_user() from anon, authenticated, public;
drop trigger if exists auto_confirm_approved_user on auth.users;
create trigger auto_confirm_approved_user before insert on auth.users
  for each row execute function public.auto_confirm_approved_user();
