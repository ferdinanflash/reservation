# Feature map: SvS Record

## Source map

- Main UI and data operations: `js/app-svs-record.js`.
- Main page markup: `index.html`.
- Translations: `lang.js` (keys use the `svsr_...` namespace).
- Styling: `style.css`.
- Database migration: `svs_record_migration.sql`.

## Data sources

1. Editable State 3475 record history is stored in `public.svs_records`.
2. The client loads rows ordered by `played_at DESC`, then `created_at DESC`.
3. Official State 3475 history is loaded through the `wos-svs-history` Supabase Edge Function. It proxies `GET https://api.whiteoutstats.com/v1/states/3475/svs/history` using the server-side `WOS_STATS_API_KEY` shared with TAL; the browser never receives the provider key.
4. The API provides season, opponent, prep and castle outcomes, prep scores, daily prep breakdowns, and pending castle results. The proxy uses a short in-memory cache.

## Database contract in migration

The migration defines `svs_records` with:
- `id` identity primary key
- `played_at` date
- `opponent_state` integer
- `prep_score` bigint
- `battle_score` bigint
- `result` text
- `notes` text
- `created_at` and `updated_at` timestamps

RLS allows public SELECT. Authenticated users are granted insert/update/delete by the policy named `President admins manage SvS records`; verify the exact policy predicate and current live DB policy before changing admin authorization.

## Realtime

The frontend subscribes to Postgres changes on `public.svs_records` and reloads the list.

## Change-impact checklist

- [ ] Preserve the distinction between Whiteout Stats official history and editable `svs_records`.
- [ ] Keep query sort order stable.
- [ ] Check CRUD validation and confirmation flows.
- [ ] Check President authorization and database policy; do not rely only on hidden UI controls.
- [ ] Check `svsr_...` translations across all 8 languages.
- [ ] Verify realtime refresh and error/empty states.
