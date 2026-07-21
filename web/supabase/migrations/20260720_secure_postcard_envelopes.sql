-- Security hardening migration. Apply after every 20260719 migration.
-- Postcards become the lock-screen envelope; private material moves to
-- postcard_contents and is exposed only through server-controlled functions.

-- Keep this migration all-or-nothing when it is run from the Supabase SQL
-- Editor. In particular, no source columns are removed unless every new
-- policy and function below is created successfully.
begin;

create table if not exists public.postcard_contents (
  postcard_id uuid primary key references public.postcards(id) on delete cascade,
  message text not null check (char_length(message) between 1 and 500),
  image_path text check (image_path is null or char_length(image_path) <= 500),
  target_latitude double precision,
  target_longitude double precision,
  constraint postcard_contents_valid_location_pin check (
    (target_latitude is null and target_longitude is null)
    or (target_latitude between -90 and 90 and target_longitude between -180 and 180)
  )
);

-- The guarded form also lets this script safely resume if an older SQL Editor
-- run stopped after copying content but before dropping all source columns.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'postcards' and column_name = 'message'
  ) then
    insert into public.postcard_contents (postcard_id, message, image_path, target_latitude, target_longitude)
    select id, message, image_path, target_latitude, target_longitude
    from public.postcards
    on conflict (postcard_id) do nothing;
  end if;
end;
$$;

alter table public.postcards
  add column if not exists scheduled_local timestamp without time zone,
  add column if not exists scheduled_timezone text;

-- Older rows did not record the sender's intended zone. UTC is an honest,
-- deterministic audit fallback rather than inventing a local zone.
update public.postcards
set scheduled_timezone = 'UTC',
    scheduled_local = unlock_at at time zone 'UTC'
where unlock_at is not null and scheduled_timezone is null;

alter table public.postcards drop constraint if exists postcards_schedule_audit_pair;
alter table public.postcards add constraint postcards_schedule_audit_pair check (
  (unlock_at is null and scheduled_local is null and scheduled_timezone is null)
  or (unlock_at is not null and scheduled_local is not null and scheduled_timezone is not null)
);

-- These are the definitions installed by the earlier scripts. Each references
-- postcard content columns which move below, so remove it before dropping the
-- source columns. Replacements are created later in this same transaction.
drop policy if exists "postcard participants can view postcard images" on storage.objects;
drop policy if exists "postcard participants can view eligible postcard images" on storage.objects;
drop function if exists public.get_my_postcards();
drop function if exists public.verify_postcard_location(uuid, double precision, double precision, double precision);
drop function if exists public.create_adventure(text, text, text, text, text, date, text, text, jsonb);
drop function if exists public.create_adventure(text, text, text, text, text, date, text, jsonb);
drop function if exists public.create_adventure(text, text, text, text, date, text, jsonb);

alter table public.postcards drop constraint if exists postcards_valid_location_pin;
alter table public.postcards drop constraint if exists postcards_unlock_conditions;
alter table public.postcards drop constraint if exists postcard_image_path_length;
alter table public.postcards drop column if exists message;
alter table public.postcards drop column if exists image_path;
alter table public.postcards drop column if exists target_latitude;
alter table public.postcards drop column if exists target_longitude;

alter table public.postcard_contents enable row level security;

drop policy if exists "senders can read their postcard contents" on public.postcard_contents;
create policy "senders can read their postcard contents"
on public.postcard_contents for select to authenticated
using (exists (select 1 from public.postcards where postcards.id = postcard_contents.postcard_id and postcards.sender_id = auth.uid()));

drop policy if exists "eligible recipients can read postcard contents" on public.postcard_contents;
create policy "eligible recipients can read postcard contents"
on public.postcard_contents for select to authenticated
using (exists (
  select 1 from public.postcards postcard
  where postcard.id = postcard_contents.postcard_id
    and (postcard.recipient_id = auth.uid() or (postcard.recipient_id is null and lower(postcard.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))))
    and case postcard.unlock_rule
      when 'date' then postcard.status = 'unlocked'
      when 'location' then postcard.location_verified_at is not null
      when 'both' then postcard.status = 'unlocked' and postcard.location_verified_at is not null
      else false
    end
));

-- Sealed postcards have no direct browser writes. These functions are the
-- complete write surface for creation, cancellation, and location verification.
drop policy if exists "authenticated senders can create postcards" on public.postcards;
drop policy if exists "senders can edit their postcards" on public.postcards;
drop policy if exists "senders can remove their postcards" on public.postcards;

create or replace function public.create_postcard(
  p_recipient_email text,
  p_recipient_name text,
  p_title text,
  p_message text,
  p_location text,
  p_font_family text,
  p_font_size text,
  p_image_path text,
  p_unlock_rule text,
  p_target_radius_meters integer,
  p_target_latitude double precision default null,
  p_target_longitude double precision default null,
  p_scheduled_local timestamp without time zone default null,
  p_scheduled_timezone text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_postcard_id uuid;
  calculated_unlock_at timestamptz;
begin
  if auth.uid() is null then raise exception 'You must be signed in to create a postcard.'; end if;
  if lower(trim(p_recipient_email)) !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Enter a valid recipient email.'; end if;
  if coalesce(char_length(trim(p_recipient_name)), 0) not between 1 and 80 then raise exception 'Recipient name must be between 1 and 80 characters.'; end if;
  if coalesce(char_length(trim(p_title)), 0) not between 1 and 70 then raise exception 'Title must be between 1 and 70 characters.'; end if;
  if coalesce(char_length(trim(p_message)), 0) not between 1 and 500 then raise exception 'Message must be between 1 and 500 characters.'; end if;
  if coalesce(char_length(trim(p_location)), 0) not between 1 and 70 then raise exception 'Memory place must be between 1 and 70 characters.'; end if;
  if p_font_family not in ('classic', 'typewriter', 'handwritten') or p_font_size not in ('small', 'medium', 'large') then raise exception 'Choose a valid writing style.'; end if;
  if p_unlock_rule not in ('date', 'location', 'both') then raise exception 'Choose a valid unlock rule.'; end if;
  if p_target_radius_meters not between 100 and 50000 then raise exception 'Choose a valid unlock radius.'; end if;
  if p_image_path is not null and p_image_path <> '' and p_image_path !~ ('^' || auth.uid()::text || '/') then raise exception 'Image path is not owned by this sender.'; end if;

  if p_unlock_rule in ('location', 'both') and (p_target_latitude is null or p_target_longitude is null or p_target_latitude not between -90 and 90 or p_target_longitude not between -180 and 180) then
    raise exception 'Choose a valid city before sealing a location postcard.';
  end if;
  if p_unlock_rule = 'date' and (p_target_latitude is not null or p_target_longitude is not null) then
    -- Map pins are allowed for date cards but are never an unlock condition.
    if p_target_latitude not between -90 and 90 or p_target_longitude not between -180 and 180 then raise exception 'Map pin is invalid.'; end if;
  end if;

  if p_unlock_rule in ('date', 'both') then
    if p_scheduled_local is null or nullif(trim(p_scheduled_timezone), '') is null or not exists (select 1 from pg_timezone_names where name = trim(p_scheduled_timezone)) then
      raise exception 'Choose a valid scheduled date, time, and IANA time zone.';
    end if;
    calculated_unlock_at := p_scheduled_local at time zone trim(p_scheduled_timezone);
  elsif p_scheduled_local is not null or p_scheduled_timezone is not null then
    raise exception 'Location-only postcards cannot include a scheduled date.';
  end if;

  insert into public.postcards (sender_id, recipient_email, recipient_name, title, location, font_family, font_size, unlock_at, unlock_rule, target_radius_meters, scheduled_local, scheduled_timezone)
  values (auth.uid(), lower(trim(p_recipient_email)), trim(p_recipient_name), trim(p_title), trim(p_location), p_font_family, p_font_size, calculated_unlock_at, p_unlock_rule, p_target_radius_meters, p_scheduled_local, nullif(trim(p_scheduled_timezone), ''))
  returning id into new_postcard_id;

  insert into public.postcard_contents (postcard_id, message, image_path, target_latitude, target_longitude)
  values (new_postcard_id, trim(p_message), nullif(trim(p_image_path), ''), p_target_latitude, p_target_longitude);
  return new_postcard_id;
end;
$$;

create or replace function public.cancel_postcard(p_postcard_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.postcards where id = p_postcard_id and sender_id = auth.uid() and status = 'locked';
  if not found then raise exception 'Only a sender can cancel a locked postcard.'; end if;
end;
$$;

revoke all on function public.create_postcard(text,text,text,text,text,text,text,text,text,integer,double precision,double precision,timestamp without time zone,text) from public, anon;
grant execute on function public.create_postcard(text,text,text,text,text,text,text,text,text,integer,double precision,double precision,timestamp without time zone,text) to authenticated;
revoke all on function public.cancel_postcard(uuid) from public, anon;
grant execute on function public.cancel_postcard(uuid) to authenticated;

create or replace function public.verify_postcard_location(p_postcard_id uuid, p_latitude double precision, p_longitude double precision, p_accuracy_meters double precision default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare postcard public.postcards%rowtype; content public.postcard_contents%rowtype; a double precision; distance_meters double precision;
begin
  if auth.uid() is null or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 or (p_accuracy_meters is not null and p_accuracy_meters < 0) then raise exception 'Invalid location check.'; end if;
  select p.* into postcard from public.postcards p where p.id = p_postcard_id and (p.recipient_id = auth.uid() or (p.recipient_id is null and lower(p.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', '')))) for update;
  if not found then raise exception 'This postcard is not available for a location check.'; end if;
  select c.* into content from public.postcard_contents c where c.postcard_id = postcard.id;
  if postcard.unlock_rule not in ('location','both') or content.target_latitude is null or content.target_longitude is null then raise exception 'This postcard does not have a usable location rule.'; end if;
  if postcard.unlock_rule = 'both' and postcard.status <> 'unlocked' then return false; end if;
  a := power(sin(radians(content.target_latitude - p_latitude) / 2), 2) + cos(radians(p_latitude)) * cos(radians(content.target_latitude)) * power(sin(radians(content.target_longitude - p_longitude) / 2), 2);
  distance_meters := 2 * 6371000 * atan2(sqrt(a), sqrt(greatest(0, 1 - a)));
  if distance_meters > postcard.target_radius_meters then return false; end if;
  update public.postcards set location_verified_at = coalesce(location_verified_at, now()), status = case when unlock_rule = 'location' then 'unlocked' else status end, unlocked_at = case when unlock_rule = 'location' then coalesce(unlocked_at, now()) else unlocked_at end where id = p_postcard_id;
  return true;
end;
$$;

create or replace function public.create_adventure(p_recipient_email text, p_recipient_name text, p_title text, p_destination_timezone text, p_start_date date, p_cover_image_path text, p_cards jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare new_adventure_id uuid; new_postcard_id uuid; card jsonb; card_number integer := 0; scheduled_time timestamp without time zone;
begin
  if auth.uid() is null then raise exception 'You must be signed in to create an adventure.'; end if;
  if lower(trim(p_recipient_email)) !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Enter a valid recipient email.'; end if;
  if coalesce(char_length(trim(p_recipient_name)),0) not between 1 and 80 or coalesce(char_length(trim(p_title)),0) not between 1 and 80 then raise exception 'Enter a valid recipient and mission title.'; end if;
  if jsonb_typeof(p_cards) <> 'array' or jsonb_array_length(p_cards) not between 5 and 7 then raise exception 'A quest must contain between 5 and 7 postcards.'; end if;
  if not exists (select 1 from pg_timezone_names where name = trim(p_destination_timezone)) then raise exception 'Choose a valid IANA time zone.'; end if;
  if nullif(trim(p_cover_image_path),'') is not null and p_cover_image_path !~ ('^' || auth.uid()::text || '/') then raise exception 'Mission image path is not owned by this sender.'; end if;
  insert into public.adventures (sender_id,recipient_email,recipient_name,title,destination,destination_timezone,start_date,day_count,mission_context)
  values (auth.uid(),lower(trim(p_recipient_email)),trim(p_recipient_name),trim(p_title),'Secret mission',trim(p_destination_timezone),p_start_date,jsonb_array_length(p_cards),'') returning id into new_adventure_id;
  for card in select value from jsonb_array_elements(p_cards) loop
    card_number := card_number + 1;
    if coalesce(char_length(trim(card->>'title')),0) not between 1 and 70 or coalesce(char_length(trim(card->>'message')),0) not between 1 and 370 then raise exception 'Each mission card needs a valid title and message.'; end if;
    scheduled_time := (p_start_date + (card_number - 1))::timestamp + time '09:00';
    insert into public.postcards (sender_id,recipient_email,recipient_name,title,location,font_family,font_size,unlock_at,unlock_rule,target_radius_meters,adventure_id,adventure_day,scheduled_local,scheduled_timezone)
    values (auth.uid(),lower(trim(p_recipient_email)),trim(p_recipient_name),trim(card->>'title'),'Secret mission','typewriter','medium',scheduled_time at time zone trim(p_destination_timezone),'date',15000,new_adventure_id,card_number,scheduled_time,trim(p_destination_timezone)) returning id into new_postcard_id;
    insert into public.postcard_contents (postcard_id,message,image_path) values (new_postcard_id,trim(card->>'message'),nullif(trim(p_cover_image_path),''));
  end loop;
  return new_adventure_id;
end;
$$;

revoke all on function public.create_adventure(text,text,text,text,date,text,jsonb) from public, anon;
grant execute on function public.create_adventure(text,text,text,text,date,text,jsonb) to authenticated;

drop function if exists public.get_my_postcards();
create function public.get_my_postcards()
returns table (id uuid, created_at timestamptz, recipient_name text, sender_name text, title text, message text, location text, font_family text, font_size text, target_latitude double precision, target_longitude double precision, unlock_rule text, target_radius_meters integer, adventure_id uuid, adventure_title text, adventure_day integer, image_path text, unlock_at timestamptz, scheduled_local timestamp without time zone, scheduled_timezone text, is_unlocked boolean, is_date_eligible boolean, is_recipient boolean, is_pinned boolean, is_hidden boolean)
language sql stable security definer set search_path = public as $$
  with envelopes as (
    select p.*, (p.unlock_rule = 'location' or p.status = 'unlocked') as date_eligible,
      case p.unlock_rule when 'date' then p.status = 'unlocked' when 'location' then p.location_verified_at is not null when 'both' then p.status = 'unlocked' and p.location_verified_at is not null else false end as content_eligible
    from public.postcards p where p.sender_id = auth.uid() or p.recipient_id = auth.uid() or (p.recipient_id is null and lower(p.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', '')))
  )
  select p.id,p.created_at,p.recipient_name,profile.display_name,p.title,case when p.sender_id=auth.uid() or p.content_eligible then c.message else '' end,p.location,p.font_family,p.font_size,case when p.sender_id=auth.uid() or p.content_eligible then c.target_latitude end,case when p.sender_id=auth.uid() or p.content_eligible then c.target_longitude end,p.unlock_rule,p.target_radius_meters,p.adventure_id,adventure.title,p.adventure_day,case when p.sender_id=auth.uid() or p.content_eligible then c.image_path end,p.unlock_at,p.scheduled_local,p.scheduled_timezone,p.content_eligible,p.date_eligible,(p.recipient_id=auth.uid() or (p.recipient_id is null and lower(p.recipient_email)=lower(coalesce(auth.jwt()->>'email','')))),coalesce(pref.is_pinned,false),coalesce(pref.is_hidden,false)
  from envelopes p join public.postcard_contents c on c.postcard_id=p.id left join public.profiles profile on profile.user_id=p.sender_id left join public.adventures adventure on adventure.id=p.adventure_id left join public.postcard_preferences pref on pref.postcard_id=p.id and pref.owner_id=auth.uid() order by p.created_at desc;
$$;

drop policy if exists "postcard participants can view eligible postcard images" on storage.objects;
create policy "postcard participants can view eligible postcard images" on storage.objects for select to authenticated using (
  bucket_id = 'postcard-images' and (owner_id = auth.uid()::text or exists (
    select 1 from public.postcards p join public.postcard_contents c on c.postcard_id = p.id
    where c.image_path = storage.objects.name and (p.recipient_id = auth.uid() or (p.recipient_id is null and lower(p.recipient_email)=lower(coalesce(auth.jwt()->>'email',''))))
      and case p.unlock_rule when 'date' then p.status='unlocked' when 'location' then p.location_verified_at is not null when 'both' then p.status='unlocked' and p.location_verified_at is not null else false end
  ))
);

notify pgrst, 'reload schema';

commit;
