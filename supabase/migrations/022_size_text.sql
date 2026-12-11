-- Material size can be a number (1, 1.5) or a W X H size (2X3, 3X6). Store as normalized text.
create or replace function public.norm_size(t text) returns text language sql immutable set search_path = public as $$
  select case when s ~ '^[0-9]+\.[0-9]+$' then rtrim(rtrim(s, '0'), '.') else s end
  from (select regexp_replace(regexp_replace(replace(replace(upper(coalesce(t, '')), '×', 'X'), '*', 'X'), '\s|MM', '', 'g'), '^0+(?=[0-9])', '') as s) x
$$;

do $$
declare v record; defs jsonb := '[]'::jsonb; d jsonb;
begin
  -- save and drop the views that read materials.size_mm (dependents first)
  for v in select c.relname, pg_get_viewdef(c.oid, true) as def from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relname in ('v_material_stock','v_issue_items','v_member_account','v_returns','v_consumptions','v_stock_ledger')
  loop defs := defs || jsonb_build_object('name', v.relname, 'def', v.def); end loop;
  drop view if exists public.v_member_account, public.v_consumptions, public.v_returns, public.v_stock_ledger, public.v_issue_items, public.v_material_stock;

  alter table public.materials drop constraint if exists materials_size_mm_check;
  drop index if exists public.materials_name_size_uq;
  alter table public.materials alter column size_mm type text using public.norm_size(size_mm::text);
  alter table public.materials add constraint materials_size_mm_check check (size_mm <> '' and length(size_mm) <= 20);
  create unique index materials_name_size_uq on public.materials (lower(name), size_mm);

  -- recreate in dependency order
  for d in select x from jsonb_array_elements(defs) x
           order by array_position(array['v_material_stock','v_issue_items','v_member_account','v_returns','v_consumptions','v_stock_ledger'], x->>'name')
  loop
    execute format('create view public.%I with (security_invoker = on) as %s', d->>'name', d->>'def');
    execute format('grant select on public.%I to authenticated', d->>'name');
  end loop;
end $$;

-- normalize size on every save (also uppercases name/category as before)
create or replace function public.materials_uppercase() returns trigger language plpgsql set search_path = public as $$
begin
  new.name := upper(trim(new.name));
  new.category := nullif(upper(trim(new.category)), '');
  new.size_mm := public.norm_size(new.size_mm);
  return new;
end $$;
drop trigger if exists trg_materials_uppercase on public.materials;
create trigger trg_materials_uppercase before insert or update of name, category, size_mm on public.materials
  for each row execute function public.materials_uppercase();
