-- Phase 2 initial schema: users, bills, items, participants, assignments, summaries.
-- Apply in the Supabase SQL Editor (or `supabase db push`).

-- Profiles mirroring auth.users; kept in sync by trigger.
create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null default '',
  created_at timestamptz not null default now()
);

-- Auto-create a profile row whenever an auth user is created.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.users (id, email, display_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(coalesce(new.email, 'user'), '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  name text not null default '',
  currency text not null default 'MYR',
  tax_cents integer not null default 0,
  service_charge_cents integer not null default 0,
  adjustment_cents integer not null default 0,
  tax_inclusive boolean not null default true,
  total_cents integer not null default 0,
  share_token text unique,
  assignments_version integer not null default 1,
  status text not null default 'unsettled'
    check (status in ('draft', 'unsettled', 'settled')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index bills_owner_id_idx on public.bills (owner_id, created_at desc);
create index bills_expires_at_idx on public.bills (expires_at)
  where expires_at is not null;

create table public.bill_items (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete cascade,
  name text not null default '',
  price_cents integer not null default 0,
  split_all boolean not null default true,
  sort_order integer not null default 0
);

create index bill_items_bill_id_idx on public.bill_items (bill_id, sort_order);

create table public.participants (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete cascade,
  display_name text not null default '',
  user_id uuid references public.users(id) on delete set null,
  is_claimed boolean not null default false,
  sort_order integer not null default 0
);

create index participants_bill_id_idx on public.participants (bill_id, sort_order);

-- One row per (item, participant) pair; written only when split_all = false.
create table public.item_assignments (
  item_id uuid not null references public.bill_items(id) on delete cascade,
  participant_id uuid not null references public.participants(id) on delete cascade,
  primary key (item_id, participant_id)
);

create index item_assignments_participant_idx on public.item_assignments (participant_id);

create table public.summaries (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete cascade,
  snapshot jsonb not null,
  based_on_version integer not null,
  confirmed_at timestamptz not null default now()
);

create index summaries_bill_id_idx on public.summaries (bill_id, confirmed_at desc);

-- Keep updated_at fresh on bill edits.
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger bills_touch_updated_at
  before update on public.bills
  for each row execute function public.touch_updated_at();

-- Row Level Security: users manage their own bills; the server (service role
-- or authenticated owner) enforces the rest at the API layer.
alter table public.users enable row level security;
alter table public.bills enable row level security;
alter table public.bill_items enable row level security;
alter table public.participants enable row level security;
alter table public.item_assignments enable row level security;
alter table public.summaries enable row level security;

create policy "users can read own profile"
  on public.users for select using (auth.uid() = id);
create policy "users can update own profile"
  on public.users for update using (auth.uid() = id);

create policy "owners manage own bills"
  on public.bills for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "owners manage own bill items"
  on public.bill_items for all
  using (
    exists (select 1 from public.bills b where b.id = bill_id and b.owner_id = auth.uid())
  )
  with check (
    exists (select 1 from public.bills b where b.id = bill_id and b.owner_id = auth.uid())
  );

create policy "owners manage own participants"
  on public.participants for all
  using (
    exists (select 1 from public.bills b where b.id = bill_id and b.owner_id = auth.uid())
  )
  with check (
    exists (select 1 from public.bills b where b.id = bill_id and b.owner_id = auth.uid())
  );

create policy "owners manage own item assignments"
  on public.item_assignments for all
  using (
    exists (
      select 1 from public.bill_items i
      join public.bills b on b.id = i.bill_id
      where i.id = item_id and b.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.bill_items i
      join public.bills b on b.id = i.bill_id
      where i.id = item_id and b.owner_id = auth.uid()
    )
  );

create policy "owners manage own summaries"
  on public.summaries for all
  using (
    exists (select 1 from public.bills b where b.id = bill_id and b.owner_id = auth.uid())
  )
  with check (
    exists (select 1 from public.bills b where b.id = bill_id and b.owner_id = auth.uid())
  );
