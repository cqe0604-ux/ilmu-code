-- Trip collaboration: roles, join/claim slots, 6-month trip-bill expiry.
-- Apply in the Supabase SQL Editor (or `supabase db push`).

-- Owner's global edit switch for the trip.
alter table public.trips
  add column if not exists allow_collaboration boolean not null default false;

-- Per-member role; a claimed member may be promoted to collaborator.
alter table public.trip_members
  add column if not exists role text not null default 'viewer';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'trip_members_role_check'
  ) then
    alter table public.trip_members
      add constraint trip_members_role_check check (role in ('viewer', 'collaborator'));
  end if;
end $$;

-- A signed-in user can claim at most one slot per trip.
create unique index if not exists trip_members_trip_user_key
  on public.trip_members (trip_id, user_id)
  where user_id is not null;
