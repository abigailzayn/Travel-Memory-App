begin;
select plan(7);

-- Run after the migrations in ../migrations have been applied to a local
-- Supabase test database: supabase test db
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000101', 'authenticated', 'authenticated', 'parent@example.test', 'not-used', now(), '{}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000102', 'authenticated', 'authenticated', 'child@example.test', 'not-used', now(), '{}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000103', 'authenticated', 'authenticated', 'other@example.test', 'not-used', now(), '{}', '{}', now(), now())
on conflict (id) do nothing;

insert into public.postcards (id, sender_id, recipient_id, recipient_email, recipient_name, title, location, unlock_at, unlock_rule, target_radius_meters, scheduled_local, scheduled_timezone, status)
values
  ('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-000000000102', 'child@example.test', 'Child', 'Locked surprise', 'Coventry', now() + interval '1 day', 'date', 15000, (now() + interval '1 day') at time zone 'UTC', 'UTC', 'locked'),
  ('00000000-0000-0000-0000-000000000202', '00000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-000000000102', 'child@example.test', 'Child', 'Due postcard', 'London', now() - interval '1 minute', 'date', 15000, (now() - interval '1 minute') at time zone 'UTC', 'UTC', 'locked');

insert into public.postcard_contents (postcard_id, message, target_latitude, target_longitude)
values
  ('00000000-0000-0000-0000-000000000201', 'Private locked message', 52.4068, -1.5197),
  ('00000000-0000-0000-0000-000000000202', 'Scheduler recovery message', 51.5072, -0.1276);

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000102', true);
select is((select count(*) from public.postcard_contents where postcard_id = '00000000-0000-0000-0000-000000000201'), 0::bigint, 'Child cannot directly read locked content');
select is((select message from public.get_my_postcards() where id = '00000000-0000-0000-0000-000000000201'), '', 'Child receives a redacted locked envelope');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000103', true);
select is((select count(*) from public.get_my_postcards() where id = '00000000-0000-0000-0000-000000000201'), 0::bigint, 'Unrelated user cannot read a postcard envelope');

reset role;
select is(public.unlock_due_postcards(), 1, 'Scheduler recovers a due locked postcard');
select is(public.unlock_due_postcards(), 0, 'Scheduler retry is idempotent');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000102', true);
select is((select message from public.get_my_postcards() where id = '00000000-0000-0000-0000-000000000202'), 'Scheduler recovery message', 'Child receives content after server eligibility');

reset role;
select is((timestamp '2026-03-29 09:00:00' at time zone 'Europe/London')::text, '2026-03-29 08:00:00+00', 'DST conversion preserves 09:00 Europe/London as the canonical UTC instant');

select * from finish();
rollback;
