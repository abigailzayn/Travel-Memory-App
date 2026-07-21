# Wish You Were

> A warm, private digital-postcard ritual for families and friends who are apart.

**Wish You Were** lets someone create a visual postcard, write a handwritten-style message, and seal it until a chosen time or place. The recipient keeps opened postcards in a private **Memory Box**.

This is a solo hackathon prototype built with Codex and GPT-5.6.

## Demo

**Demo video:** https://youtu.be/HTt_OtZZdz8

The video demonstrates the Parent-to-Child journey: creating a postcard, server-controlled scheduled unlocking, the reveal interaction, and the Memory Box.

## What it does

- Creates private digital postcards with a travel image, handwritten message, place, writing style, and illustrated postage stamp.
- Addresses postcards and Secret Missions using a recipient's editable **username**; email is used only for sign-in.
- Supports immediate visual anticipation with locked envelopes, postmarks, “sealed for…” labels, and a server-time-calibrated countdown.
- Opens scheduled postcards using a Postgres-controlled UTC instant, while retaining the sender-entered local date/time and IANA time zone for display and audit.
- Includes bounded **Secret Missions**: five to seven daily postcards that unlock at 09:00 in the selected destination time zone.
- Offers optional city-based location unlocking and keeps a successful check-in result without retaining raw recipient coordinates.
- Stores opened cards in a private **Memory Box**, with pin and hide controls and an unlocked-memory map.

## Technical approach

| Area | Implementation |
| --- | --- |
| Web app | Next.js 16, React, TypeScript, Tailwind CSS |
| Auth, data, realtime, media | Supabase Auth, Postgres, Row Level Security, Realtime, and private Storage |
| Scheduled unlocks | Postgres status transitions driven by `pg_cron`; the browser never determines eligibility |
| Maps and city selection | Leaflet, OpenStreetMap tiles, and a deliberate city-search choice step |
| Hosting | Designed for Vercel, though a deployed URL is not required to review the repository |

## Privacy and security choices

- Postcard envelope metadata is separated from private message text, image path, and precise coordinates in `postcard_contents`.
- RLS policies and controlled database functions prevent a recipient from reading locked content directly.
- Private image Storage uses short-lived signed URLs only after database eligibility allows access.
- Scheduled unlocks are evaluated with Postgres time, not the recipient’s device clock.
- Location checks record only a successful verification timestamp; the app does not store the raw GPS reading.
- The browser uses only Supabase’s publishable key. Never add a service-role key to client configuration.

This is a hackathon prototype, not a production family-safety service. In particular, authenticated upload limits and Secret Mission metadata write controls should be strengthened before any broader public release.

## Repository layout

```text
.
├── README.md
├── LICENSE
└── web/
    ├── src/                     # Next.js application
    ├── public/                  # Stamp illustrations and static assets
    ├── supabase/
    │   ├── schema.sql            # Initial database schema
    │   ├── realtime-unlocks.sql  # Server unlock scheduler and Realtime setup
    │   ├── migrations/           # Ordered hardening and feature migrations
    │   └── tests/                # RLS, scheduler, and DST tests
    └── package.json
```

## Run locally

### Prerequisites

- Node.js 20 or later
- pnpm
- A Supabase project

### 1. Install the web app

```bash
cd web
pnpm install
cp .env.example .env.local
```

On Windows PowerShell, use:

```powershell
Copy-Item .env.example .env.local
```

Set these values in `web/.env.local`:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
```

### 2. Set up Supabase

In the Supabase SQL Editor, run these files in order:

1. `web/supabase/schema.sql`
2. `web/supabase/realtime-unlocks.sql`
3. Every SQL file in the order listed in [web/supabase/migrations/README.md](web/supabase/migrations/README.md)

The last two migrations add private username-based addressing for regular postcards and Secret Missions.

For the demo, create two confirmed Auth users, then sign in as each user once and choose a username from **Profile**. Disable public sign-ups in Supabase Auth for the private demo.

### 3. Start the app

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

### Optional database tests

With the Supabase CLI running locally:

```bash
supabase test db
```

The database tests cover Parent, Child, and unrelated-user RLS access; retry-safe scheduler operation; and a Europe/London daylight-saving transition.

## How I collaborated with Codex and GPT-5.6

Codex and GPT-5.6 accelerated the build as a collaborative engineering and design partner. I directed the product, visual, and safety decisions; Codex helped turn those decisions into a working, reviewable implementation.

### Where Codex accelerated the work

- Scaffolded and iterated on the Next.js/Supabase implementation.
- Reviewed the data model and redesigned the database around postcard envelopes and private content, controlled functions, RLS policies, private media access, and server-authoritative scheduled unlocks.
- Diagnosed and repaired SQL migration ordering and dependency errors encountered in Supabase.
- Added deterministic considerations for time zones, daylight-saving transitions, retries, server-time countdowns, and persistent location verification.
- Built and refined the postcard ritual: full writing preview, preserved line breaks, stamps, postmarks, locked-state cues, accessible reveal motion, and Memory Box moments.
- Helped create and integrate the illustrated stamp assets, then iterated on the visual layout from feedback.
- Added editable profiles and username-based recipient addressing while keeping email/password authentication private.
- Performed a pre-deployment review of authentication, RLS, private storage, headers, and known prototype limitations.

### Key decisions I made

- Kept date-based delivery as the dependable primary unlock rule; location is an optional, playful addition.
- Chose a warm, tactile postcard experience over feature breadth.
- Treated precise location, message content, and image paths as private until eligibility is confirmed server-side.
- Kept the demo private with pre-created accounts and public sign-ups disabled.
- Kept Secret Missions deliberately bounded to a small, editable multi-day ritual rather than claiming live AI-generated travel knowledge.

GPT-5.6 and Codex were used to analyse, draft, test, debug, and refine the implementation. Final product decisions, design direction, scope choices, and review of generated work remained mine.

## Future work

- Server-side image MIME type and size validation, plus upload rate limiting.
- Controlled edit/cancel flows for Secret Mission metadata.
- Account deletion, export, recovery, and broader family-management flows.
- A production-ready notification system that never exposes postcard content on a lock screen.
- More robust location-verification policies for use cases beyond the intentionally low-stakes demo.

## Licence

This project is licensed under the [MIT License](LICENSE).
