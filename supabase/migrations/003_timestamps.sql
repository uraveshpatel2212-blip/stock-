-- Exact time for each transaction (keeps ledger order correct)
alter table public.purchases    alter column created_at set default clock_timestamp();
alter table public.stock_outs   alter column created_at set default clock_timestamp();
alter table public.issues       alter column created_at set default clock_timestamp();
alter table public.returns      alter column created_at set default clock_timestamp();
alter table public.consumptions alter column created_at set default clock_timestamp();
