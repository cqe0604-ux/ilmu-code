-- Phase 4 trip mode: trips grouping bills, trip member roster, per-bill payer.
-- Apply in the Supabase SQL Editor (or `supabase db push`).

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  name text not null default '',
  -- Currency all balances settle into at trip end.
  base_currency text not null default 'MYR',
  status text not null default 'active' check (status in ('active', 'settled')),
  -- Map of currency -> manual exchange rate to base, written at settlement.
  settled_rates jsonb,
  -- Capability token for the read-only shared trip view (null = not shared).
  share_token text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index trips_owner_id_idx on public.trips (owner_id, created_at desc);

create table public.trip_members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  display_name text not null default '',
  -- Optional link to a signed-in user (future auto-claim support).
  user_id uuid references public.users(id) on delete set null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (trip_id, display_name)
);

create index trip_members_trip_id_idx on public.trip_members (trip_id, sort_order);

alter table public.bills
  add column trip_id uuid references public.trips(id) on delete cascade,
  add column payer_member_id uuid references public.trip_members(id) on delete set null;

create index bills_trip_id_idx on public.bills (trip_id, created_at desc);

-- Trip bills anchor their participants to the trip roster for identity.
alter table public.participants
  add column trip_member_id uuid references public.trip_members(id) on delete set null;

create trigger trips_touch_updated_at
  before update on public.trips
  for each row execute function public.touch_updated_at();

-- Row Level Security: same owner-scoped pattern as the phase 1 tables.
alter table public.trips enable row level security;
alter table public.trip_members enable row level security;

create policy "owners manage own trips"
  on public.trips for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "owners manage own trip members"
  on public.trip_members for all
  using (
    exists (select 1 from public.trips t where t.id = trip_id and t.owner_id = auth.uid())
  )
  with check (
    exists (select 1 from public.trips t where t.id = trip_id and t.owner_id = auth.uid())
  );
