-- Return entry that also closes the issue line (product made; tracked in another CRM):
--   returned pieces go back to stock, the rest of the pending quantity is counted as used in the product.
create or replace function public.settle_issue_line(
  p_date date, p_issue_item_id bigint, p_return_qty integer, p_close boolean, p_design_no text, p_remarks text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user text := public._require_user(); v_item record; v_pending integer; v_used integer; v_dn text; v_out text := '';
begin
  if coalesce(p_return_qty,0) < 0 then raise exception 'Return quantity cannot be negative'; end if;
  select ii.id, ii.material_id, i.member_id, i.branch, i.design_no, i.issue_no into v_item
    from issue_items ii join issues i on i.id = ii.issue_id where ii.id = p_issue_item_id for update of ii;
  if not found then raise exception 'Issue line not found'; end if;
  v_pending := issue_item_pending(p_issue_item_id);
  if coalesce(p_return_qty,0) > v_pending then
    raise exception 'Return quantity % is more than pending % for issue %', p_return_qty, v_pending, v_item.issue_no;
  end if;
  if coalesce(p_return_qty,0) = 0 and not coalesce(p_close,false) then raise exception 'Enter return quantity'; end if;
  if coalesce(p_return_qty,0) > 0 then
    v_out := 'RET-' || lpad(nextval('seq_return')::text, 6, '0');
    insert into returns(txn_no, return_date, issue_item_id, member_id, material_id, qty, remarks, created_by)
    values (v_out, coalesce(p_date, current_date), p_issue_item_id, v_item.member_id, v_item.material_id, p_return_qty, p_remarks, v_user);
  end if;
  v_used := v_pending - coalesce(p_return_qty,0);
  if coalesce(p_close,false) and v_used > 0 then
    v_dn := upper(trim(coalesce(nullif(trim(p_design_no),''), v_item.design_no, 'PRODUCT')));
    insert into designs(design_no, design_name) values (v_dn, case when v_dn = 'PRODUCT' then 'Product (design not given)' end)
      on conflict (design_no) do nothing;
    insert into consumptions(txn_no, cons_date, issue_item_id, member_id, material_id, design_no, design_name, branch, qty, remarks, created_by)
    values ('CON-' || lpad(nextval('seq_consume')::text, 6, '0'), coalesce(p_date, current_date), p_issue_item_id, v_item.member_id,
            v_item.material_id, v_dn, (select design_name from designs where design_no = v_dn), v_item.branch, v_used,
            'Used in product (auto on return)', v_user);
  end if;
  return coalesce(nullif(v_out,''), 'CLOSED');
end $$;
revoke execute on function public.settle_issue_line(date,bigint,integer,boolean,text,text) from anon, public;
grant execute on function public.settle_issue_line(date,bigint,integer,boolean,text,text) to authenticated;
