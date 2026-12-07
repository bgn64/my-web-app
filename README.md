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
Generate two different secrets by running this command twice:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set `POSTGRES_PASSWORD` to one value and `BETTER_AUTH_SECRET` to the other.
Keep the auth secret stable across restarts; changing it invalidates sessions.
Never commit secrets. Environment files are ignored and excluded from Docker
build contexts.

`BETTER_AUTH_URL` must be the public frontend origin, normally
`http://localhost:3000`, not the backend's container address. Non-localhost
origins require HTTPS.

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

On Transactions, select a UTF-8 header CSV and map its date, description, and
amount columns. Choose an explicit date format and either a signed amount
(with reversible sign convention) or separate debit/credit columns. Separate
columns require exactly one nonzero positive amount per record. Review the
preview before Import. Records with parsing or validation issues are skipped,
with their record numbers and reasons shown; only valid records are submitted.
Header/mapping issues, exceeded limits, or no valid records still block import.
Each import submits valid records as one atomic batch, with the existing
1,000-record CSV and 1 MiB serialized request limits.
**Reimporting creates duplicates.** If a request's outcome is uncertain, check
the history before retrying. The history displays 50 rows at a time with Load more.

The root environment example selects `compose.yaml` and `compose.dev.yaml`
through `COMPOSE_FILE` and `COMPOSE_PATH_SEPARATOR`. The development override
publishes frontend port 3000 and database port 5432 on localhost only. The base
configuration publishes no ports; deployments need their own ingress or override.
Explicit `-f` arguments override `COMPOSE_FILE`.

Compose waits for PostgreSQL, runs migrations, then starts the apps. A failed
migration blocks backend startup; inspect `docker compose logs migrate backend`.
These images do not provide development hot reload.

The implicit Income/spending-group migration is a coordinated breaking update:
old `/groups` and `/budget-item-groups/*` routes are removed, and budget items
replace `type`/`groupId` with `monthlyBudgetId`/nullable `spendingGroupId`.
Existing credit items move to Income; IDs, assignments, and empty groups survive.
The migration is forward-only; exact downgrade requires a pre-migration backup.
For an existing local deployment, build first, then stop old application services
while migrating and recreate both applications:

```powershell
docker compose build backend migrate frontend
docker compose stop frontend backend
docker compose run --rm migrate
docker compose up -d --force-recreate backend frontend
```

Stop if a build or migration fails; do not start old binaries against the new
schema. The database service and volume remain intact.

`docker compose down` retains the database volume. Removing that volume destroys
all stored data. Changing `POSTGRES_PASSWORD` in `.env` does not change the
password of an already-initialized database.

## Host development

Complete the root configuration, then start only PostgreSQL:

```powershell
docker compose -f compose.yaml -f compose.dev.yaml up -d database
```

Copy [backend/.env.example](./backend/.env.example) to `backend/.env`.
Set `PGPASSWORD`, `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL` to match the root
configuration. Exported environment variables take precedence.
If port 5432 is unavailable, change the Compose override and backend `PGPORT`.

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
| Transactions | `/api/transactions` | `{"date":"2026-12-04","description":"Groceries","type":"debit","amount":"125.50"}` | `/api/transactions/:id` |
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
Transactions include nullable `budgetItemId`, initially `null`. Use
`PATCH /api/transactions/:id` with `{"budgetItemId":"budget-item-uuid"}` to set or
replace the category, or `{"budgetItemId":null}` to clear it. PATCH returns
`200 {"transaction":{...}}`; both resources must be owned by the signed-in user.
Categories may span months; either transaction type may be assigned to either item role.

`POST /api/transactions/bulk` accepts `{"transactions":[...]}` with 1-1,000
ordinary transaction POST bodies (subject to the API's 1 MiB request limit).
It creates the entire batch or none, returning `201 {"transactions":[...]}`
in input order, initially uncategorized. Invalid batches return `400` with
`errors` containing the first validation error's `index` (zero-based, or `null`
for batch-level errors), `path`, and `message`. Repeating an import creates
duplicates; CSV parsing belongs to the frontend.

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

The unique-item-name migration stops if existing monthly budgets contain
conflicting names. Before migrating, rename those items in the existing app or
using a controlled database update. To locate conflicts, run:

```sql
SELECT monthly_budget_id,
  lower(btrim(name, E' \t\n\r\f' || chr(11) || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')) AS normalized_name,
  count(*)
FROM budget_items GROUP BY monthly_budget_id, normalized_name HAVING count(*) > 1;
```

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
