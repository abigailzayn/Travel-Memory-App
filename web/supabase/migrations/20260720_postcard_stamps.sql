-- Sender-selectable postcard stamp artwork. Apply after
-- 20260720_secure_postcard_envelopes.sql.
-- The stamp is envelope styling, not private postcard content.

begin;

alter table public.postcards
  add column if not exists stamp_id text not null default 'king';

alter table public.postcards drop constraint if exists postcards_valid_stamp_id;
alter table public.postcards add constraint postcards_valid_stamp_id check (
  stamp_id in ('king', 'island', 'mediterranean', 'lighthouse', 'agent', 'flowers', 'queen', 'gecko')
);

-- Postcards remain sealed against direct browser updates. A sender may only
-- choose from the fixed artwork set for a postcard they created.
create or replace function public.set_postcard_stamp(p_postcard_id uuid, p_stamp_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to choose a postcard stamp.';
  end if;
  if p_stamp_id not in ('king', 'island', 'mediterranean', 'lighthouse', 'agent', 'flowers', 'queen', 'gecko') then
    raise exception 'Choose a valid postcard stamp.';
  end if;

  update public.postcards
  set stamp_id = p_stamp_id
  where id = p_postcard_id
    and sender_id = auth.uid();

  if not found then
    raise exception 'Only the sender can choose this postcard stamp.';
  end if;
end;
$$;

revoke all on function public.set_postcard_stamp(uuid, text) from public, anon;
grant execute on function public.set_postcard_stamp(uuid, text) to authenticated;

-- Include only this non-sensitive styling metadata in the recipient envelope.
drop function if exists public.get_my_postcards();
create function public.get_my_postcards()
returns table (id uuid, created_at timestamptz, recipient_name text, sender_name text, title text, stamp_id text, message text, location text, font_family text, font_size text, target_latitude double precision, target_longitude double precision, unlock_rule text, target_radius_meters integer, adventure_id uuid, adventure_title text, adventure_day integer, image_path text, unlock_at timestamptz, scheduled_local timestamp without time zone, scheduled_timezone text, is_unlocked boolean, is_date_eligible boolean, is_recipient boolean, is_pinned boolean, is_hidden boolean)
language sql stable security definer set search_path = public as $$
  with envelopes as (
    select p.*, (p.unlock_rule = 'location' or p.status = 'unlocked') as date_eligible,
      case p.unlock_rule when 'date' then p.status = 'unlocked' when 'location' then p.location_verified_at is not null when 'both' then p.status = 'unlocked' and p.location_verified_at is not null else false end as content_eligible
    from public.postcards p where p.sender_id = auth.uid() or p.recipient_id = auth.uid() or (p.recipient_id is null and lower(p.recipient_email) = lower(coalesce(auth.jwt() ->> 'email', '')))
  )
  select p.id,p.created_at,p.recipient_name,profile.display_name,p.title,p.stamp_id,case when p.sender_id=auth.uid() or p.content_eligible then c.message else '' end,p.location,p.font_family,p.font_size,case when p.sender_id=auth.uid() or p.content_eligible then c.target_latitude end,case when p.sender_id=auth.uid() or p.content_eligible then c.target_longitude end,p.unlock_rule,p.target_radius_meters,p.adventure_id,adventure.title,p.adventure_day,case when p.sender_id=auth.uid() or p.content_eligible then c.image_path end,p.unlock_at,p.scheduled_local,p.scheduled_timezone,p.content_eligible,p.date_eligible,(p.recipient_id=auth.uid() or (p.recipient_id is null and lower(p.recipient_email)=lower(coalesce(auth.jwt()->>'email','')))),coalesce(pref.is_pinned,false),coalesce(pref.is_hidden,false)
  from envelopes p join public.postcard_contents c on c.postcard_id=p.id left join public.profiles profile on profile.user_id=p.sender_id left join public.adventures adventure on adventure.id=p.adventure_id left join public.postcard_preferences pref on pref.postcard_id=p.id and pref.owner_id=auth.uid() order by p.created_at desc;
$$;

revoke all on function public.get_my_postcards() from public, anon;
grant execute on function public.get_my_postcards() to authenticated;

notify pgrst, 'reload schema';

commit;
