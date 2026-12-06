# Web app

A budgeting app with two independent TypeScript projects:

- [frontend/](./frontend): Next.js UI and same-origin `/api/*` proxy.
- [backend/](./backend): Fastify REST API with Better Auth and PostgreSQL.
- [compose.yaml](./compose.yaml): container builds, database, and migration runner.

Use Node.js **22.12 or newer** and run npm commands in the relevant project
directory. Authentication has a frontend UI; transactions and budgets are
currently API-only.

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

The root environment example selects `compose.yaml` and `compose.dev.yaml`
through `COMPOSE_FILE` and `COMPOSE_PATH_SEPARATOR`. The development override
publishes frontend port 3000 and database port 5432 on localhost only. The base
configuration publishes no ports; deployments need their own ingress or override.
Explicit `-f` arguments override `COMPOSE_FILE`.

Compose waits for PostgreSQL, runs migrations, then starts the apps. A failed
migration blocks backend startup; inspect `docker compose logs migrate backend`.
These images do not provide development hot reload.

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
| Budget item groups | `/api/monthly-budgets/:budgetId/groups` | `{"name":"Housing"}` | `/api/budget-item-groups/:id` |
| Budget items | `/api/budget-item-groups/:groupId/items` | `{"name":"Rent","type":"debit","amount":"1250.00"}` | `/api/budget-items/:id` |

GET returns `200` with an array under `transactions`, `monthlyBudgets`, `groups`,
or `items`. POST returns `201` with the created resource under `transaction`,
`monthlyBudget`, `group`, or `item`, including its generated UUID. Groups include
`monthlyBudgetId`; items include `groupId`. DELETE returns `204` with no body.
Transactions include nullable `budgetItemId`, initially `null`. Use
`PATCH /api/transactions/:id` with `{"budgetItemId":"budget-item-uuid"}` to set or
replace the category, or `{"budgetItemId":null}` to clear it. PATCH returns
`200 {"transaction":{...}}`; both resources must be owned by the signed-in user.
Categories may span months and credit/debit types.

- Transaction dates are calendar dates in `YYYY-MM-DD`, years 0001-9999.
  Description is required but may be blank.
- Budget year/month are integers: year 1-9999, month 1-12. Each user may have
  only one budget per period; duplicates return `409`.
- Group/item names are trimmed and must not be blank. Duplicate names are allowed.
- Type is `credit` (earned) or `debit` (spent). Amounts are decimal **strings**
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

**Deletion is permanent:** deleting a budget deletes its groups and items;
deleting a group deletes its items. Deleting an item (directly or through its
parents) clears affected transaction categories, never deleting the transactions.

## Validation

From [frontend/](./frontend): `npm run lint` and `npm run build`.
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

The budgeting API supports list/create/delete and transaction categorization:
no other editing, split categorization, pagination, or spending/balance calculations.

Password recovery, email verification/delivery, rate limiting, OAuth, roles, and
account management UI are not implemented. Better Auth's rate limiter is
explicitly disabled, including in production.

Do not publicly deploy without follow-up hardening. The pinned frontend
dependencies also report security advisories; address upgrades before deployment.
