# Tee Time

A mobile-first golf scorecard built with Next.js, Better Auth, and PostgreSQL, using Tee Time's navy-and-mint Night styling.

## Application structure

Routes and their private UI live together under `app`; shared presentation is in `app/_components`.
Runtime database access is centralized under `server`, organized by resource:
`accounts` owns Better Auth and session lookup, `courses` owns catalog/scorecard data, and
`rounds` owns rounds, players, scores, and stats; `feedback` owns user submissions.
Use each resource's `queries.ts` and
`commands.ts` APIs; `_internal` modules and `server/db.ts` are not application entry points.
These APIs resolve the current session and enforce access rules themselves.

Public resource contracts live in `shared/accounts`, `shared/courses`, and `shared/rounds`.
Read models have readonly properties and nested collections; this is a TypeScript contract,
not runtime freezing. Shared also contains reusable golf calculations and domain rules,
while ID parsing lives in `shared/parse-id.ts`. UI drafts remain separately editable.
Database query-result types, stored snapshot validation, database-to-model mapping, and
provider normalization belong to each resource's `server/<resource>/_internal` modules.
Queries return the public models directly; callers never need to parse database shapes.
Account queries expose only the current user's ID, name, and email, not Better Auth's raw
session records. Better Auth's own HTTP handlers keep their provider-defined contracts.

`app/_lib` contains the browser auth client and page-level sign-in redirect helper.
The Server Actions in `app/(app)/actions.ts` delegate writes to resource commands, then
revalidate pages after successful commits. Route handlers retain HTTP concerns and Server
Components call resource queries directly. ESLint enforces these import boundaries.
The existing `tests` directory exercises resource behavior and route-local behavior.

Migrations and catalog scripts remain separate from the runtime API. The sample seed shares
the course resource's Node-compatible transaction-scoped scorecard writer; it does not use
request sessions or the authenticated application API.

The scoring route's `RoundScoring` component coordinates selection, saving, and round completion.
Its private components separate hole navigation, player rows, score entry, save status, and close
confirmation. The read-only `RoundScorecardTable` stays shared by active and completed round views.

## Setup

Copy [.env.example](./.env.example) to `.env`, fill in `PGPASSWORD` and a long, unique `BETTER_AUTH_SECRET`, and set `BETTER_AUTH_URL` to the application's actual origin. Keep `.env` out of version control. If updating an existing `.env`, use `PGPASSWORD` in place of `POSTGRES_PASSWORD`.

Keep `COMPOSE_FILE` and `COMPOSE_PATH_SEPARATOR` from the example. They let `APP_ENV` select the Compose override without `-f` flags: `development` publishes PostgreSQL on `127.0.0.1:5432`, while `production` (the default if `APP_ENV` is unset) leaves it reachable only on the Docker network.

### Local development

Run PostgreSQL in Docker and Next.js on your machine for Fast Refresh:

```bash
npm ci
docker compose up -d --wait db
docker compose run --rm --build migrate
docker compose run --rm migrate npm run catalog:import
npm run dev
```

Next.js reads `.env` directly and connects to PostgreSQL at `127.0.0.1:5432`. Compose uses the same database name, user, and password, but its services connect to `db:5432`. Run the migration command again after adding migrations. If you run migration or catalog npm scripts directly on the host instead, export the `PG*` variables first; those scripts don't load `.env` automatically.

For design previews, set `APP_ENV=development`, run `npm run dev`, and open `/mockups`.

### Full Docker stack

Set `APP_ENV=production` for deployments and run `docker compose up --build`. Compose runs schema migrations before starting the web app. Populate the catalog explicitly with `docker compose run --rm --build migrate npm run catalog:import`. `APP_ENV` controls development-only features separately from `NODE_ENV`; the web container still runs an optimized build.

Schema migrations create empty golf tables. The separate import command loads a frozen US catalog of **15,667 courses** from [data/course-catalog.json](./data/course-catalog.json), without requiring internet access. It validates the whole file and applies it transactionally, inserting missing courses and updating changed metadata by provider/external ID. Internal course IDs, cached scorecards, and round snapshots are preserved. Identical imports report unchanged entries; entries absent from the file are not deleted. Reimporting restores catalog metadata edited locally and reinserts entries deleted locally, without reconnecting historical rounds to newly inserted IDs. Course editing and automatic synchronization are not included.

**Existing databases:** Changing `PGDATABASE`, `PGUSER`, or `PGPASSWORD` does not rename the database or role or change the password in an initialized volume. If you need to keep your data, back it up and plan the database changes separately before switching settings. For disposable development data, use a fresh volume, then migrate and import. Removing the old volume deletes all local accounts and rounds; restarting or removing only its container does not. Do not run the rewritten golf migration history against a database that already ran the older migrations.

## Feedback

Signed-in users can choose **Send Feedback** from the avatar menu and send up to 2,000 characters.
Submissions can't be viewed, edited, or deleted in the app. If an account is deleted, its feedback
text is retained without the account link.

After running migrations, operators with database access can export feedback as plain text, newest
first. On the host, export the same `PG*` variables used for migration, then run:

```bash
npm run --silent feedback:dump > feedback.txt
```

With Docker Compose, run:

```bash
docker compose run --rm --build -T migrate npm run --silent feedback:dump > feedback.txt
```

The export contains timestamps, current account contact details where available, and user-entered
text. Treat the output as private and don't commit it.

## Course data

### Sample courses for offline testing

After migrations, run `npm run catalog:sample` with the same `PG*` settings as `catalog:import`.
With Docker Compose, run `docker compose run --rm --build migrate npm run catalog:sample`.
In the course picker, search **Pine Hollow** (9 holes) or **Meadow Ridge** (18 holes).
They use illustrative locations of **Bend, OR, US** and **Asheville, NC, US**, respectively; they are
fictional courses, not listings for real facilities. Both have complete scorecards with pars, handicap
ranks, two tees, yardages, and ratings. Starting a round
on either course does not call OpenGolfAPI; the app still needs its local database.

The sample seed does not require the real catalog and can coexist with it. Rerunning the command keeps
existing sample scorecards, updates changed sample names and location fields, and restores missing scorecards.
Names and city/state/country fields follow the production catalog conventions; `provider = 'sample'`
identifies samples without decorating their names.
Existing rounds keep their original course snapshots; start a new round to see updated names and locations.
The command does not create accounts, rounds, or personal stats.

The database separates discovery (`courses`), reusable scorecard details (`course_scorecards`, `course_holes`, `course_tees`, `course_yardages`, `course_tee_ratings`), and played rounds (`golf_rounds`, `round_players`, `round_scores`, `round_player_stats`, `round_stat_values`). Catalog metadata owns course name/location; hydration never overwrites it. Physical tees share yardages across separate gender-specific rating records.

The course picker searches names and locations on the server, returning 50 entries per page. It displays only catalog metadata, never hole counts or cache status; catalog queries do not read reusable scorecards. Unreliable bulk hole counts are not imported. Browsing does not fetch details. **Start round** calls the centralized server-only `requireCourseScorecard` service, which fetches `https://api.opengolfapi.org/api/v1/courses/{id}` only when there is no successful cached scorecard.

Hydration requires a declared 9- or 18-hole layout with exactly one record for each expected hole number, valid pars, unique handicap ranks in the 1–18 range, and at least one tee with yardages for every hole. Valid integer hole numbers beyond the declared count are ignored with a recorded/logged warning, regardless of array order. Missing/duplicate expected holes and malformed hole numbers still fail; we do not blindly take the first array entries. Incomplete tees remain unavailable. Ratings, slopes, and descriptive/GPS information are optional; future features must check their own required capabilities. Conflicting course par is rejected; tee yardage totals are calculated from the holes, with upstream aggregate discrepancies logged. The original, unmodified detail response is retained in the reusable cache.

Successful details are stored atomically and cached indefinitely. Failures are **not cached**: retrying can immediately fetch again. Provider, validation, or persistence failures prevent round creation and show an explicit error. There is no scheduled refresh or cache expiry, and existing rounds never depend on the provider being online.

Starting a round copies course name/location and the complete normalized golf scorecard into an immutable, versioned JSONB snapshot on `golf_rounds`: all holes, physical tees (including unavailable tees and their available yardages), gender-specific ratings, colors, slopes, pars, and totals. Provider raw responses, diagnostics, timestamps, and additional catalog metadata are not copied. `round_scores` stores each player's mutable strokes per hole, linked to their `round_players` entry. Round display reads the snapshot plus those scores, never live course details. Updating catalog metadata or reusable details cannot change an existing active/completed round. Deleting a course cascades its reusable details and sets historical round references to null; snapshots and scores survive. An explicit reusable-scorecard refresh feature is deferred.

### Catalog provenance and licensing

Contains data from **[OpenGolfAPI](https://opengolfapi.org)** and **[OpenStreetMap contributors](https://www.openstreetmap.org/copyright)**, licensed under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Preserve attribution and review share-alike obligations before distributing a derived catalog database. Personal score data is separate from the catalog.

The JSON catalog records the original pinned CSV revision, source URL, SHA256, row count, and attribution/license in its provenance. The checksum identifies the original CSV, not the reshaped JSON. Deployment reads the checked-in JSON without downloading the CSV. Update the JSON and re-run the import command to apply reviewed catalog metadata changes; no data migration is required.

## Playing

Create an account or sign in, then use **Play** to select a course and start a round. An account can have one active round. Pick **1–11 strokes** in the hole editor or choose **No score** to leave the hole blank. Scores already recorded above 11 stay on the scorecard unless you replace or clear them. Changes are saved online; retry if a save fails. All tee yardages are shown without requiring a tee selection.

Scores and totals update immediately, and scoring and hole navigation remain available while saves run quietly in the background. Saves run one at a time, keeping only the latest pending score per player and hole. A failure pauses saving and shows Retry; edits remain visible and can still be changed. Retry saves the latest unsaved scores across all players and holes. Finishing or opening round settings waits for all scores to save; a failed save keeps you on scoring. Confirmed discarding waits for any in-flight save, then abandons queued edits and deletes the round. Leaving with unsaved changes prompts a warning. The queue is held in memory, not persisted for offline use.

Fresh scoring visits open on hole 1 with a read-only scorecard showing the selected front or back nine and
highlighting the current hole; player rows use initials with full names available to assistive technology.
Use the **Previous hole** and **Next hole** arrows beside the current hole's number, par, and handicap
below the table to change holes; moving between holes 9 and 10 switches
nines. Each golfer's row shows an initials avatar, their name with running stroke/to-par totals
underneath, and the current hole's score (a dash when unscored). Tap that score to open the editor, which identifies
the hole's number, par, and handicap above the same golfer row, without navigation or edit controls.
**Done** or Escape returns to the same selected hole.
Holes do not advance automatically, and you can move on without entering a score.

The scoring screen replaces bottom navigation with **Round settings** (gear), **Finish round**, and
**Discard round** controls. Round settings lists the owner and up to three guests. Add guests using
the dashed **Add Player** row; enter a plain-text name (1-80 characters after trimming),
with no account required. Duplicate names are allowed. Names cannot be edited; remove the guest
using the trash-can button and add them again with the intended name, starting with blank scores.
Guests can be added or removed at any point
in an active round. New guests start with every hole blank, including earlier holes. Removal requires
confirmation; that guest's scores are permanently deleted only when settings are saved. The owner
cannot be removed here; their name is managed through their account. Player changes stay in a local
draft until the footer **Save** button commits them together and returns to the selected hole. The header back arrow leaves without
saving and asks before discarding a changed draft; refresh/close also warns about unsaved changes.
A failed save keeps the draft available for retry. If players changed elsewhere, saving is rejected
instead of overwriting that newer roster. Each player has independent scores and totals.

Each player can configure optional round-specific stats using their dotted **Add Stat** row.
Enter a plain-text name (1–80 characters after trimming) and choose **Numerical** or **Yes / No**.
Duplicate names are allowed; each stat is independent. Names and types cannot be edited.
Stat additions/removals share the settings draft and **Save** button; removal requires confirmation
and deletes that stat's values only on Save. Removing a guest also deletes their stats.
New stats start blank on every hole, including holes already played. Saved stat changes appear
immediately when you return to scoring, including in owner-only rounds.

Stats appear as rows beneath their player in active and completed scorecards, with shortened
labels and full accessible names. Edit them in the existing player/hole score sheet:
tap a blank numeric value to enter 0, then tap to increment up to 99; tap a blank Yes / No
value to enter a check, then tap to toggle check/cross. The separate clear button returns
either type to blank. Zero and a cross are entered values, not blanks.
Stats autosave and retry alongside strokes; finishing and opening settings wait for both.
Each OUT/IN stat total appears only after every hole in that nine has a value for that stat.
Numerical totals sum values; Yes / No totals count checks. Stats do not affect stroke totals
or prevent finishing an incomplete round. Presets and cross-round stat aggregation are not included.

Finish a round even if some players' holes are blank, or discard the entire active round. Completed
rounds appear under **Rounds** and show every remaining player's scorecard and totals without editing
controls. Play and Rounds overview cards stay focused on the owner's score. Stroke subtotals and
relative-to-par values include only scored holes. Round scorecards retain snapshots of course details
from when the round started. Offline play, guest account linking/invitations,
course management, and editing completed rounds are not included.

The additive multiplayer migration assigns all existing active and completed scores to the owner
without changing course snapshots. Apply it with the normal migration command before running the
updated app. Reverting it is blocked while guest participants exist, to prevent silent score loss.
The additive stats migration also preserves existing rounds and their scores; apply it before
running the stats-enabled app. Reverting stat storage is blocked while stat definitions exist.

## Checks

Run `npm run lint`, `npm test`, and `npm run build`. Database tests are skipped by default; to run them, migrate a fresh dedicated test database, point the `PG*` variables at it, and set `FAIRWAY_TEST_DB=1` before running `npm test`. They create and clean up their own catalog/round fixtures and do not require the full catalog import. Persistence-failure tests temporarily add a database constraint or inject a failing write. Never point them at your development or production database. Automated hydration tests use controlled provider responses, not live API availability. Separately verify `catalog:import` against the test database to exercise the full checked-in catalog.
