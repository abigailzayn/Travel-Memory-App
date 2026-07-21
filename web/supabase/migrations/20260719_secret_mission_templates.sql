-- Apply this migration to an existing Wish You Were Supabase project.
-- Existing shorter missions remain readable; new missions must have five to seven cards.

alter table public.adventures drop constraint if exists adventures_day_count_check;
alter table public.adventures
  add constraint adventures_day_count_check check (day_count between 5 and 7) not valid;

drop function if exists public.create_adventure(text, text, text, text, text, date, text, text, jsonb);
drop function if exists public.create_adventure(text, text, text, text, text, date, text, jsonb);
drop function if exists public.create_adventure(text, text, text, text, date, text, jsonb);

create function public.create_adventure(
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
