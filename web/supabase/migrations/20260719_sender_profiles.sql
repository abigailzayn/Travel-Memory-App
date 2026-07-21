-- Apply this migration after realtime-unlocks.sql in an existing project. 
-- It stores an optional display name and exposes it only to postcard senders
-- and their named recipients.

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
