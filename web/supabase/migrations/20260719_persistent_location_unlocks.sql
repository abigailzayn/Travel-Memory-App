-- Persists successful location checks without retaining the recipient's raw
-- coordinates, and prevents recipients from reading locked postcard content.
-- Apply after realtime-unlocks.sql and the existing 20260719 migrations.

alter table public.postcards
  add column if not exists location_verified_at timestamptz;

create or replace function public.verify_postcard_location(
  p_postcard_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_meters double precision default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  postcard public.postcards%rowtype;
  latitude_delta double precision;
  longitude_delta double precision;
  haversine_value double precision;
  distance_meters double precision;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to check a postcard location.';
  end if;

  if p_latitude not between -90 and 90
     or p_longitude not between -180 and 180
     or (p_accuracy_meters is not null and p_accuracy_meters < 0) then
    raise exception 'The browser returned an invalid location reading.';
  end if;

  select candidate.* into postcard
  from public.postcards candidate
  where candidate.id = p_postcard_id
    and (
      candidate.recipient_id = auth.uid()
      or (
        candidate.recipient_id is null
        and lower(candidate.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )
    )
  for update;

  if not found then
    raise exception 'This postcard is not available to this recipient.';
  end if;

  if postcard.unlock_rule not in ('location', 'both')
     or postcard.target_latitude is null
     or postcard.target_longitude is null then
    raise exception 'This postcard does not have a location unlock rule.';
  end if;

  -- For a combined rule, the scheduler remains authoritative for the date half.
  if postcard.unlock_rule = 'both' and postcard.status <> 'unlocked' then
    return false;
  end if;

  latitude_delta := radians(postcard.target_latitude - p_latitude);
  longitude_delta := radians(postcard.target_longitude - p_longitude);
  haversine_value :=
    power(sin(latitude_delta / 2), 2)
    + cos(radians(p_latitude))
      * cos(radians(postcard.target_latitude))
      * power(sin(longitude_delta / 2), 2);
  distance_meters := 2 * 6371000
    * atan2(sqrt(haversine_value), sqrt(greatest(0, 1 - haversine_value)));

  if distance_meters > postcard.target_radius_meters then
    return false;
  end if;

  update public.postcards
  set location_verified_at = coalesce(location_verified_at, now()),
      status = case when unlock_rule = 'location' then 'unlocked' else status end,
      unlocked_at = case
        when unlock_rule = 'location' then coalesce(unlocked_at, now())
        else unlocked_at
      end
  where id = p_postcard_id;

  return true;
end;
$$;

revoke all on function public.verify_postcard_location(uuid, double precision, double precision, double precision)
  from public, anon;
grant execute on function public.verify_postcard_location(uuid, double precision, double precision, double precision)
  to authenticated;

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
  is_date_eligible boolean,
  is_recipient boolean,
  is_pinned boolean,
  is_hidden boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with visible_postcards as (
    select
      postcard.*,
      (postcard.unlock_rule = 'location' or postcard.status = 'unlocked') as date_eligible,
      case postcard.unlock_rule
        when 'date' then postcard.status = 'unlocked'
        when 'location' then postcard.location_verified_at is not null
        when 'both' then postcard.status = 'unlocked' and postcard.location_verified_at is not null
        else false
      end as content_eligible
    from public.postcards postcard
    where postcard.sender_id = auth.uid()
       or postcard.recipient_id = auth.uid()
       or (
         postcard.recipient_id is null
         and lower(postcard.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       )
  )
  select
    postcard.id,
    postcard.created_at,
    postcard.recipient_name,
    sender_profile.display_name as sender_name,
    postcard.title,
    case when postcard.sender_id = auth.uid() or postcard.content_eligible then postcard.message else '' end,
    postcard.location,
    postcard.font_family,
    postcard.font_size,
    case when postcard.sender_id = auth.uid() or postcard.content_eligible then postcard.target_latitude end,
    case when postcard.sender_id = auth.uid() or postcard.content_eligible then postcard.target_longitude end,
    postcard.unlock_rule,
    postcard.target_radius_meters,
    postcard.adventure_id,
    adventure.title as adventure_title,
    postcard.adventure_day,
    case when postcard.sender_id = auth.uid() or postcard.content_eligible then postcard.image_path end,
    postcard.unlock_at,
    postcard.content_eligible as is_unlocked,
    postcard.date_eligible as is_date_eligible,
    (postcard.recipient_id = auth.uid()
      or (
        postcard.recipient_id is null
        and lower(postcard.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )) as is_recipient,
    coalesce(preference.is_pinned, false) as is_pinned,
    coalesce(preference.is_hidden, false) as is_hidden
  from visible_postcards postcard
  left join public.profiles sender_profile on sender_profile.user_id = postcard.sender_id
  left join public.adventures adventure on adventure.id = postcard.adventure_id
  left join public.postcard_preferences preference
    on preference.postcard_id = postcard.id and preference.owner_id = auth.uid()
  order by postcard.created_at desc;
$$;

revoke all on function public.get_my_postcards() from public, anon;
grant execute on function public.get_my_postcards() to authenticated;

drop policy if exists "postcards are visible to sender or recipient" on public.postcards;
drop policy if exists "postcards are visible to sender or eligible recipient" on public.postcards;
create policy "postcards are visible to sender or eligible recipient"
on public.postcards for select to authenticated
using (
  sender_id = auth.uid()
  or (
    (
      recipient_id = auth.uid()
      or (
        recipient_id is null
        and lower(recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )
    )
    and case unlock_rule
      when 'date' then status = 'unlocked'
      when 'location' then location_verified_at is not null
      when 'both' then status = 'unlocked' and location_verified_at is not null
      else false
    end
  )
);

drop policy if exists "postcard participants can view postcard images" on storage.objects;
drop policy if exists "postcard participants can view eligible postcard images" on storage.objects;
create policy "postcard participants can view eligible postcard images"
on storage.objects for select to authenticated
using (
  bucket_id = 'postcard-images'
  and (
    owner_id = auth.uid()::text
    or exists (
      select 1 from public.postcards postcard
      where postcard.image_path = storage.objects.name
        and (
          postcard.recipient_id = auth.uid()
          or (
            postcard.recipient_id is null
            and lower(postcard.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
          )
        )
        and case postcard.unlock_rule
          when 'date' then postcard.status = 'unlocked'
          when 'location' then postcard.location_verified_at is not null
          when 'both' then postcard.status = 'unlocked' and postcard.location_verified_at is not null
          else false
        end
    )
  )
);

notify pgrst, 'reload schema';
