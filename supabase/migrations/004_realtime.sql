-- Live dashboard / stock-indicator refresh when any stock movement happens
alter publication supabase_realtime add table public.purchases, public.stock_outs, public.issue_items,
  public.returns, public.consumptions, public.materials;
