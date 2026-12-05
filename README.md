# Web app

Two independent TypeScript projects:

- [frontend/](./frontend): Next.js UI and same-origin `/api/*` proxy.
- [backend/](./backend): Fastify REST API with Better Auth and PostgreSQL.
- [compose.yaml](./compose.yaml): production builds of both apps, a PostgreSQL
  database, and a one-shot auth migration runner.

Run npm commands in the relevant project directory. Use Node.js **22.12 or
newer** (the containers use Node.js 22).

## Initial configuration

From the repository root, copy [.env.example](./.env.example) to `.env`.
Generate **two different values** by running this command twice:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set `POSTGRES_PASSWORD` to one value and `BETTER_AUTH_SECRET` to the other.
Keep the auth secret stable across restarts. It must contain at least 32
characters; losing/changing it invalidates existing session cookies.
Never commit either value. Environment files are ignored and excluded from
Docker build contexts.

`BETTER_AUTH_URL` is the **public frontend origin**, defaulting to
`http://localhost:3000`. It must not be the backend's internal container URL.
Non-localhost origins require HTTPS. Trusted origins and secure-cookie behavior
are derived from this configured origin, not arbitrary request headers.

## Run with Docker

The root environment example sets `COMPOSE_PATH_SEPARATOR=;` and
`COMPOSE_FILE=compose.yaml;compose.dev.yaml`. After copying it to `.env`,
Compose automatically loads the development override using the explicit
separator on any platform.

With Docker running, from the repository root:

```powershell
docker compose up --build -d
```

Open http://localhost:3000. Use **Create account** to register with email,
username, and password. Registration signs you in automatically. Use **Log out**
to end the current session, or **Log in** to sign in with username/password.

The base Compose file publishes no host ports. The development override
publishes frontend port 3000 and database port 5432, both bound to localhost.
For deployment, supply an explicit ingress/reverse proxy or deployment override.
Explicit `-f` arguments take precedence over `COMPOSE_FILE`; use
`docker compose -f compose.yaml ...` to select only the base configuration.
Compose starts
PostgreSQL, waits for its health check, runs migrations, then starts the backend
and frontend. If migration fails, the backend does not start. Diagnose failures
with `docker compose logs migrate backend`.

The database uses a named volume.
`docker compose down` stops/removes containers
but retains accounts and sessions. Removing the database volume destroys them.
Changing `POSTGRES_PASSWORD` in an environment file does not change the password
inside an already-initialized database.

To apply pending migrations explicitly:

```powershell
docker compose run --rm migrate
```

The CLI is version-pinned and included only in the migration image, not the
production API image. These images do not provide development hot reload.

### Database migrations

`npm run db:migrate` runs two steps in order, stopping if either fails:

1. `npm run db:migrate:auth`: Better Auth's schema migrations.
2. `npm run db:migrate:app`: versioned application SQL migrations with
   node-pg-migrate.

Compose's one-shot `migrate` service runs this combined command before the API
starts. Application migrations live in [backend/migrations/](./backend/migrations)
and are recorded in `app_migrations`. Pending migrations execute in a transaction
with advisory locking; already-applied migrations are not re-run.
Keep applied migration files unchanged and add a new migration for later changes.
The first application migration creates the user-owned `transactions` table,
which references Better Auth's user IDs.

To scaffold a future application migration, from `backend/`:

```powershell
npx node-pg-migrate create describe-your-change --migration-file-language sql
```

Fill in its SQL, then run `npm run db:migrate`. Application-specific migrations
can be run alone with `npm run db:migrate:app` after the auth schema exists.
Rebuild the migration image when migration files or tools change:

```powershell
docker compose build migrate
docker compose run --rm migrate
```

### How auth migrations work

[backend/src/migration-auth.ts](./backend/src/migration-auth.ts) is the migration
CLI's configuration entry point, not a migration itself. It loads the backend
environment, creates a PostgreSQL pool, and exports an `auth` instance built
using the same [auth configuration](./backend/src/auth.ts) as the running API.
The CLI needs that instance to determine the schema required by Better Auth
and its username plugin.

`npm run db:migrate:auth` in `backend/` runs:

```powershell
auth migrate --config ./src/migration-auth.ts --yes
```

The CLI imports that file, inspects the configured database, and applies needed
schema changes. It does not start Fastify or the HTTP server. When the schema
already matches, there are no changes to apply.

This auth step manages Better Auth's schema only. Application tables are managed
by the separate versioned SQL migrations described above.

## Host development

Complete the root environment setup above, then publish only PostgreSQL to
localhost using [compose.dev.yaml](./compose.dev.yaml):

```powershell
docker compose -f compose.yaml -f compose.dev.yaml up -d database
```

Port 5432 must be available; change the override and backend `PGPORT` together
if it is not.

Copy [backend/.env.example](./backend/.env.example) to `backend/.env`.
Set `PGPASSWORD` and `BETTER_AUTH_SECRET` to match the root `.env`. The backend
explicitly loads its environment file; exported environment variables take
precedence. PostgreSQL uses individual `PG*` settings so passwords need not be
embedded in connection URLs.

In a terminal starting at the repository root:

```powershell
cd backend
npm ci
npm run db:migrate
npm run dev
```

In another terminal starting at the repository root:

```powershell
cd frontend
npm ci
npm run dev
```

The API listens on port 8080. Next.js defaults to
`BACKEND_URL=http://localhost:8080` for host development. Customize it in
`frontend/.env.local`; see [frontend/.env.example](./frontend/.env.example).
Keep the browser URL consistent with `BETTER_AUTH_URL` (including hostname and
port).

## Authentication and REST API

Browser requests use relative URLs, such as `fetch("/api/me")`, so cookies
remain same-origin and the backend need not be publicly exposed. Next.js server
code can call `BACKEND_URL` directly, but must explicitly forward the incoming
session cookie for authenticated requests. Do not expose server credentials
through `NEXT_PUBLIC_*` variables.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Public health check: `{"status":"ok"}` |
| `POST /api/auth/sign-up/email` | Register with `email`, `username`, `password`, and `name` (the UI supplies username as name; the server enforces that mapping) |
| `POST /api/auth/sign-in/username` | Log in with `username` and `password` |
| `POST /api/auth/sign-out` | Revoke current session and expire its cookies |
| `GET /api/auth/get-session` | Better Auth session/user response, or `null` when signed out |
| `GET /api/me` | Protected: `{"user":{"id":"...","email":"...","username":"..."}}`, or `401 {"error":"Unauthorized"}` |

Better Auth owns password hashing, credential/session storage, cookie signing,
and auth endpoint validation/error responses. Its username plugin builds on
email/password support; the UI exposes username login, not a separate email
login screen. Usernames are case-insensitive, 3-30 characters, and contain only
letters, numbers, underscores, and dots. Passwords must be 8-128 characters.

Sessions are database-backed, with a seven-day lifetime refreshed after a day
of activity. Session-cookie caching is disabled so logout/revocation is checked
against the database. Session-specific responses use `Cache-Control: no-store`.
Cookies are host-only, HttpOnly, SameSite=Lax, and Secure for HTTPS origins.
HTTP localhost is supported for both host development and local Compose.

Future protected backend routes should call `requireSession` from
[backend/src/auth-routes.ts](./backend/src/auth-routes.ts) and return immediately
when it rejects the request. Frontend UI state is not an authorization boundary.
Do not treat database/server failures as ordinary signed-out sessions.

The Next.js rewrite destination is baked into the frontend build. Compose sets
`BACKEND_URL=http://backend:8080` at both build and runtime. If that internal
address changes, update both settings in [compose.yaml](./compose.yaml) and
rebuild the frontend image.

## Budget transactions

All transaction endpoints require authentication and return
`Cache-Control: no-store`. Ownership always comes from the session; clients
cannot supply a user ID. A transaction contains only `id`, `date`, `description`,
`type`, and `amount`.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/transactions` | `200 {"transactions":[...]}` containing all of the user's saved transactions, ordered by date descending, then ID ascending. Empty list is `{"transactions":[]}`. |
| `POST /api/transactions` | `201 {"transaction":{...}}` containing the created transaction and its server-generated UUID. |
| `DELETE /api/transactions/:id` | Hard-delete an owned transaction: `204` with no body. Missing or another user's ID returns `404 {"error":"Transaction not found"}`. |

Example POST body:

```json
{
  "date": "2026-12-04",
  "description": "",
  "type": "debit",
  "amount": "125.50"
}
```

- Date must be a real calendar date in `YYYY-MM-DD`, years 0001-9999. Past and
  future dates are allowed. Dates are not converted to timestamps/timezones.
- Description is a required string; blank and whitespace-only values are
  allowed and preserved.
- Type is `credit` (earned) or `debit` (spent).
- Amount is a strictly positive decimal **string** with exactly two decimal
  places, from `"0.01"` to `"9999999999.99"`. JSON numbers, negative/zero amounts,
  leading zeros, exponent notation, and extra decimal places are rejected.
  PostgreSQL stores exact NUMERIC values; JavaScript floating-point conversion
  is not used. This slice assumes one implicit currency.
- No check numbers are supported. Unknown fields, missing fields, invalid dates,
  invalid types/amounts, and malformed delete UUIDs return `400`.
- Missing/invalid sessions return `401`. Cross-user deletion is indistinguishable
  from deletion of a nonexistent ID.
- POST/DELETE reject a supplied Origin other than `BETTER_AUTH_URL`, including
  `"null"`, and reject explicit `Sec-Fetch-Site: cross-site`. Non-browser clients
  may omit Origin, but must still send the session cookie. GET does not mutate
  transactions. Backend errors remain errors, not empty-list/success fallbacks.

No budgeting frontend UI, editing, categories, filtering, pagination, or balance
calculations are included yet.

## Validation

From `frontend/`: `npm run lint` and `npm run build`.
From `backend/`: `npm test` and `npm run build`.

Database-backed auth and transaction tests are separate from the
database-independent health test. Start the localhost-published database as described under host development,
then create a **dedicated disposable test database**:

```powershell
docker compose exec database psql -U webapp -d postgres -c "CREATE DATABASE webapp_auth_test;"
```

From `backend/`, replacing the password placeholder with the matching database
password (URL-encoded if necessary):

```powershell
$env:TEST_DATABASE_URL = "postgresql://webapp:<password>@localhost:5432/webapp_auth_test"
npm run test:integration
```

The test command refuses database names not ending in `_test`. It applies auth
and application migrations once before running both integration suites, uses
unique test accounts, and deletes those accounts and their transactions afterward;
it never truncates the database. Do not point it at application data. A missing
test URL fails with setup instructions rather than silently skipping tests.

## Deliberately deferred

This first slice does **not** implement password recovery, email verification,
email delivery, rate limiting, OAuth, roles, profile editing, or account
management UI. Better Auth's built-in rate limiter is explicitly disabled, even
in production mode. Normal password validation and origin/CSRF protections
remain enabled.

Do not publicly deploy this limited setup without follow-up hardening. The
existing pinned frontend dependencies also report security advisories; handle
those upgrades separately before a public deployment.
