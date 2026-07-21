-- Editable usernames and username-based regular postcard addressing.
-- Apply after 20260720_server_clock_for_countdown.sql.

begin;

alter table public.profiles
  add column if not exists username text;

alter table public.profiles drop constraint if exists profiles_username_format;
alter table public.profiles add constraint profiles_username_format check (
  username is null or username ~ '^[a-z0-9][a-z0-9_-]{2,23}$'
);

create unique index if not exists profiles_username_lower_unique_idx
  on public.profiles (lower(username))
  where username is not null;

-- Profile changes go through this controlled function, rather than a browser
-- table update, so username normalisation and validation stay authoritative.
drop policy if exists "users manage their own profile" on public.profiles;

create or replace function public.update_my_profile(p_display_name text, p_username text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_username text := nullif(lower(trim(p_username)), '');
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to update your profile.';
  end if;
  if coalesce(char_length(trim(p_display_name)), 0) > 80 then
    raise exception 'Display name must be 80 characters or fewer.';
  end if;
  if normalized_username is null or normalized_username !~ '^[a-z0-9][a-z0-9_-]{2,23}$' then
    raise exception 'Username must be 3 to 24 lowercase letters, numbers, hyphens, or underscores.';
  end if;

  insert into public.profiles (user_id, display_name, username, updated_at)
  values (auth.uid(), trim(p_display_name), normalized_username, now())
  on conflict (user_id) do update
    set display_name = excluded.display_name,
        username = excluded.username,
        updated_at = now();
end;
$$;

revoke all on function public.update_my_profile(text, text) from public, anon;
grant execute on function public.update_my_profile(text, text) to authenticated;

-- The email is resolved only inside the database. The browser receives neither
-- the recipient email nor a public username-lookup endpoint.
create or replace function public.create_postcard_for_username(
  p_recipient_username text,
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
set search_path = public, auth
as $$
declare
  normalized_username text := nullif(lower(trim(p_recipient_username)), '');
  recipient_email_to_use text;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to create a postcard.';
  end if;
  if normalized_username is null or normalized_username !~ '^[a-z0-9][a-z0-9_-]{2,23}$' then
    raise exception 'Enter a valid recipient username.';
  end if;

  select account.email into recipient_email_to_use
  from public.profiles profile
  join auth.users account on account.id = profile.user_id
  where lower(profile.username) = normalized_username
  limit 1;

  if recipient_email_to_use is null then
    raise exception 'We could not find that recipient username.';
  end if;

  return public.create_postcard(
    recipient_email_to_use, p_recipient_name, p_title, p_message, p_location,
    p_font_family, p_font_size, p_image_path, p_unlock_rule,
    p_target_radius_meters, p_target_latitude, p_target_longitude,
    p_scheduled_local, p_scheduled_timezone
  );
end;
$$;

revoke all on function public.create_postcard_for_username(text, text, text, text, text, text, text, text, text, integer, double precision, double precision, timestamp without time zone, text) from public, anon;
grant execute on function public.create_postcard_for_username(text, text, text, text, text, text, text, text, text, integer, double precision, double precision, timestamp without time zone, text) to authenticated;

notify pgrst, 'reload schema';

commit;
