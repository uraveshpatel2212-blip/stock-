-- The 60-item handwritten list was removed (to be re-entered by the owner in one font).
-- Items already used in entries are kept, because their history must stay.
delete from public.materials m where m.id between 1 and 60
  and not exists (select 1 from public.purchases   where material_id = m.id)
  and not exists (select 1 from public.issue_items where material_id = m.id)
  and not exists (select 1 from public.stock_outs  where material_id = m.id);
