# Travel Memory App - Contributor Guide

## Product intent

Build a warm, private digital-postcard app that helps geographically separated families share meaningful travel memories. A postcard has a visual front and a handwritten-style back; it is delivered only when its unlock conditions are met.

The product's non-negotiable promise is reliable date-based delivery: a parent must be able to send a postcard that unlocks for their child on the child's birthday, regardless of where either person is located. Geographic unlocking is an additive feature, never a dependency for ordinary scheduled postcards.

## Hackathon delivery mode (current priority)

This is a solo hackathon project with two days remaining. Optimise for a polished, dependable live demonstration over feature breadth. The deliverable is a live responsive web app and a short demo video.

### Chosen MVP stack

- **Frontend and app server:** Next.js, TypeScript, and Tailwind CSS.
- **Backend:** Supabase for authentication, Postgres data, and private image storage.
- **Hosting:** Vercel.
- **Demo users:** two pre-created accounts, `Parent` and `Child`; do not build invitations, family management, or public sign-up flows for this MVP.

Use documented starter templates and the smallest number of libraries possible. Explain setup commands in small, copy-and-pasteable steps and verify each one before moving on.

### MVP to build

The live app must demonstrate this complete journey:

1. Sign in as the Parent demo user.
2. Create a postcard with an uploaded front image, a handwritten-style message, and a scheduled unlock date/time.
3. Save the postcard for the Child demo user.
4. Sign in as the Child demo user and see the card as locked before its unlock time.
5. After the server-controlled unlock time, reveal the postcard with a delightful but accessible front/back interaction.
6. Show the unlocked postcard in a simple Memory Box and allow it to be pinned or hidden.

### Hackathon extension: Secret Missions

After the core scheduled-postcard path works, an Adventure (shown in the UI as a Secret Mission) may be added. Keep it deliberately bounded:

- one recipient, one destination, and one to seven consecutive days;
- unlock one card each day at 09:00 in the selected destination IANA time zone;
- store the ordered cards as one Adventure and group them in one private Memory Box folder;
- permit the sender to create all day cards in one editor and edit every draft before sealing;
- use transparent, editable pre-written Field Desk mission drafts for the hackathon demo. Do not claim that a live AI model generated them;
- keep references location-general unless supplied by the sender; never invent factual landmarks, history, or local claims.

The creation and reveal experience is the visual centrepiece. Invest time in a calm, tactile postcard design, clear anticipation while locked, and a satisfying reveal that also works with keyboard and reduced-motion settings.

### Explicitly out of scope for the MVP

- Push, email, or SMS notifications. The recipient discovers an eligible postcard when they open the app; notification delivery is a future enhancement.
- Location arrival verification and live geofences.
- Time Capsule mode.
- AI image transformation styles.
- Folders, search, sharing links, invitations, family graphs, public profiles, payments, and production-scale account recovery.

Show these only as static, clearly labelled "Next steps" ideas in the app or presentation. Do not add partially working versions that distract from the scheduled-unlock journey.

### Demo data and timing

- Seed Parent and Child accounts and a small set of sample postcards.
- Include one card already unlocked, one clearly locked for a future time, and one scheduled to unlock during the demo (or provide a safe, demo-only time-control path).
- Enforce eligibility using server/database time. Do not rely on the browser clock.
- Never expose service-role keys or other secrets in the client. A demo-only time-control path must be protected and excluded from normal recipient flows.

### Weekend build order

1. Scaffold and deploy the Next.js app; confirm the live URL works.
2. Connect Supabase, create the two demo users, database tables, private media storage, and recipient-only access rules.
3. Implement the scheduled postcard creation, storage, and server-authoritative locked/unlocked state.
4. Build and polish the creation and reveal screens.
5. Add the small Memory Box with pin and hide preferences.
6. Test the complete Parent-to-Child walkthrough, record the video, and add a concise Next Steps section.

If time becomes tight, protect steps 1-4. Pin/hide may be simplified, but the scheduled unlock and reveal must remain real.

## Core user journeys

1. A sender creates a postcard: chooses recipients, uploads an image, optionally applies a visual style, and writes the message.
2. The sender chooses an unlock rule:
   - scheduled date and time;
   - arrival at a chosen place;
   - both date/time and place;
   - immediate delivery, if supported by the product surface.
3. The recipient receives an unobtrusive notification when the postcard is eligible, opens it, and keeps it in their Memory Box.
4. In the Memory Box, recipients can browse unlocked cards, pin favourites, organise them into folders, and hide cards without deleting the underlying memory.
5. Time Capsule mode lets a person or family attach a postcard to a place for a future return visit. It must have a clear fallback state when location permission or reliable location data is unavailable.

## Product priorities

Prioritise in this order:

1. Correct, dependable scheduled unlocks across time zones.
2. Privacy, consent, and safety for family content and location data.
3. A delightful, accessible postcard creation and reveal experience.
4. Memory Box organisation and long-term retrieval.
5. Location-triggered and time-capsule experiences.
6. Image-style transformations.

Do not trade reliability, privacy, or accessibility for visual novelty.

## Engineering principles

- Keep business rules independent of the UI and external providers.
- Model unlock rules explicitly. Store a canonical UTC instant for scheduled unlocks, together with the IANA time zone and the user-entered local date/time for audit and display.
- Treat unlock evaluation as server-authoritative. Client clocks, background execution, push notifications, and geofences are advisory only.
- Make all delivery/unlock jobs idempotent and safe to retry. Record state transitions and delivery attempts.
- Design for offline and delayed connectivity. The app should accurately explain pending, unlocked, and location-unverified states.
- Use progressive enhancement for location. Never silently unlock a location-locked card solely from an imprecise or stale position.
- Keep image originals private, preserve attribution/ownership metadata where relevant, and generate style variants asynchronously.
- Prefer small, reversible changes and clear domain names over clever abstractions.

## Domain vocabulary

Use these terms consistently in code, UI copy, and documentation:

- **Postcard**: the sender-authored front image, back message, recipients, and metadata.
- **Unlock rule**: the conditions that determine eligibility to open a postcard.
- **Scheduled unlock**: eligibility at a date/time.
- **Location unlock**: eligibility after verified arrival within a defined place boundary.
- **Time capsule**: a postcard intended for a future visit to a place.
- **Memory Box**: the recipient's private library of unlocked postcards.
- **Folder**: a recipient-owned organisational grouping.
- **Pin**: a recipient-owned favourite marker.
- **Hide**: a recipient-owned visibility preference; it is not deletion.

Avoid calling an eligible-but-unopened postcard "delivered" unless the implementation distinguishes notification delivery from content unlocking.

## Privacy, safety, and family considerations

- Default postcards and Memory Boxes to private. Recipients must be explicitly selected.
- Collect location only with clear, revocable consent and only for the purpose communicated at the point of request.
- Do not expose one family member's live or historical location to another merely because a postcard targets a place.
- Make location-based cards explain what is checked, at a level users can understand; provide an opt-out or support path where feasible.
- Minimise retained location data. Prefer recording a verification outcome over retaining raw coordinates.
- Support account and content deletion, export, and recovery policies before treating the app as production-ready.
- Assume accounts may be used by children. Avoid dark patterns, public discovery, unsolicited sharing, and notification copy that exposes private content on a lock screen.
- Never log postcard text, image URLs, precise locations, access tokens, or personal data in plaintext diagnostics.

## Accessibility and experience

- The postcard reveal must work without motion, sound, hover, or a precise pointer.
- Respect reduced-motion settings; animations are optional enhancement, never the only way to read a card.
- Provide text alternatives for images and clear labels for styled-image choices.
- Ensure keyboard navigation, visible focus, adequate contrast, scalable type, and screen-reader-friendly front/back semantics.
- Use warm, simple language. Never promise exact location detection or exact notification timing that the platform cannot guarantee.

## Implementation guidance

- Validate inputs on the server and client, with server validation authoritative.
- Use a background scheduler/worker for time-based unlock evaluation, not only device-local alarms.
- Separate content visibility from notification status; users must be able to find an unlocked postcard even if a notification was missed.
- Represent location places with a documented precision/radius and verification policy. Handle denied permissions, unsupported devices, travel mode, and boundary ambiguity.
- Never bake provider SDKs directly into domain logic. Use adapters for storage, push, geocoding/maps, image processing, and authentication.
- Optimise uploaded images safely: validate content type and size, strip unsafe metadata as appropriate, produce responsive derivatives, and retain originals only according to the product's retention policy.
- Treat AI/image-style processing as an optional asynchronous job with progress, failure, retry, and an unstyled-original fallback.
- Build audit-friendly state transitions, e.g. `draft -> scheduled -> eligible -> opened`, with separate cancellation, expiry, and deletion semantics.

## Testing expectations

Every change affecting unlocks must include tests for relevant edge cases:

- birthdays and scheduled dates across time zones and daylight-saving transitions;
- late or duplicated background jobs;
- device clock changes and missed notifications;
- recipients with no location permission or no connectivity;
- location boundary ambiguity and stale readings;
- hidden, pinned, and foldered Memory Box cards;
- sender edits, cancellation, deletion, and recipient access checks.

Use deterministic clocks and location fixtures in tests. Do not depend on real time, live GPS, or external image APIs in automated tests.

## Security baseline

- Enforce authentication and recipient-level authorisation for every postcard and Memory Box action.
- Use signed, short-lived access to private media; do not make image uploads publicly enumerable.
- Rate-limit invitation, share, upload, and unlock-related endpoints.
- Keep secrets in environment configuration, never in source control, client bundles, test fixtures, or logs.
- Review schema migrations, access rules, and API changes for cross-family data leakage.

## Change workflow

Before implementing a feature, state which user journey and unlock rule it supports. Keep changes narrowly scoped, update tests and relevant documentation, and verify the primary birthday/scheduled-unlock path is not affected.

For any change to dates, time zones, notifications, location, permissions, family membership, media access, or deletion, include a short note in the PR/commit description covering failure modes and privacy impact.

## Definition of done

A feature is complete when it is accessible, privacy-reviewed, tested for failure states, observable without exposing sensitive data, and does not weaken the core scheduled-unlock promise.
