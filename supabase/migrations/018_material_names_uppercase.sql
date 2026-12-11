-- Material Master: English letters always CAPITAL (name + category)
update public.materials set name = upper(name), category = upper(category)
 where name <> upper(name) or category <> upper(category);

create or replace function public.materials_uppercase() returns trigger language plpgsql set search_path = public as $$
begin
  new.name := upper(trim(new.name));
  new.category := nullif(upper(trim(new.category)), '');
  return new;
end $$;

drop trigger if exists trg_materials_uppercase on public.materials;
create trigger trg_materials_uppercase before insert or update of name, category on public.materials
  for each row execute function public.materials_uppercase();
