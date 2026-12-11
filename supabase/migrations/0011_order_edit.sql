-- Editing an order after it was placed (portions, place, notes), by the customer (before the cutoff) or by the cook.
-- Everything happens in ONE transaction that takes the same cycle lock as create_order_atomic, so an edit and a new
-- order can never both take the last portions, and a failed edit changes nothing.

alter table orders add column version int not null default 0;   -- bumped by every edit; a stale form is rejected
alter table orders add column edited_at timestamptz;

-- What an order looked like before and after each edit (disputes: "I only ordered 2").
create table order_edits (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  actor text not null check (actor in ('customer', 'admin')),
  before jsonb not null,
  after jsonb not null,
  created_at timestamptz not null default now()
);
create index order_edits_order_idx on order_edits (order_id);
alter table order_edits enable row level security;

/*
 p_actor            'customer' | 'admin'
 p_expected_version the order's version the form was built from (stale → errStale)
 p_fields           optional keys: office_id, delivery_note, notes (a key that is absent is left unchanged)
 p_lines            [{item_id, qty, unit_price}, ...]  the complete new list (prices decided by the app)
 Result: {ok:true,total,version} or {ok:false, code, left?}
 Codes: errNotFound errStale errLocked errPaid errPayPending errItems errLandmark errCapacity
*/
create or replace function update_order_atomic(
  p_order uuid,
  p_actor text,
  p_expected_version int,
  p_fields jsonb,
  p_lines jsonb
) returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_cycle_id uuid;
  v_cycle cycles%rowtype;
  v_o orders%rowtype;
  v_old_qty int;
  v_new_qty int;
  v_others int;
  v_total int;
  v_office uuid;
  v_note text;
  v_notes text;
  v_before jsonb;
begin
  if p_actor not in ('customer', 'admin') then
    raise exception 'update_order_atomic: bad actor %', p_actor;
  end if;
  if p_fields is null then p_fields := '{}'::jsonb; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    return jsonb_build_object('ok', false, 'code', 'errItems');
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where coalesce((l->>'qty')::int, 0) < 1) then
    return jsonb_build_object('ok', false, 'code', 'errItems');
  end if;

  -- same lock order as create_order_atomic (cycle first), then the order itself
  select cycle_id into v_cycle_id from orders where id = p_order;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'errNotFound');
  end if;
  select * into v_cycle from cycles where id = v_cycle_id for update;
  select * into v_o from orders where id = p_order for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'errNotFound');
  end if;

  if v_o.version <> p_expected_version then
    return jsonb_build_object('ok', false, 'code', 'errStale');
  end if;
  if v_o.status not in ('confirmed', 'late_request') then
    return jsonb_build_object('ok', false, 'code', 'errLocked');
  end if;
  if p_actor = 'customer' and (v_o.status <> 'confirmed' or now() >= v_cycle.closes_at) then
    return jsonb_build_object('ok', false, 'code', 'errLocked');
  end if;
  -- Money: a customer may only change an order nobody has started paying; the cook must un-mark "paid" first.
  if v_o.payment_status = 'paid' or (p_actor = 'customer' and v_o.payment_status <> 'unpaid') then
    return jsonb_build_object('ok', false, 'code', 'errPaid');
  end if;
  -- A phone payment in flight is for the CURRENT total: changing it would make a successful payment fail the amount check.
  if exists (select 1 from payments where order_id = p_order and status = 'pending') then
    return jsonb_build_object('ok', false, 'code', 'errPayPending');
  end if;

  select coalesce(sum(qty), 0) into v_old_qty from order_lines where order_id = p_order;
  select coalesce(sum((l->>'qty')::int), 0) into v_new_qty from jsonb_array_elements(p_lines) l;

  -- Capacity (customers only; the cook may overbook, as when she adds orders by hand). Fewer portions always fits.
  if p_actor = 'customer' and v_o.status = 'confirmed' and v_new_qty > v_old_qty then
    select coalesce(sum(ol.qty), 0) into v_others
      from order_lines ol join orders o on o.id = ol.order_id
      where o.cycle_id = v_cycle_id and o.status in ('confirmed', 'delivered') and o.id <> p_order;
    if v_others + v_new_qty > v_cycle.capacity then
      return jsonb_build_object('ok', false, 'code', 'errCapacity',
        'left', greatest(v_cycle.capacity - v_others - v_old_qty, 0));
    end if;
  end if;

  -- Fields. Home deliveries keep office_id empty; their note is the landmark and must stay meaningful.
  v_office := case
    when v_o.delivery_type = 'home' then v_o.office_id
    when p_fields ? 'office_id' then nullif(p_fields->>'office_id', '')::uuid
    else v_o.office_id end;
  v_note := case when p_fields ? 'delivery_note' then nullif(p_fields->>'delivery_note', '') else v_o.delivery_note end;
  v_notes := case when p_fields ? 'notes' then nullif(p_fields->>'notes', '') else v_o.notes end;
  if v_o.delivery_type = 'home' and length(coalesce(v_note, '')) < 3 then
    return jsonb_build_object('ok', false, 'code', 'errLandmark');
  end if;
  if v_o.delivery_type <> 'home' and v_office is null then
    return jsonb_build_object('ok', false, 'code', 'errGeneric');
  end if;

  select coalesce(sum((l->>'qty')::int * (l->>'unit_price')::int), 0) into v_total from jsonb_array_elements(p_lines) l;

  v_before := jsonb_build_object(
    'total', v_o.total, 'office_id', v_o.office_id, 'delivery_note', v_o.delivery_note, 'notes', v_o.notes,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('item_id', item_id, 'qty', qty, 'unit_price', unit_price)), '[]'::jsonb)
              from order_lines where order_id = p_order));

  delete from order_lines where order_id = p_order;
  insert into order_lines (order_id, item_id, qty, unit_price)
  select p_order, (l->>'item_id')::uuid, (l->>'qty')::int, (l->>'unit_price')::int
  from jsonb_array_elements(p_lines) l;

  update orders
     set total = v_total, office_id = v_office, delivery_note = v_note, notes = v_notes,
         version = version + 1, edited_at = now()
   where id = p_order;

  insert into order_edits (order_id, actor, before, after)
  values (p_order, p_actor, v_before, jsonb_build_object(
    'total', v_total, 'office_id', v_office, 'delivery_note', v_note, 'notes', v_notes,
    'lines', (select jsonb_agg(jsonb_build_object('item_id', (l->>'item_id')::uuid, 'qty', (l->>'qty')::int, 'unit_price', (l->>'unit_price')::int))
              from jsonb_array_elements(p_lines) l)));

  return jsonb_build_object('ok', true, 'total', v_total, 'version', v_o.version + 1);
end;
$$;

-- Only the server (service role) may call it. (On plain Postgres these roles don't exist, hence the guards.)
revoke all on function update_order_atomic(uuid, text, int, jsonb, jsonb) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function update_order_atomic(uuid, text, int, jsonb, jsonb) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function update_order_atomic(uuid, text, int, jsonb, jsonb) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function update_order_atomic(uuid, text, int, jsonb, jsonb) to service_role;
  end if;
end;
$$;
