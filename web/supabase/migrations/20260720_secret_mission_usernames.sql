-- Username-based recipient resolution for Secret Missions.
-- Apply after 20260720_username_recipients.sql.

begin;

-- Keep recipient email addresses private: resolve the selected username inside
-- the database, then delegate to the existing, validated mission creator.
create or replace function public.create_adventure_for_username(
  p_recipient_username text,
  p_recipient_name text,
  p_title text,
  p_destination_timezone text,
  p_start_date date,
  p_cover_image_path text,
  p_cards jsonb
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
    raise exception 'You must be signed in to create a Secret Mission.';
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

  return public.create_adventure(
    recipient_email_to_use, p_recipient_name, p_title, p_destination_timezone,
    p_start_date, p_cover_image_path, p_cards
  );
end;
$$;

revoke all on function public.create_adventure_for_username(text, text, text, text, date, text, jsonb) from public, anon;
grant execute on function public.create_adventure_for_username(text, text, text, text, date, text, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
