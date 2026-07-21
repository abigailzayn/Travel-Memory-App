-- Wish You Were: weekend MVP schema
-- Run this once in Supabase Dashboard -> SQL Editor -> New query.

create extension if not exists pgcrypto;

create table if not exists public.postcards (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  sender_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  recipient_email text not null check (char_length(recipient_email) <= 320),
  recipient_name text not null default 'Child' check (char_length(recipient_name) between 1 and 80),
  title text not null check (char_length(title) between 1 and 70),
  message text not null check (char_length(message) between 1 and 500),
  location text not null check (char_length(location) between 1 and 70),
  target_latitude double precision,
  target_longitude double precision,
  font_family text not null default 'classic' check (font_family in ('classic', 'typewriter', 'handwritten')),
  font_size text not null default 'medium' check (font_size in ('small', 'medium', 'large')),
  image_path text,
  unlock_at timestamptz,
  unlock_rule text not null default 'date' check (unlock_rule in ('date', 'location', 'both')),
  target_radius_meters integer not null default 15000 check (target_radius_meters between 100 and 50000),
  constraint postcard_image_path_length check (image_path is null or char_length(image_path) <= 500)
);

alter table public.postcards
  add column if not exists font_family text not null default 'classic'
    check (font_family in ('classic', 'typewriter', 'handwritten')),
  add column if not exists font_size text not null default 'medium'
    check (font_size in ('small', 'medium', 'large'));

alter table public.postcards
  add column if not exists target_latitude double precision,
  add column if not exists target_longitude double precision;

alter table public.postcards drop constraint if exists postcards_valid_location_pin;
alter table public.postcards add constraint postcards_valid_location_pin check (
  (target_latitude is null and target_longitude is null)
  or (
    target_latitude between -90 and 90
    and target_longitude between -180 and 180
  )
);

alter table public.postcards alter column unlock_at drop not null;
alter table public.postcards
  add column if not exists unlock_rule text not null default 'date' check (unlock_rule in ('date', 'location', 'both')),
  add column if not exists target_radius_meters integer not null default 15000 check (target_radius_meters between 100 and 50000);

alter table public.postcards drop constraint if exists postcards_unlock_conditions;
alter table public.postcards add constraint postcards_unlock_conditions check (
  (unlock_rule = 'date' and unlock_at is not null)
  or (unlock_rule = 'location' and target_latitude is not null and target_longitude is not null)
  or (unlock_rule = 'both' and unlock_at is not null and target_latitude is not null and target_longitude is not null)
);

create index if not exists postcards_sender_id_idx on public.postcards(sender_id);
create index if not exists postcards_recipient_email_idx on public.postcards(lower(recipient_email));

create table if not exists public.postcard_preferences (
  postcard_id uuid not null references public.postcards(id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  is_pinned boolean not null default false,
  is_hidden boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (postcard_id, owner_id)
);

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 80),
  updated_at timestamptz not null default now()
);

create table if not exists public.adventures (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  sender_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  recipient_email text not null check (char_length(recipient_email) <= 320),
  recipient_name text not null check (char_length(recipient_name) between 1 and 80),
  title text not null check (char_length(title) between 1 and 80),
  destination text not null check (char_length(destination) between 1 and 100),
  destination_timezone text not null check (char_length(destination_timezone) between 1 and 100),
  start_date date not null,
  day_count integer not null check (day_count between 5 and 7),
  mission_context text not null default '' check (char_length(mission_context) <= 500)
);

-- A Secret Mission is deliberately a five to seven day experience.
alter table public.adventures drop constraint if exists adventures_day_count_check;
alter table public.adventures add constraint adventures_day_count_check check (day_count between 5 and 7) not valid;

alter table public.postcards
  add column if not exists adventure_id uuid references public.adventures(id) on delete cascade,
  add column if not exists adventure_day integer check (adventure_day between 1 and 7);

alter table public.postcards drop constraint if exists postcards_adventure_day_required;
alter table public.postcards add constraint postcards_adventure_day_required
  check ((adventure_id is null and adventure_day is null) or (adventure_id is not null and adventure_day is not null));

create index if not exists postcards_adventure_id_idx on public.postcards(adventure_id, adventure_day);

-- This function is the recipient's source of truth for eligibility. `now()` is
-- evaluated by Postgres, so changing a device clock does not open a postcard.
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
    p.id,
    p.created_at,
    p.recipient_name,
    sender_profile.display_name as sender_name,
    p.title,
    p.message,
    p.location,
    p.font_family,
    p.font_size,
    p.target_latitude,
    p.target_longitude,
    p.unlock_rule,
    p.target_radius_meters,
    p.adventure_id,
    a.title as adventure_title,
    p.adventure_day,
    p.image_path,
    p.unlock_at,
    (
      (p.unlock_rule = 'location' or p.unlock_at <= now())
      and not exists (
        select 1 from public.postcards earlier_card
        where earlier_card.adventure_id = p.adventure_id
          and earlier_card.adventure_day < p.adventure_day
          and earlier_card.unlock_at > now()
      )
    ) as is_unlocked,
    lower(p.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', '')) as is_recipient,
    coalesce(pref.is_pinned, false) as is_pinned,
    coalesce(pref.is_hidden, false) as is_hidden
  from public.postcards p
  left join public.profiles sender_profile on sender_profile.user_id = p.sender_id
  left join public.adventures a on a.id = p.adventure_id
  left join public.postcard_preferences pref
    on pref.postcard_id = p.id and pref.owner_id = auth.uid()
  where p.sender_id = auth.uid()
     or lower(p.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  order by p.created_at desc;
$$;

grant execute on function public.get_my_postcards() to authenticated;

drop function if exists public.create_adventure(text, text, text, text, text, date, text, text, jsonb);
drop function if exists public.create_adventure(text, text, text, text, text, date, text, jsonb);
drop function if exists public.create_adventure(text, text, text, text, date, text, jsonb);

create or replace function public.create_adventure(
  p_recipient_email text,
  p_recipient_name text,
  p_title text,
  p_destination_timezone text,
  p_start_date date,
  p_cover_image_path text,
  p_cards jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  new_adventure_id uuid;
  card jsonb;
  card_number integer := 0;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to create an adventure.';
  end if;
  if jsonb_typeof(p_cards) <> 'array' or jsonb_array_length(p_cards) not between 5 and 7 then
    raise exception 'A quest must contain between 5 and 7 postcards.';
  end if;

  insert into public.adventures (
    sender_id, recipient_email, recipient_name, title, destination,
    destination_timezone, start_date, day_count, mission_context
  ) values (
    auth.uid(), lower(trim(p_recipient_email)), trim(p_recipient_name), trim(p_title), 'Secret mission',
    trim(p_destination_timezone), p_start_date, jsonb_array_length(p_cards), ''
  ) returning id into new_adventure_id;

  for card in select value from jsonb_array_elements(p_cards)
  loop
    card_number := card_number + 1;
    if coalesce(char_length(trim(card ->> 'title')), 0) = 0 or coalesce(char_length(trim(card ->> 'message')), 0) = 0 then
      raise exception 'Each day needs a title and message.';
    end if;
    if char_length(card ->> 'message') > 370 then
      raise exception 'Each mission message must be 370 characters or fewer.';
    end if;
    insert into public.postcards (
      sender_id, recipient_email, recipient_name, title, message, location,
      font_family, font_size, image_path, unlock_at, adventure_id, adventure_day
    ) values (
      auth.uid(), lower(trim(p_recipient_email)), trim(p_recipient_name),
      trim(card ->> 'title'), trim(card ->> 'message'), 'Secret mission',
      'typewriter', 'medium', nullif(trim(p_cover_image_path), ''),
      ((p_start_date + (card_number - 1))::timestamp + time '09:00') at time zone trim(p_destination_timezone),
      new_adventure_id, card_number
    );
  end loop;
  return new_adventure_id;
end;
$$;

grant execute on function public.create_adventure(text, text, text, text, date, text, jsonb) to authenticated;

alter table public.postcards enable row level security;
alter table public.postcard_preferences enable row level security;
alter table public.adventures enable row level security;
alter table public.profiles enable row level security;

drop policy if exists "profiles are visible to owners and postcard recipients" on public.profiles;
create policy "profiles are visible to owners and postcard recipients"
on public.profiles for select to authenticated
using (
  user_id = auth.uid()
  or exists (
    select 1 from public.postcards
    where postcards.sender_id = profiles.user_id
      and lower(postcards.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
);

drop policy if exists "users manage their own profile" on public.profiles;
create policy "users manage their own profile"
on public.profiles for all to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop policy if exists "adventures are visible to sender or recipient" on public.adventures;
create policy "adventures are visible to sender or recipient"
on public.adventures for select to authenticated
using (
  sender_id = auth.uid()
  or lower(recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
);

drop policy if exists "authenticated senders can create adventures" on public.adventures;
create policy "authenticated senders can create adventures"
on public.adventures for insert to authenticated
with check (sender_id = auth.uid());

drop policy if exists "senders can edit their adventures" on public.adventures;
create policy "senders can edit their adventures"
on public.adventures for update to authenticated
using (sender_id = auth.uid())
with check (sender_id = auth.uid());

drop policy if exists "senders can remove their adventures" on public.adventures;
create policy "senders can remove their adventures"
on public.adventures for delete to authenticated
using (sender_id = auth.uid());

drop policy if exists "postcards are visible to sender or recipient" on public.postcards;
create policy "postcards are visible to sender or recipient"
on public.postcards for select to authenticated
using (
  sender_id = auth.uid()
  or lower(recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
);

drop policy if exists "authenticated senders can create postcards" on public.postcards;
create policy "authenticated senders can create postcards"
on public.postcards for insert to authenticated
with check (sender_id = auth.uid());

drop policy if exists "senders can edit their postcards" on public.postcards;
create policy "senders can edit their postcards"
on public.postcards for update to authenticated
using (sender_id = auth.uid())
with check (sender_id = auth.uid());

drop policy if exists "senders can remove their postcards" on public.postcards;
create policy "senders can remove their postcards"
on public.postcards for delete to authenticated
using (sender_id = auth.uid());

drop policy if exists "recipients manage their own postcard preferences" on public.postcard_preferences;
create policy "recipients manage their own postcard preferences"
on public.postcard_preferences for all to authenticated
using (owner_id = auth.uid())
with check (
  owner_id = auth.uid()
  and exists (
    select 1 from public.postcards
    where postcards.id = postcard_preferences.postcard_id
      and lower(postcards.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
);

insert into storage.buckets (id, name, public)
values ('postcard-images', 'postcard-images', false)
on conflict (id) do update set public = false;

drop policy if exists "senders upload postcard images" on storage.objects;
create policy "senders upload postcard images"
on storage.objects for insert to authenticated
with check (bucket_id = 'postcard-images' and owner_id = auth.uid()::text);

drop policy if exists "postcard participants can view postcard images" on storage.objects;
create policy "postcard participants can view postcard images"
on storage.objects for select to authenticated
using (
  bucket_id = 'postcard-images'
  and (
    owner_id = auth.uid()::text
    or exists (
      select 1 from public.postcards
      where postcards.image_path = storage.objects.name
        and lower(postcards.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  )
);

-- Make newly added columns and functions immediately visible to Supabase's API.
notify pgrst, 'reload schema';
