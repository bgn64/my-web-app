# Web app

This repository contains two independent TypeScript projects:

- [frontend/](./frontend): the existing Next.js application.
- [backend/](./backend): a Fastify REST API running on Node.js.
- [compose.yaml](./compose.yaml): builds and runs both as separate containers.

Each project has its own dependencies, lockfile, and build commands. Run npm
commands from the relevant project directory rather than the repository root.

## Local development

Use Node.js 22. In one terminal:

```powershell
cd backend
npm ci
npm run dev
```

In another terminal, starting from the repository root:

```powershell
cd frontend
npm ci
npm run dev
```

Open http://localhost:3000. The backend listens on port 8080.
The existing frontend environment file has moved with the app into `frontend/`.
To customize the API address, set `BACKEND_URL` in `frontend/.env.local`;
see [frontend/.env.example](./frontend/.env.example). It defaults to
`http://localhost:8080` for local development.

## API requests

Browser code calls relative paths, such as `fetch("/api/health")`.
Next.js rewrites all `/api/*` requests to the backend, preserving the `/api`
prefix, without requiring a Next.js Route Handler for each endpoint.
The health endpoint returns `{"status":"ok"}`.

Next.js server code can call the backend directly using `BACKEND_URL`.
Do not prefix this variable with `NEXT_PUBLIC_` or put secrets in frontend code.
The backend is responsible for validation, authentication, and authorization;
the starter health endpoint is public.

## Containers

With Docker running, from the repository root:

```powershell
docker compose up --build -d
```

Open http://localhost:3000 or http://localhost:3000/api/health.
Only the frontend port is published, bound to the local machine. The backend is
reachable by the frontend at `http://backend:8080` on the Compose network.
Compose waits for the backend health check before starting the frontend.
The images run production builds, not development servers with hot reload.

The rewrite destination is baked into the frontend build. Compose supplies
`BACKEND_URL` both at build time (for rewrites) and runtime (for server code).
If the backend address changes, update both values in
[compose.yaml](./compose.yaml) and rebuild the frontend image.
Local environment files are excluded from Docker builds.

Stop the containers:

```powershell
docker compose down
```

## Validation

From `frontend/`:

```powershell
npm run lint
npm run build
```

From `backend/`:

```powershell
npm test
npm run build
```
