-- 20261230190000_kds_qr_payment_order_settlement_and_sweetness.sql
-- Mirrors D1 migration 0004 for Supabase standby parity:
-- 1. Adds 'qr' to public.payment_method enum.
-- 2. Adds public.orders.paid_at timestamp + backfill + index for /admin/revenue.
-- 3. Adds per-order settlement RPC confirm_order_payment(p_order_id, p_method) so KDS
--    pays one ticket at a time without overwriting sibling rounds' payment_method on the same table.
-- 4. Adds modifiers.sort_order and seeds the Sweetness ("Độ Ngọt") modifier group linked per-item.

alter type public.payment_method add value if not exists 'qr';

alter table public.orders
  add column if not exists paid_at timestamptz;

update public.orders
set paid_at = coalesce(paid_at, updated_at, created_at)
where payment_status = 'paid'
  and paid_at is null;

create index if not exists orders_paid_at_idx
  on public.orders (paid_at desc)
  where payment_status = 'paid';

-- Keep confirm_table_payment stamping paid_at too for backwards compatibility.
create or replace function public.confirm_table_payment(p_table_id uuid, p_method public.payment_method)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := public.current_user_role();
  v_updated integer;
begin
  if v_role is null or v_role not in ('staff', 'manager', 'admin') then
    raise exception 'not_authorized';
  end if;

  update public.orders
  set payment_method = p_method,
      payment_status = 'paid',
      paid_at = coalesce(paid_at, now())
  where table_id = p_table_id
    and payment_status = 'pending';

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

revoke all on function public.confirm_table_payment(uuid, public.payment_method) from public;
grant execute on function public.confirm_table_payment(uuid, public.payment_method) to authenticated;

-- Per-order settlement RPC for KDS ("Sẵn sàng" -> QR / Tiền mặt).
-- Updates ONLY the specified order, fires handle_order_paid + complete_order_when_served_and_paid
-- on UPDATE to payment_status = 'paid', and closes the table session once no active orders remain.
create or replace function public.confirm_order_payment(p_order_id uuid, p_method public.payment_method)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := public.current_user_role();
  v_updated integer;
  v_table_id uuid;
begin
  if v_role is null or v_role not in ('staff', 'manager', 'admin') then
    raise exception 'not_authorized';
  end if;

  update public.orders
  set payment_method = p_method,
      payment_status = 'paid',
      paid_at = coalesce(paid_at, now())
  where id = p_order_id
    and payment_status = 'pending'
  returning table_id into v_table_id;

  get diagnostics v_updated = row_count;

  -- Close the active table session once every order on that table is settled/completed.
  if v_updated > 0 and v_table_id is not null then
    update public.table_sessions
    set status = 'closed',
        ended_at = coalesce(ended_at, now())
    where table_id = v_table_id
      and status = 'active'
      and not exists (
        select 1 from public.orders
        where table_id = v_table_id
          and status not in ('completed', 'cancelled')
      );
  end if;

  return v_updated;
end;
$$;

revoke all on function public.confirm_order_payment(uuid, public.payment_method) from public;
grant execute on function public.confirm_order_payment(uuid, public.payment_method) to authenticated;

-- Consolidate multiple served unpaid rounds from the same table into a single
-- primary order and settle it with one payment method (for merged bill + revenue).
create or replace function public.confirm_consolidated_order_payment(
  p_order_ids uuid[],
  p_method public.payment_method
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := public.current_user_role();
  v_primary_id uuid;
  v_table_id uuid;
  v_distinct_tables integer;
  v_secondary_ids uuid[];
  v_subtotal integer;
  v_discount integer;
  v_tax integer;
  v_total integer;
begin
  if v_role is null or v_role not in ('staff', 'manager', 'admin') then
    raise exception 'not_authorized';
  end if;

  if p_order_ids is null or array_length(p_order_ids, 1) is null then
    raise exception 'invalid_order_ids';
  end if;

  select
    (array_agg(id order by created_at asc))[1],
    min(table_id::text)::uuid,
    count(distinct table_id),
    coalesce(sum(subtotal), 0),
    coalesce(sum(discount_amount), 0),
    coalesce(sum(tax_amount), 0),
    coalesce(sum(total), 0)
  into v_primary_id, v_table_id, v_distinct_tables, v_subtotal, v_discount, v_tax, v_total
  from public.orders
  where id = any(p_order_ids)
    and payment_status = 'pending';

  if v_primary_id is null then
    return p_order_ids[1];
  end if;

  select array_agg(id)
  into v_secondary_ids
  from public.orders
  where id = any(p_order_ids)
    and payment_status = 'pending'
    and id <> v_primary_id;

  if v_secondary_ids is not null and array_length(v_secondary_ids, 1) > 0 then
    if v_table_id is null or v_distinct_tables <> 1 then
      raise exception 'cross_table_merge';
    end if;

    update public.order_items
    set order_id = v_primary_id
    where order_id = any(v_secondary_ids);

    update public.table_round_submissions
    set order_id = v_primary_id
    where order_id = any(v_secondary_ids);

    update public.orders
    set subtotal = v_subtotal,
        discount_amount = v_discount,
        tax_amount = v_tax,
        total = v_total
    where id = v_primary_id;

    delete from public.orders
    where id = any(v_secondary_ids);
  end if;

  perform public.confirm_order_payment(v_primary_id, p_method);
  return v_primary_id;
end;
$$;

revoke all on function public.confirm_consolidated_order_payment(uuid[], public.payment_method) from public;
grant execute on function public.confirm_consolidated_order_payment(uuid[], public.payment_method) to authenticated;

-- Deterministic option ordering + Sweetness ("Độ Ngọt") modifier group.
alter table public.modifiers
  add column if not exists sort_order integer not null default 0;

insert into public.modifier_groups (id, name_vi, name_en, is_required, max_selections) values
  ('d0c1a000-0000-4000-8000-000000000001', 'Độ Ngọt', 'Sweetness', false, 1)
on conflict (id) do nothing;

insert into public.modifiers (id, modifier_group_id, name_vi, name_en, price_delta, sort_order) values
  ('d0c1a001-0000-4000-8000-000000000001', 'd0c1a000-0000-4000-8000-000000000001', '100% Đường', '100% Sugar', 0, 0),
  ('d0c1a001-0000-4000-8000-000000000002', 'd0c1a000-0000-4000-8000-000000000001', '70% Đường (Ít ngọt)', '70% Sugar (Less Sweet)', 0, 1),
  ('d0c1a001-0000-4000-8000-000000000003', 'd0c1a000-0000-4000-8000-000000000001', '50% Đường (Nửa đường)', '50% Sugar (Half Sugar)', 0, 2),
  ('d0c1a001-0000-4000-8000-000000000004', 'd0c1a000-0000-4000-8000-000000000001', '30% Đường (Rất ít đường)', '30% Sugar (Light Sugar)', 0, 3),
  ('d0c1a001-0000-4000-8000-000000000005', 'd0c1a000-0000-4000-8000-000000000001', '0% Đường (Không đường)', '0% Sugar (No Sugar)', 0, 4)
on conflict (id) do update set
  name_vi = excluded.name_vi,
  name_en = excluded.name_en,
  price_delta = excluded.price_delta,
  sort_order = excluded.sort_order;

insert into public.menu_item_modifier_groups (menu_item_id, modifier_group_id)
select mi.id, 'd0c1a000-0000-4000-8000-000000000001'::uuid
from public.menu_items mi
where mi.id in (
  '8ebf4865-fe08-4ce5-a04f-9f5804393a55'::uuid,
  '3929b81c-d4c9-42ef-9a76-b6e201712f23'::uuid,
  '2125b8be-1b27-45dd-9c2f-55662195a1ea'::uuid,
  '145d4b16-2ab6-4d93-856e-3ffb3f268025'::uuid,
  '55e969aa-4fca-471d-9eec-ae9e4e511240'::uuid,
  'b1000001-0000-4000-8000-000000000006'::uuid,
  'b1000001-0000-4000-8000-000000000007'::uuid,
  'b1000001-0000-4000-8000-000000000008'::uuid,
  '765a8e06-8a02-4170-993c-65fbcbebf899'::uuid,
  '0efa7eed-c1f3-408e-bd79-b415a3e81531'::uuid,
  'b1000001-0000-4000-8000-000000000011'::uuid,
  'b1000001-0000-4000-8000-000000000012'::uuid,
  'b1000001-0000-4000-8000-000000000013'::uuid,
  'b1000001-0000-4000-8000-000000000014'::uuid,
  'b1000001-0000-4000-8000-000000000018'::uuid,
  'b1000001-0000-4000-8000-000000000020'::uuid,
  'b1000001-0000-4000-8000-000000000021'::uuid,
  'b1000001-0000-4000-8000-000000000022'::uuid,
  'b1000001-0000-4000-8000-000000000023'::uuid,
  '6dd6dac7-49e1-48d0-b643-a4d68850b093'::uuid,
  'b1000001-0000-4000-8000-000000000025'::uuid,
  'b1000001-0000-4000-8000-000000000026'::uuid,
  'b1000001-0000-4000-8000-000000000027'::uuid
)
on conflict (menu_item_id, modifier_group_id) do nothing;
