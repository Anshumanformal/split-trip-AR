-- Run once in Supabase: Dashboard > SQL Editor > New query > paste > Run.
-- Safe to re-run.

-- ======================= Tables =======================

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 60),
  share_token text not null unique default replace(gen_random_uuid()::text, '-', '')
    check (char_length(share_token) >= 32),
  link_enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 40),
  created_at timestamptz not null default now()
);
create unique index if not exists people_trip_name_uniq on public.people (trip_id, lower(trim(name)));

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips on delete cascade,
  description text not null check (char_length(trim(description)) between 1 and 80),
  amount numeric(12, 2) not null check (amount > 0),
  paid_by uuid not null references public.people on delete cascade,
  expense_date date not null check (expense_date between '2000-01-01' and '2100-12-31'),
  split_among uuid[] not null,
  shares jsonb, -- null = equal split; otherwise { "<person_id>": amount, ... }
  added_via text not null default 'owner' check (added_via in ('owner', 'link')),
  created_at timestamptz not null default now()
);
create index if not exists expenses_trip_idx on public.expenses (trip_id, expense_date);

-- Validates every expense, whether added by the owner or through a share link.
create or replace function public.validate_expense()
returns trigger language plpgsql set search_path = public as $$
declare
  v_found int;
  v_sum numeric;
begin
  if not exists (select 1 from people where id = new.paid_by and trip_id = new.trip_id) then
    raise exception 'The payer is not part of this trip';
  end if;

  new.split_among := array(select distinct x from unnest(new.split_among) x);
  if cardinality(new.split_among) = 0 then
    raise exception 'Select at least one person to split with';
  end if;
  select count(*) into v_found from people where trip_id = new.trip_id and id = any(new.split_among);
  if v_found <> cardinality(new.split_among) then
    raise exception 'The split includes people who are not part of this trip';
  end if;

  if new.shares is not null then
    if jsonb_typeof(new.shares) <> 'object'
       or (select count(*) from jsonb_each(new.shares)) <> cardinality(new.split_among)
       or exists (
         select 1 from jsonb_each(new.shares) e
         where jsonb_typeof(e.value) <> 'number'
            or not (e.key::uuid = any(new.split_among))
            or (e.value #>> '{}')::numeric <= 0
            or round((e.value #>> '{}')::numeric, 2) <> (e.value #>> '{}')::numeric)
    then
      raise exception 'Invalid split amounts';
    end if;
    select sum((value #>> '{}')::numeric) into v_sum from jsonb_each(new.shares);
    if v_sum <> new.amount then
      raise exception 'Split amounts (%) must add up to the total (%)', v_sum, new.amount;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists expenses_validate on public.expenses;
create trigger expenses_validate before insert or update on public.expenses
  for each row execute function public.validate_expense();

-- ======================= Row Level Security (owner access) =======================
-- Signed-in owners manage their own trips directly. Link users never touch tables
-- directly: they only use the token-checked functions below.

-- Owners use the tables directly; link users (anon) only use the functions below.
revoke all on public.trips, public.people, public.expenses from anon;
grant select, insert, update, delete on public.trips, public.people, public.expenses to authenticated;

alter table public.trips enable row level security;
alter table public.people enable row level security;
alter table public.expenses enable row level security;

drop policy if exists "owner trips" on public.trips;
create policy "owner trips" on public.trips for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists "owner people" on public.people;
create policy "owner people" on public.people for all to authenticated
  using (exists (select 1 from public.trips t where t.id = trip_id and t.owner_id = auth.uid()))
  with check (exists (select 1 from public.trips t where t.id = trip_id and t.owner_id = auth.uid()));

drop policy if exists "owner expenses" on public.expenses;
create policy "owner expenses" on public.expenses for all to authenticated
  using (exists (select 1 from public.trips t where t.id = trip_id and t.owner_id = auth.uid()))
  with check (exists (select 1 from public.trips t where t.id = trip_id and t.owner_id = auth.uid()));

-- ======================= Public share-link functions =======================

create or replace function public.trip_id_for_token(p_token text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from trips where share_token = p_token and link_enabled;
  if v_id is null then
    raise exception 'This trip link is invalid or has been disabled by the owner';
  end if;
  return v_id;
end;
$$;

create or replace function public.trip_by_token(p_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare v_id uuid := trip_id_for_token(p_token);
begin
  return json_build_object(
    'trip', (select json_build_object('id', t.id, 'name', t.name) from trips t where t.id = v_id),
    'people', coalesce((select json_agg(json_build_object('id', p.id, 'name', p.name) order by p.created_at)
                        from people p where p.trip_id = v_id), '[]'::json),
    'expenses', coalesce((select json_agg(json_build_object(
                            'id', e.id, 'description', e.description, 'amount', e.amount,
                            'paid_by', e.paid_by, 'expense_date', e.expense_date,
                            'split_among', e.split_among, 'shares', e.shares,
                            'added_via', e.added_via, 'created_at', e.created_at) order by e.created_at)
                          from expenses e where e.trip_id = v_id), '[]'::json));
end;
$$;

create or replace function public.trip_add_person(p_token text, p_name text)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := trip_id_for_token(p_token);
  r people;
begin
  if (select count(*) from people where trip_id = v_id) >= 50 then
    raise exception 'This trip already has the maximum of 50 people';
  end if;
  insert into people (trip_id, name) values (v_id, trim(p_name)) returning * into r;
  return json_build_object('id', r.id, 'name', r.name);
exception when unique_violation then
  raise exception '"%" is already in this trip', trim(p_name);
end;
$$;

create or replace function public.trip_add_expense(
  p_token text, p_description text, p_amount numeric, p_paid_by uuid,
  p_date date, p_split_among uuid[], p_shares jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := trip_id_for_token(p_token);
  r expenses;
begin
  if (select count(*) from expenses where trip_id = v_id) >= 2000 then
    raise exception 'This trip has reached the maximum of 2000 expenses';
  end if;
  insert into expenses (trip_id, description, amount, paid_by, expense_date, split_among, shares, added_via)
  values (v_id, trim(p_description), p_amount, p_paid_by, p_date, p_split_among, p_shares, 'link')
  returning * into r;
  return to_json(r);
end;
$$;

revoke all on function public.trip_id_for_token(text) from public, anon, authenticated;
revoke all on function public.trip_by_token(text), public.trip_add_person(text, text),
  public.trip_add_expense(text, text, numeric, uuid, date, uuid[], jsonb) from public;
grant execute on function public.trip_by_token(text), public.trip_add_person(text, text),
  public.trip_add_expense(text, text, numeric, uuid, date, uuid[], jsonb) to anon, authenticated;
