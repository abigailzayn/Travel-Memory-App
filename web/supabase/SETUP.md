# Supabase setup for Wish You Were

## 1. Create the tables and storage bucket

In the Supabase dashboard, open **SQL Editor**, select **New query**, paste the complete contents of `schema.sql`, and press **Run**. Next run `realtime-unlocks.sql`, then follow the explicit migration order in `migrations/README.md`. The migrations separate postcard envelopes from their private content, require controlled server writes, record the scheduled local time and IANA zone, and add private username-based addressing.

For an existing project, first confirm `realtime-unlocks.sql` has been applied, take a database backup, then apply any missing migrations in the order listed in `migrations/README.md`.

## 2. Create the two hackathon demo users

Open **Authentication** -> **Users** -> **Add user** -> **Create new user**. Create:

- Parent: an email address you can use for the demo, with a memorable temporary password.
- Child: a different email address, with a memorable temporary password.

Select **Auto Confirm User** for both. Do not use real passwords that you use elsewhere.

## 3. Set each demo user's username

Sign in once as each demo user, open **Profile**, and choose a unique username (for example, `parent` and `child`). The Parent can then address postcards and Secret Missions to the Child's username. The email address is still used only for email/password sign-in and is never entered into either composer.

Never put a password, database password, or service-role key in `.env.local` or send it in chat.
