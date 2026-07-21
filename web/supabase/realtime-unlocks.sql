-- Wish You Were: server unlock events + Supabase Realtime
-- Run this file ONCE in Supabase Dashboard -> SQL Editor -> New query.
-- It preserves the current date-based unlock criteria; it records the result
-- as a server-side status so an UPDATE event can be sent to open browsers.

alter table public.postcards
  add column if not exists recipient_id uuid references auth.users(id) on delete set null,
  add column if not exists status text not null default 'locked'
    check (status in ('locked', 'unlocked')),
  add column if not exists unlocked_at timestamptz;

create index if not exists postcards_recipient_id_idx on public.postcards(recipient_id);
create index if not exists postcards_due_unlock_idx
  on public.postcards(status, unlock_at)
  where status = 'locked';

-- Resolve the demo recipient's account from their chosen email. Cards can still
-- be saved before an account exists; they simply cannot have a live subscription
-- until that recipient signs up.
create or replace function public.set_postcard_recipient_id()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  select id into new.recipient_id
  from auth.users
  where lower(email) = lower(new.recipient_email)
  limit 1;

  return new;
end;
$$;

drop trigger if exists postcards_set_recipient_id on public.postcards;
create trigger postcards_set_recipient_id
before insert or update of recipient_email on public.postcards
for each row execute function public.set_postcard_recipient_id();

update public.postcards postcard
set recipient_id = auth_user.id
from auth.users auth_user
where postcard.recipient_id is null
  and lower(postcard.recipient_email) = lower(auth_user.email);

-- Keep already-due date cards eligible after the migration. Location-only
-- cards remain dependent on the existing location check in the app.
update public.postcards
set status = 'unlocked', unlocked_at = coalesce(unlocked_at, now())
where status = 'locked'
  and unlock_rule in ('date', 'both')
  and unlock_at <= now();

-- Server-authoritative evaluator. It unlocks only date-based eligibility and
-- retains ordered daily quest postcards by waiting for earlier days first.
create or replace function public.unlock_due_postcards()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  unlocked_count integer;
begin
  with unlocked as (
    update public.postcards postcard
    set status = 'unlocked', unlocked_at = now()
    where postcard.status = 'locked'
      and postcard.unlock_rule in ('date', 'both')
      and postcard.unlock_at <= now()
      and not exists (
        select 1
        from public.postcards earlier_card
        where earlier_card.adventure_id = postcard.adventure_id
          and earlier_card.adventure_day < postcard.adventure_day
          and earlier_card.status <> 'unlocked'
      )
    returning postcard.id
  )
  select count(*) into unlocked_count from unlocked;

  return unlocked_count;
end;
$$;

revoke all on function public.unlock_due_postcards() from public, anon, authenticated;

-- Replace the computed date check with the status written by the server job.
-- The existing client-side location verification still applies to location and
-- date-plus-location postcards after this date eligibility is recorded.
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 80),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
drop policy if exists "profiles are visible to owners and postcard recipients" on public.profiles;
create policy "profiles are visible to owners and postcard recipients"
on public.profiles for select to authenticated
using (
  user_id = auth.uid()
  or exists (
    select 1 from public.postcards
    where postcards.sender_id = profiles.user_id
      and (postcards.recipient_id = auth.uid()
        or (postcards.recipient_id is null and lower(postcards.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))))
  )
);
drop policy if exists "users manage their own profile" on public.profiles;
create policy "users manage their own profile"
on public.profiles for all to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop function if exists public.get_my_postcards();
create function public.get_my_postcards()
returns table (
  id uuid,
  created_at timestamptz,
  recipient_name text,
  sender_name text,
  title text,
  message text,
  location text,
  font_family text,
  font_size text,
  target_latitude double precision,
  target_longitude double precision,
  unlock_rule text,
  target_radius_meters integer,
  adventure_id uuid,
  adventure_title text,
  adventure_day integer,
  image_path text,
  unlock_at timestamptz,
  is_unlocked boolean,
  is_recipient boolean,
  is_pinned boolean,
  is_hidden boolean
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    postcard.id,
    postcard.created_at,
    postcard.recipient_name,
    sender_profile.display_name as sender_name,
    postcard.title,
    postcard.message,
    postcard.location,
    postcard.font_family,
    postcard.font_size,
    postcard.target_latitude,
    postcard.target_longitude,
    postcard.unlock_rule,
    postcard.target_radius_meters,
    postcard.adventure_id,
    adventure.title as adventure_title,
    postcard.adventure_day,
    postcard.image_path,
    postcard.unlock_at,
    case when postcard.unlock_rule = 'location' then false else postcard.status = 'unlocked' end as is_unlocked,
    (postcard.recipient_id = auth.uid()
      or (postcard.recipient_id is null and lower(postcard.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', '')))) as is_recipient,
    coalesce(preference.is_pinned, false) as is_pinned,
    coalesce(preference.is_hidden, false) as is_hidden
  from public.postcards postcard
  left join public.profiles sender_profile on sender_profile.user_id = postcard.sender_id
  left join public.adventures adventure on adventure.id = postcard.adventure_id
  left join public.postcard_preferences preference
    on preference.postcard_id = postcard.id and preference.owner_id = auth.uid()
  where postcard.sender_id = auth.uid()
     or postcard.recipient_id = auth.uid()
     or (postcard.recipient_id is null and lower(postcard.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', '')))
  order by postcard.created_at desc;
$$;
grant execute on function public.get_my_postcards() to authenticated;

-- The recipient's existing SELECT policy is also the Realtime authorisation
-- boundary. The client filter below is an additional efficiency measure.
drop policy if exists "postcards are visible to sender or recipient" on public.postcards;
create policy "postcards are visible to sender or recipient"
on public.postcards for select to authenticated
using (
  sender_id = auth.uid()
  or recipient_id = auth.uid()
  or (recipient_id is null and lower(recipient_email) = lower(coalesce(auth.jwt() ->> 'email', '')))
);

alter table public.postcards replica identity full;

-- Add the table to Supabase Realtime's publication. This is the SQL equivalent
-- of enabling the table in Database -> Replication/Publication in the dashboard.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'postcards'
  ) then
    alter publication supabase_realtime add table public.postcards;
  end if;
end;
$$;

-- A managed Postgres scheduler writes the status every 10 seconds. This is what
-- produces the UPDATE event; Realtime itself never decides eligibility.
create extension if not exists pg_cron with schema cron;
select cron.schedule(
  'unlock-due-postcards-every-10-seconds',
  '10 seconds',
  'select public.unlock_due_postcards();'
)
where not exists (
  select 1 from cron.job where jobname = 'unlock-due-postcards-every-10-seconds'
);

notify pgrst, 'reload schema';
