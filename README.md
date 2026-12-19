# Web app

A budgeting app with two independent TypeScript projects:

- [frontend/](./frontend): Next.js UI and same-origin `/api/*` proxy.
- [backend/](./backend): Fastify REST API with Better Auth and PostgreSQL.
- [compose.yaml](./compose.yaml): container builds, database, and migration runner.

Use Node.js **22.12 or newer** and run npm commands in the relevant project
directory. The frontend includes account registration/login, monthly budget
planning, and CSV transaction import with a paginated transaction history.

Frontend components live in the nearest owning route's `_components` folder.
The `(protected)` layout owns the app shell and account controls; app-level
`_components` contains only components shared across routes. Shared helpers
remain in `app/_lib`.

## Configuration

Copy [.env.example](./.env.example) to `.env` in the repository root.
Generate two different secrets on Linux/macOS by running this command twice:

```bash
openssl rand -hex 32
```

On Windows, or with Node.js installed on any platform, run this twice instead:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set `POSTGRES_PASSWORD` to one value and `BETTER_AUTH_SECRET` to the other.
Keep the auth secret stable across restarts; changing it invalidates sessions.
Never commit secrets. Environment files are ignored and excluded from Docker
build contexts.

`BETTER_AUTH_URL` must be the public frontend origin, normally
`http://localhost:3000`, not the backend's container address. Non-localhost
origins require HTTPS. For a home server, set it to the public HTTPS origin
served in front of the frontend container (for example,
`https://budget.example.com`).

## Run with Docker

With Docker running, from the repository root:

```powershell
docker compose up --build -d
```

Open http://localhost:3000. Register with email, username, and password;
registration signs you in automatically. Subsequent logins use username/password.
The app opens on Budget; the pinned sidebar also links to Transactions and
provides an account menu for logout.

Budget opens on the current month, with arrows to navigate months. Create an
empty budget or copy income items, spending groups/items, and planned amounts
from the immediately previous calendar month when available. Every budget has
an Income section first, even when empty; spending groups follow. Add items
where they belong, with no credit/debit selection, or use Add spending group.
Enter a name and press Enter or Add, or move focus outside the editor to create
it; leaving an empty draft cancels it. Escape/Cancel discards the draft.
New items have zero planned amount. Click a planned amount, item name, or
spending-group name to edit it, then Enter or move focus outside the editor to
persist; unchanged values close without saving. Escape discards changes.
Invalid values and failed saves retain the draft with an error. Cancel/Delete
actions do not auto-save the focused editor.
Trash icons delete items or spending groups after confirmation; deleting a
group also deletes its items. Assigned transactions remain but become
uncategorized. The fixed Income heading cannot be renamed or deleted.

Left to budget is planned income minus planned expenses. The backend aggregates
item actuals using exact decimal arithmetic; the frontend calculates remaining
and left to budget using exact cents. The group-header toggle
switches every group between Remaining and Received (Income) / Spent (spending).
Actuals include
all transactions assigned to those items, regardless of transaction date:
expenses net debits against credits, and income nets credits against debits.
Remaining is planned minus that net actual. Uncategorized imports do not affect
item actuals, and categorization UI is not included in this pass.

On Transactions, select a comma-separated UTF-8 CSV with the exact headers
`Date,No.,Description,Debit,Credit` in that order. Dates use MM/DD/YYYY; `No.`
is ignored. Each record requires exactly one nonzero debit or credit amount.
A negative amount reverses its transaction type. Review the
preview before Import. Records with parsing or validation issues are skipped,
with their record numbers and reasons shown; only valid records are submitted.
Unsupported headers, exceeded limits, or no valid records still block import.
Each import submits valid records as one atomic batch, with the existing
1,000-record CSV and 1 MiB serialized request limits. Previously imported CSV
rows are skipped as duplicates; identical rows within one file are kept. The
server hashes normalized fields and the row's occurrence number within the
file, so a valid identical purchase arriving alone in a later export may be
skipped. Import history records each successful import's file, time, submitted,
new, duplicate, and skipped counts, and valid transaction date range. If a
request's outcome is uncertain, check the transaction and import histories
before retrying. Transaction history displays 50 rows at a time with Load more.

The Compose configuration publishes frontend port 3000 and database port 5432
on localhost only. If your existing root `.env` contains `COMPOSE_FILE` or
`COMPOSE_PATH_SEPARATOR` entries from the previous configuration, remove them.

Compose waits for PostgreSQL, runs migrations, then starts the apps. A failed
migration blocks backend startup; inspect `docker compose logs migrate backend`.
These images do not provide development hot reload.

`docker compose down` retains the database volume. Removing that volume destroys
all stored data. Changing `POSTGRES_PASSWORD` in `.env` does not change the
password of an already-initialized database.

## Deploy with a private registry

Local development uses [compose.yaml](./compose.yaml) and the root
[.env.example](./.env.example), which does not need a registry. Publishing uses
[deploy.publish.yaml](./deploy.publish.yaml), a helper that includes
`compose.yaml` and tags the `frontend`, `backend`, and `migrate` images for a
registry. Use it only for building and pushing images, never to run the stack.

Set `IMAGE_REGISTRY` (registry hostname only, no `https://`) and `IMAGE_TAG`
(for example `0.1.0`) in the root `.env`; see the publishing section of
[.env.example](./.env.example). Because `deploy.publish.yaml` includes
`compose.yaml`, the local secrets must also be set there. To publish a release,
bump `IMAGE_TAG`, then from the repository root:

```powershell
docker compose -f deploy.publish.yaml build
docker compose -f deploy.publish.yaml push
```

Make sure you are signed in (`docker login`) and the registry is reachable
before publishing. Docker uses HTTPS for the registry unless it is configured
otherwise. Pushing the same `IMAGE_TAG` again overwrites that image in the
registry; bump `IMAGE_TAG` for each new release. Optionally also tag and push
each image as `latest` (see the comments in `deploy.publish.yaml`).

On the home server, copy the self-contained [deploy/](./deploy) folder
([compose.yaml](./deploy/compose.yaml) and
[.env.example](./deploy/.env.example) as `.env`). Set `POSTGRES_PASSWORD`,
`BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (the public HTTPS origin),
`IMAGE_REGISTRY`, and `IMAGE_TAG` to the published version in the server
`.env`, then run:

```bash
docker compose pull
docker compose up -d
```

The server pins the versioned tag rather than `latest`. To upgrade, change
`IMAGE_TAG` to the new version and run `docker compose pull` followed by
`docker compose up -d`. To roll back, change `IMAGE_TAG` back to a previously
published version and run the same commands. Migrations are forward-only, so an
older image may not work after a newer release has applied a migration.

The server Compose file does not build images. It runs `migrate` before starting
the backend and retains PostgreSQL data in the `postgres-data` volume. It
publishes the frontend on `127.0.0.1:3000` by default; put an HTTPS reverse proxy
in front of it (or set `FRONTEND_BIND`/`FRONTEND_PORT`) and make sure
`BETTER_AUTH_URL` matches the public HTTPS origin. The backend and database are
not published on the host. Swagger UI is off unless `ENABLE_SWAGGER_UI=true`.

The frontend's proxy target (`BACKEND_URL`) is baked into its image at build
time, so rebuild and publish if that address changes.

Plaid configuration is required for the backend runtime (not for migrations):
`PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV` (`sandbox`, `development`, or
`production`; default `sandbox`), and `PLAID_TOKEN_ENCRYPTION_KEY` (64 hex
characters). Optional: `PLAID_COUNTRY_CODES` (default `US`), `PLAID_CLIENT_NAME`,
and `PLAID_SYNC_INTERVAL_MINUTES`. Set the same values in the root `.env` for
local Compose or in the server `.env` for `deploy/compose.yaml`. Never expose
Plaid secrets through `NEXT_PUBLIC_*` variables.

## Host development

Complete the root configuration, then start only PostgreSQL:

```powershell
docker compose up -d database
```

Copy [backend/.env.example](./backend/.env.example) to `backend/.env`.
Set `PGPASSWORD`, `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL` to match the root
configuration. Exported environment variables take precedence.
If port 5432 is unavailable, change the Compose configuration and backend `PGPORT`.

In one terminal, from the repository root:

```powershell
cd backend
npm ci
npm run db:migrate
npm run dev
```

In another:

```powershell
cd frontend
npm ci
npm run dev
```

The API listens on port 8080. Next.js defaults to
`BACKEND_URL=http://localhost:8080`; customize it in `frontend/.env.local`
using [frontend/.env.example](./frontend/.env.example). The browser origin must
match `BETTER_AUTH_URL`.

## Database migrations

From [backend/](./backend), `npm run db:migrate` runs:

1. `db:migrate:auth`: Better Auth's schema migrations, configured by
   [migration-auth.ts](./backend/src/migration-auth.ts).
2. `db:migrate:app`: versioned SQL migrations in
   [backend/migrations/](./backend/migrations), recorded in `app_migrations`.

The combined command stops if either step fails. Application migrations use
transactions and advisory locking; already-applied files are not rerun.
Keep applied files unchanged and add new migrations for schema changes:

```powershell
npx node-pg-migrate create describe-your-change --migration-file-language sql
```

Fill in the SQL and run `npm run db:migrate`. Compose runs the same combined
command automatically. To rebuild the migration image and apply changes manually
from the repository root:

```powershell
docker compose build migrate
docker compose run --rm migrate
```

## REST API

For development, sign in through the app as usual, then open
<http://localhost:3000/api/docs> on the same origin. Swagger UI lists the app
endpoints, and **Try it out** sends real requests using your existing session
cookie, so writes can change development data. The OpenAPI JSON is at
`/api/docs/json`; it does not include Better Auth's own endpoints.

The Compose configuration enables Swagger UI. For host development, set
`ENABLE_SWAGGER_UI=true` in `backend/.env` and restart the backend. It is off by
default.

Browser requests use relative URLs such as `fetch("/api/me")`. Next.js proxies
them to the backend so session cookies remain same-origin. Server-side calls to
`BACKEND_URL` must explicitly forward the incoming session cookie. Never expose
server credentials through `NEXT_PUBLIC_*` variables.

Compose sets `BACKEND_URL=http://backend:8080`. The proxy destination is baked
into the frontend build; rebuild the frontend if that address changes.

### Authentication

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Public health check |
| `POST /api/auth/sign-up/email` | Register with `email`, `username`, `password`, and `name` (use username as name) |
| `POST /api/auth/sign-in/username` | Log in with `username` and `password` |
| `POST /api/auth/sign-out` | End the current session |
| `GET /api/auth/get-session` | Session/user response, or `null` when signed out |
| `GET /api/me` | Signed-in user's `id`, `email`, and `username` |

Usernames are case-insensitive, 3-30 characters, using letters, numbers,
underscores, and dots. Passwords must be 8-128 characters. Better Auth manages
credentials and database-backed sessions, which last seven days and refresh
after a day of activity. Cookies are HttpOnly, SameSite=Lax, and Secure on HTTPS.

### Transactions and budgets

All resource endpoints require a session and use `Cache-Control: no-store`.
Ownership comes from the session, never from client-supplied user IDs.

| Resource | List/create path | POST body | DELETE path |
| --- | --- | --- | --- |
| Accounts | `/api/accounts` | `{"name":"Checking"}` | `/api/accounts/:id` (manual accounts only) |
| Transactions | `/api/transactions` | `{"accountId":"account-uuid","date":"2026-12-04","description":"Groceries","type":"debit","amount":"125.50"}` | `/api/transactions/:id` |
| Monthly budgets | `/api/monthly-budgets` | `{"year":2026,"month":12}` | `/api/monthly-budgets/:id` |
| Spending groups | `/api/monthly-budgets/:budgetId/spending-groups` | `{"name":"Housing"}` | `/api/spending-groups/:id` |
| Spending items | `/api/spending-groups/:groupId/items` | `{"name":"Rent","amount":"1250.00"}` | `/api/budget-items/:id` |
| Income items (create) | `/api/monthly-budgets/:budgetId/income-group/items` | `{"name":"Salary","amount":"2000.00"}` | `/api/budget-items/:id` |

GET returns `200` with an array under `transactions`, `monthlyBudgets`, `spendingGroups`,
or `items`. POST returns `201` with the created resource under `transaction`,
`monthlyBudget`, `spendingGroup`, or `item`, including its generated UUID.
Groups and items include `monthlyBudgetId`; items also include nullable
`spendingGroupId` (null means income), and have no `type`.
DELETE returns `204` with no body.
Every transaction belongs to an owned account and includes `accountId`, `source`
(`manual`, `csv`, or `plaid`), and nullable `budgetItemId`, initially `null`.
`source` records where the transaction came from; external IDs and deduplication
fingerprints are never returned. Use
`PATCH /api/transactions/:id` with `{"budgetItemId":"budget-item-uuid"}` to set or
replace the category, or `{"budgetItemId":null}` to clear it. PATCH returns
`200 {"transaction":{...}}`; both resources must be owned by the signed-in user.
Categories may span months; either transaction type may be assigned to either item role.

`POST /api/transactions/imports` accepts `accountId`, `fileName`, `skippedCount`,
and 1-1,000 transaction rows (`date`, `description`, `type`, `amount`) as
`transactions` (subject to the API's 1 MiB request limit). The destination must
be an owned account. It returns `201 {"import":{...},"transactions":[...]}`
with only newly inserted transactions in input order, initially uncategorized,
and records the import summary (including `accountId`) even when every row is a
duplicate. CSV imports get `source = "csv"`; the server stores a private
deduplication fingerprint in `external_transaction_id` scoped to the
destination account, so identical rows in different accounts are distinct.
CSV parsing belongs to the frontend. Invalid imports return `400` with `errors`
containing the first validation error's `index` (zero-based, or `null` for
request-level errors), `path`, and `message`. `GET /api/transactions/imports?limit=50`
returns `{"imports":[...],"nextCursor":"opaque-value-or-null"}` newest first,
using the same cursor pagination pattern as transaction history.

### Plaid and accounts

Accounts are either `manual` (created through `POST /api/accounts`, used for CSV
imports) or `plaid` (created from Plaid accounts). Deleting a manual account
cascades to its transactions and CSV import history; Plaid accounts cannot be
deleted through `/api/accounts/:id`.

Plaid routes require a session and use the same Origin/CSRF protection:

| Endpoint | Purpose |
| --- | --- |
| `POST /api/plaid/link-token` | Create a short-lived Plaid Link token for the signed-in user |
| `POST /api/plaid/exchange` | Exchange a Link `publicToken`; stores the encrypted access token, upserts USD accounts, runs the initial sync, returns `201 {"connection":{...},"accounts":[...],"sync":{...},"warning":...}` |
| `GET /api/plaid/connections` | List the user's Plaid connections with accounts, `lastSyncedAt`, `nextDueAt`, and sanitized `lastError` |
| `GET /api/plaid/connections/:id` | One owned connection |
| `POST /api/plaid/connections/:id/sync` | Run `transactions/sync` now; returns `{"connection":{...},"sync":{"inserted","updated","removed","skipped","warnings"}}` |
| `DELETE /api/plaid/connections/:id` | Remove the Plaid Item (best effort) and delete its Plaid accounts and Plaid-imported transactions |

`GET /api/transactions` also accepts optional `accountId=...` to filter to one
owned account, with the same pagination and `404` behavior as `budgetId`.
POST bodies for manual transactions require `accountId`; `POST /api/transactions`
sets `source = "manual"` and no external ID.

Plaid sync uses `transactions/sync` with the stored cursor. Pages are applied in
one database transaction per page and the cursor is advanced only after that
page commits; on failure the previous cursor is retained and the next sync
retries. Pending Plaid transactions are skipped until posted. Plaid positive
amounts are debits and negative amounts are credits, converted to positive
two-decimal strings. Descriptions use `merchant_name`, falling back to `name`.
Modified transactions keep their local budget category; removed Plaid
transactions are deleted. Only USD accounts are supported; other-currency
accounts are skipped with a warning. A per-connection advisory lock prevents
concurrent syncs. The backend also polls due connections on
`PLAID_SYNC_INTERVAL_MINUTES` (default 60) and records sanitized errors.
Plaid access tokens are encrypted at rest with `PLAID_TOKEN_ENCRYPTION_KEY`
and are never returned by the API. Disconnecting a connection deletes its Plaid
accounts and Plaid transactions; manual and CSV data in manual accounts is
unaffected. There is no cross-source duplicate detection between CSV and Plaid.

`GET /api/transactions?limit=50` returns
`{"transactions":[...],"nextCursor":"opaque-value-or-null"}` (the terminal
`nextCursor` is JSON `null`). Follow a non-null cursor using `cursor=...`;
limits are 1-100, defaulting to 50 in paginated mode. Ordering remains date
descending then ID ascending. Optional `budgetId=...` filters to transactions
assigned to items in that owned budget, regardless of transaction date, and
also enables pagination. Missing/foreign budgets return `404`; malformed
queries/cursors return `400`. With no query parameters, the existing unpaginated
`{"transactions":[...]}` response remains unchanged. Pages are not a snapshot
across concurrent writes; reload after imports.

`GET /api/monthly-budgets/:budgetId/transactions?status=uncategorized&limit=50`
returns the same paginated shape for transactions dated in that budget's month.
`status` is `uncategorized` or `categorized`; any assigned item counts as
categorized, including one from another month. Optional `search` filters
descriptions by a case-insensitive literal substring. Each transaction also
includes nullable `budgetItemName`. Limits, cursors, and ownership match the
transaction pagination endpoint.

`GET /api/monthly-budgets/:id` returns the budget hierarchy:
`{"monthlyBudget":{...},"incomeGroup":{"monthlyBudgetId":"budget-uuid","items":[...]},"spendingGroups":[{...,"items":[...]}]}`.
Income is an implicit wrapper with no ID/name or stored group row, present even
when empty. It and spending-group items include `actualAmount`, a signed decimal
string with two decimal places (`"0.00"` when unassigned). Income nets credits
minus debits; spending nets debits minus credits, regardless of date. Totals may exceed the maximum
single transaction amount. The hierarchy and actuals use one database-query
snapshot. Missing/foreign
budgets return `404`. `GET /api/monthly-budgets/:budgetId/income-group` returns
`{"incomeGroup":{"monthlyBudgetId":"budget-uuid","items":[...]}}`, including item
actuals. Item POST/PATCH and spending-item list responses omit `actualAmount`.
`PATCH /api/budget-items/:id` accepts `{"amount":"125.00"}`, `{"name":"Rent"}`,
or both fields and returns `200 {"item":{...}}`, preserving the item's ID,
placement, transaction assignments, and any omitted fields. Empty patches
are rejected. `PATCH /api/spending-groups/:id` accepts `{"name":"Housing"}`
and returns `200 {"spendingGroup":{...}}`, preserving the group and its items.

Budget creation also accepts optional `copyFromBudgetId`:
`{"year":2027,"month":1,"copyFromBudgetId":"source-budget-uuid"}`. The source
must be owned and from the immediately preceding calendar month. Copying is
atomic, creates new group/item IDs, and copies names, placement, and planned amounts
but no transactions/assignments. The response is the ordinary
`201 {"monthlyBudget":{...}}`; wrong-period sources return `400`,
missing/foreign sources `404`, and existing target periods `409`.

- Transaction dates are calendar dates in `YYYY-MM-DD`, years 0001-9999.
  Description is required but may be blank.
- Budget year/month are integers: year 1-9999, month 1-12. Each user may have
  only one budget per period; duplicates return `409`.
- Group/item names are trimmed and must not be blank. Item names must be
  case-insensitively unique across each monthly budget; conflicts return `409`.
  Group names may be duplicated.
- Transaction type is `credit` (earned) or `debit` (spent); budget item role is
  inferred from placement, not a type field. Amounts are decimal **strings**
  with exactly two decimal places, no leading zeros, and a maximum of
  `"9999999999.99"`. Transactions must be positive; budget items may be `"0.00"`.
- Transactions sort by date descending, then ID ascending. Budgets sort by year
  and month descending; groups/items sort by ID ascending.
- Invalid or extra fields and malformed UUIDs return `400`; missing/invalid
  sessions return `401`. Missing or foreign resources/parents return `404`.
  An owned parent with no children returns an empty array.
- POST/PATCH/DELETE reject a supplied Origin differing from `BETTER_AUTH_URL` or
  explicit `Sec-Fetch-Site: cross-site` with `403`. Non-browser clients may omit
  Origin but still need the session cookie.

**Deletion is permanent:** deleting a budget deletes its income items, spending
groups, and spending items; deleting a spending group deletes only its spending
items, never converting them into income. Deleting an item (directly or through its
parents) clears affected transaction categories, never deleting the transactions.

## Validation

From [frontend/](./frontend): `npm test`, `npm run lint`, and `npm run build`.
From [backend/](./backend): `npm test` and `npm run build`.

Integration tests cover authentication, transactions, and budgets against
PostgreSQL. Start the database as described under host development, then create
a **dedicated disposable test database**:

```powershell
docker compose exec database psql -U webapp -d postgres -c "CREATE DATABASE webapp_test;"
```

From the backend directory, using the matching password (URL-encoded if needed):

```powershell
$env:TEST_DATABASE_URL = "postgresql://webapp:<password>@localhost:5432/webapp_test"
npm run test:integration
```

The command requires a database name ending in `_test`, applies migrations, and
cleans up its unique test accounts and their owned data without truncating tables.
Never point it at application data.

## Current limits

The budgeting API supports list/create/delete, name and planned amount editing,
previous-month copying, implicit Income and spending groups, budget detail with aggregated actuals, cursor pagination,
and transaction categorization. Remaining and left-to-budget calculations
belong to the frontend. Split categorization and reordering are not included.

Password recovery, email verification/delivery, rate limiting, OAuth, roles, and
account management UI are not implemented. Better Auth's rate limiter is
explicitly disabled, including in production.

Do not publicly deploy without follow-up hardening. The pinned frontend
dependencies also report security advisories; address upgrades before deployment.


