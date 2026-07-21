# Migration order

For a new database, run `../schema.sql`, then `../realtime-unlocks.sql`, then these files in this exact order:

1. `20260719_secret_mission_templates.sql`
2. `20260719_sender_profiles.sql`
3. `20260719_remove_mission_destination.sql`
4. `20260719_persistent_location_unlocks.sql`
5. `20260720_secure_postcard_envelopes.sql`
6. `20260720_postcard_stamps.sql`
7. `20260720_server_clock_for_countdown.sql`
8. `20260720_username_recipients.sql`
9. `20260720_secret_mission_usernames.sql`

The fifth migration moves private content into `postcard_contents`, removes direct postcard writes, and adds the scheduled-local-time audit fields. The sixth migration adds selectable postcard-stamp metadata and its controlled update function. The seventh migration adds a Postgres time anchor for the recipient countdown. The eighth migration adds editable usernames and private username-to-recipient resolution for regular postcards; the ninth extends that private resolution to Secret Missions. These are intentionally forward-only; take a database backup before applying them to a live project.

# Database tests

With the Supabase CLI running locally, apply the migrations and run:

```powershell
supabase test db
```

`../tests/rls_and_schedule.test.sql` checks locked-content isolation for Parent, Child, and an unrelated account; scheduler recovery/retries; and the Europe/London DST transition.
