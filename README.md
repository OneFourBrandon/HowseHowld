# HowseHowld

A mobile-first household PWA for chores, shared money, events, course
schedules, driveway coordination, peer-reviewed infractions, and reliable
server-authoritative deadlines.

## What is implemented

- One Supabase project for any number of isolated households
- Email magic-link admin accounts, anonymous share-code resident accounts, and optional later identity linking
- Household setup with address, feature selection, and owner-rotatable hashed share codes
- Per-task rotations, fixed/manual/one-off tasks, Toronto-time deadlines, reminders, completion, an admin-set flat fee for missed chores that is split between the other roommates, disputes, and peer voting
- Away mode with a required return date: roommates who are home cover the chores, rotations swap turns so each covered turn is made up later, and a chore pauses while everyone who does it is away
- Immutable double-entry expense ledger, multiple payers/beneficiaries, deterministic cent splitting, confirmed settlements, and receipt storage
- Receipt scanning for the admin: an AI model reads the items, discounts, tax and total from a photo, and items are dragged onto (or tapped for) the roommates who had them
- Household calendar, `.ics` file/URL import, full roommate course visibility, and recurring schedule preservation
- Versioned drag-and-drop driveway lineup, manual/course departures, blocker calculation, and targeted warnings
- Installable offline app shell, Web Push subscriptions, test delivery, dead-subscription cleanup, notification outbox, Cron processing, audit history, and demo mode

## Two designs

The app has two designs. The newer design, called **Slate** in the code, is the
default and is what everyone sees until they choose otherwise. The original
**Classic** design is switched on per device under Settings → Appearance →
Classic design, and switched off in the same place.

- The choice is stored in `localStorage` (`howsehowld:design`) and applied to
  `<html data-design>` before first paint. `src/lib/appearance.ts` owns it.
- Slate lives in `src/slate`. It has its own shell, overview and settings.
  Chores, Money, Calendar and Driveway keep their page logic and dialogs and
  swap only their layout.
- A device that chose Classic never loads Slate's stylesheet, shell or
  layouts. Slate's styles are scoped to `:root[data-design="slate"]` in
  `src/slate/slate.css`, so Classic is unaffected by them. (The service
  worker still precaches Slate's files along with the rest of the build.)
- Slate keeps its own theme, dark by default, separate from the Classic theme.

## Receipt scanning

Only the house admin sees **Scan receipt** in Money. It uses the admin's own API
key, from Anthropic or OpenRouter, added under Settings → Receipt scanning. Both
keys can be saved, and the provider and model switched at any time.

- Keys are encrypted in Supabase Vault. The browser never gets one back, only its
  last four characters. `scan-receipt` checks that the caller is the admin before
  the database hands it the key.
- The photo is sent to the chosen provider. It is also attached to the purchase as
  its receipt, like any other.
- `supabase/functions/scan-receipt/receipt.ts` holds the models, the instructions
  and the check of the answer. `src/lib/receipt.ts` does the splitting: discounts
  first, then tax and tips on the items they belong to, down to the exact cent.
- Receipt lines are often cryptic, so the model names each item in plain words and
  marks a name it is unsure of. The printed text stays visible under the name.
- When the items do not add up to the printed total, nothing can be posted until
  the difference is fixed or deliberately spread over the items.
- Demo mode has no key, so it reads every photo as the same sample receipt.

## Local development

Requirements: Node 24+, pnpm 11+, Docker Desktop.

```powershell
pnpm install
pnpm dev:stack
```

`dev:stack` is the single local full-stack entry point. When
`VITE_SUPABASE_URL` is absent, a placeholder, or localhost, it starts the
Supabase CLI stack first and then the Compose app. Stopping the run stops both
sets of containers without deleting their data. When the URL is a real hosted
Supabase URL, it starts only the app.

Development builds automatically use the standard local Supabase URL and
public local key when no values are configured. Production builds never use
those defaults and still require hosted environment variables.

Local auth emails appear in Mailpit at `http://127.0.0.1:54324`.
Anonymous Auth is enabled in the local Supabase configuration. A roommate can
join with the house share code and a display name without providing an email.

## Docker Compose and WebStorm

The Compose service itself runs the Vite development server with hot reload:

```powershell
docker compose up --build
```

Open `http://localhost:5173`. Supabase local development is managed by its CLI,
which generates its own Docker services from `supabase/config.toml`; it is not
duplicated inside `compose.yaml`.

In WebStorm, create an npm run configuration for `dev:stack` and use that
instead of the raw Compose configuration when you want the complete local
application. The WebStorm Stop button reaches the script cleanup block, which
stops both the app and local Supabase while preserving their volumes.

Running `docker compose up --build` directly remains app-only. This is useful
when `VITE_SUPABASE_URL` points at a hosted project.

## Verification

```powershell
pnpm test
pnpm lint
pnpm build
pnpm exec supabase db reset --local
pnpm exec supabase db lint --local --schema public,private --fail-on error
pnpm exec supabase test db supabase/tests/database --local
pnpm test:e2e
```

Install icons and the Android notification icon can be regenerated from
`public/favicon.svg` and `scripts/assets/notification-badge.svg` with `pnpm icons`.
The same checks run in `.github/workflows/ci.yml`.

The final physical-device gate must be completed on the actual three Android
phones and iPhone. On iOS, install from Safari to the Home Screen before
requesting notification permission. Web Push is best-effort and does not claim
to bypass Focus or silent mode.

## Production setup

1. Create one hosted Supabase project and run every migration. Do not create a
   separate Supabase project for each customer household.
2. Under Auth providers, enable **Allow anonymous sign-ins** and **Allow manual
   linking**. Enable Cloudflare Turnstile or hCaptcha before opening signups to
   the public; anonymous users otherwise create database records cheaply.
3. Configure Resend under Supabase Auth SMTP, copy the
   `supabase/templates/magic_link.html` content into the hosted Magic Link
   template, and add the final Vercel URL to Auth redirect URLs.
4. Sign in with the house admin email, create the house with its address and
   enabled features, then share the generated code with residents. House codes
   are stored only as SHA-256 hashes and can be rotated from Settings.
5. Generate one VAPID key pair. Add the values from
   `supabase/functions/.env.example` as Edge Function secrets.
6. Deploy `push-subscribe`, `push-dispatch`, `import-ics`, and `scan-receipt`.
7. Replace the URL and publishable-key placeholders in
   `supabase/setup_push_cron.sql` and run it once. It generates an encrypted
   dispatch credential in Vault; the Edge Function verifies it through a
   service-role-only database function. Check Cron run history for successful
   dispatches after setup.
8. Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and
   `VITE_VAPID_PUBLIC_KEY` to Vercel, then deploy the static Vite build.
9. Run Supabase database advisors and complete the four-device acceptance
   checklist before household rollout.

House-code accounts are device-based until the resident links an email or OAuth
identity. If they sign out, clear browser data, or change devices before linking
an identity, Supabase cannot recover that anonymous account. Schedule cleanup of
unjoined anonymous Auth users and monitor anonymous-signup rate limits.

Never expose the service-role key, VAPID private key, SMTP password, or
dispatcher secret through a `VITE_` environment variable.
