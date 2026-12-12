# Quadra

Multilingual vocabulary for Korean, Japanese, and Chinese — desktop authoring + study, native iOS study, cloud sync.

Designed in **Vellum**: Field `#E9E9E6`, Card `#FBFBFA`, Oxblood `#6E2F2F`, Stone `#B5B2A9`, Ink `#1C1B1A`. Fraunces + Inter Tight.

## Monorepo

```
apps/web      Next.js desktop app (author + study)
apps/mobile  Expo iOS study app
packages/shared  Types, Anki SM-2, seed data
supabase/migrations  Postgres + Storage schema
```

## Quick start (desktop)

```bash
pnpm install
pnpm dev:web
```

Open [http://127.0.0.1:43127](http://127.0.0.1:43127).

Works offline with local seed decks (no API keys required). Progress is saved in the browser and mirrored to `apps/web/.data/store.json`.

## Cloud database (Supabase)

Without keys, Quadra stays on the local file store. To use your own cloud database:

1. Create a free project at [supabase.com](https://supabase.com).
2. In **SQL Editor → New query**, paste all of **`supabase/setup.sql`** and run it once. It creates the tables and the `quadra-media` storage bucket.
3. Copy `.env.example` to `apps/web/.env.local` and fill in, from **Project Settings → API Keys**:
   - `NEXT_PUBLIC_SUPABASE_URL` — the project URL
   - `SUPABASE_SECRET_KEY` — the secret key (`sb_secret_…`, or the legacy `service_role` key)
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — the publishable key (`sb_publishable_…`, or the legacy `anon` key); used for direct image uploads from the browser
4. Restart `pnpm dev:web`.

The sidebar shows **Cloud** when Supabase is connected. Decks, cards, Anki progress, reviews, settings, and media (audio + images) sync through `/api/store` and `/api/media`.

Every Supabase project is its own separate collection — a friend who sets up their own project starts with empty decks and never sees yours.

## Deploy (Vercel)

1. Import the repo in [Vercel](https://vercel.com/new) and set **Root Directory** to `apps/web` (the included `vercel.json` handles the pnpm monorepo install).
2. Add the same environment variables as above (plus `OPENAI_API_KEY` if you want generated audio).
3. Deploy, then open the URL on your phone and **Add to Home Screen** for app-style study.

> **There is no login.** Anyone who knows your deployment's URL can read and change your decks. Don't post the URL publicly.

## Images

- **Add card** and **Edit card** support image upload (png/jpg/webp/gif).
- Study shows the image on the **back** of the card with the target-language word.
- Anki `.apkg` import preserves images when the note HTML includes `<img>`.
- Files land in Supabase Storage (`quadra-media`) when configured, otherwise `apps/web/.data/media/`.

## iOS (Expo)

```bash
pnpm dev:mobile
```

Set `EXPO_PUBLIC_API_URL` to your machine’s LAN URL so the phone can reach the web API.

## Environment

| Variable | Required? | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | For cloud sync | Supabase project URL |
| `SUPABASE_SECRET_KEY` | For cloud sync | Server-side sync + media storage (`SUPABASE_SERVICE_ROLE_KEY` also accepted) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Recommended | Browser image uploads; server fallback if no secret key (`NEXT_PUBLIC_SUPABASE_ANON_KEY` also accepted) |
| `OPENAI_API_KEY` | Optional | Generated pronunciation audio for new cards + AI notes→cards. Without it, cards are saved without audio and study uses the device's built-in voice |
| `EXPO_PUBLIC_API_URL` | Mobile only | Web API base URL for the Expo app |
| `QUADRA_APP_URL` | Optional | Your deployment's URL, for AI agents that add cards (see `AGENTS.md`) |

## Features

- **Study** with **Anki SM-2** (learning steps `1m 10m`, graduate at 1 day)
- English on the front, target language + audio + image + example on the back
- **Today**, **Search** (Added today filter), **Settings**
- **Add card**, **Anki import**, **AI from notes**
- Desktop + iOS sync via `/api/store` → Supabase when configured

## Scripts

```bash
pnpm dev:web      # port 43127
pnpm dev:mobile
pnpm build
```
