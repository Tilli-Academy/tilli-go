# Greenlight — Setup & Configuration Instructions

## Table of Contents

1. [Prerequisites](#prerequisites)
2. [Local Development Setup](#local-development-setup)
3. [Docker Production Setup](#docker-production-setup)
4. [Environment Variables](#environment-variables)
5. [Database Management](#database-management)
6. [Email Configuration](#email-configuration)
7. [Authentication](#authentication)
8. [Scheduler](#scheduler)
9. [Frontend Configuration](#frontend-configuration)
10. [Troubleshooting](#troubleshooting)

---

## Prerequisites

### Local Development

- **Node.js** 20+ (LTS recommended)
- **PostgreSQL** 16+
- **Redis** 7+
- **npm** 10+

### Docker

- **Docker** 24+
- **Docker Compose** v2+

---

## Local Development Setup

### 1. Install Dependencies

```bash
# Backend
cd backend && npm install

# Worker
cd ../worker && npm install

# Frontend
cd ../frontend && npm install
```

### 2. Configure Environment

Copy example files and customize:

```bash
cp backend/.env.example backend/.env
cp worker/.env.example worker/.env
```

At minimum, set these values in **both** `.env` files:

| Variable         | Description                        | Example                                                       |
|------------------|------------------------------------|---------------------------------------------------------------|
| `DATABASE_URL`   | PostgreSQL connection string       | `postgresql://tilligo:change-me-in-production@localhost:5436/tilligo` |
| `REDIS_HOST`     | Redis hostname                     | `localhost`                                                   |
| `REDIS_PORT`     | Redis port                         | `6381`                                                        |
| `ACK_TOKEN_SECRET` | HMAC signing key for ack tokens  | Any random string (32+ chars recommended)                     |

Backend-only:

| Variable     | Description            | Example                        |
|--------------|------------------------|--------------------------------|
| `JWT_SECRET` | JWT signing key        | Any random string (32+ chars)  |
| `API_PORT`   | Express server port    | `3001`                         |

### 3. Set Up Database

Ensure PostgreSQL is running, then:

```bash
cd backend

# Run migrations (creates tables including projects)
npx prisma migrate dev

# Optional: seed sample data (2 projects with 5 tasks and dependencies)
npm run db:seed

# Optional: regenerate Prisma client after schema changes
npx prisma generate
```

### 4. Start Services

Open three terminal windows:

```bash
# Terminal 1 — Backend API (includes scheduler)
cd backend && npm run dev

# Terminal 2 — Worker (processes task + email queues)
cd worker && npm run dev

# Terminal 3 — Frontend (React dev server)
cd frontend && npm start
```

Services will be available at:
- **Frontend:** http://localhost:3000
- **API:** http://localhost:3001
- **Health check:** http://localhost:3001/health

---

## Docker Production Setup

### 1. Configure Environment

```bash
cd docker
cp .env.example .env
```

Edit `docker/.env` with production values:

```env
POSTGRES_PASSWORD=<strong-random-password>
JWT_SECRET=<strong-random-secret>
ACK_TOKEN_SECRET=<strong-random-secret>
FRONTEND_URL=https://your-domain.com
```

### 2. Build and Start

```bash
docker compose up --build -d
```

This starts five services:
- **postgres** — PostgreSQL 16 (port 5436 on host)
- **redis** — Redis 7 with AOF persistence (port 6381 on host)
- **api** — Express API with auto-migration on startup (port 3001 on host)
- **worker** — BullMQ processor (no exposed port)
- **frontend** — Nginx serving React build with API proxy (port 3000 on host)

### 3. Verify

```bash
# Check service health
docker compose ps

# Check API health
curl http://localhost:3001/health

# Check frontend
curl http://localhost:3000/

# View logs
docker compose logs -f api
docker compose logs -f worker
docker compose logs -f frontend
```

### 4. Seed Database (Optional)

```bash
# From the host machine (tsx + seed.ts require dev dependencies not in the Docker image)
cd backend
DATABASE_URL="postgresql://tilligo:$POSTGRES_PASSWORD@localhost:${POSTGRES_PORT:-5436}/tilligo" npm run db:seed
# Creates 2 projects (Q3-PROD, PLAT-MIG) with 5 tasks and dependencies
```

### Docker Service Details

| Service  | Image            | Health Check                    | Depends On       | Restart Policy   |
|----------|------------------|---------------------------------|------------------|------------------|
| postgres | postgres:16-alpine | `pg_isready` every 5s          | —                | unless-stopped   |
| redis    | redis:7-alpine   | `redis-cli ping` every 5s       | —                | unless-stopped   |
| api      | Custom (Node 20) | `wget /health` every 10s        | postgres, redis  | unless-stopped   |
| worker   | Custom (Node 20) | —                                | postgres, redis  | unless-stopped   |
| frontend | Custom (Nginx)   | —                                | api              | unless-stopped   |

The API service automatically runs `prisma migrate deploy` on startup via the entrypoint script.

### Docker Networking

Inside the Docker network, services reference each other by name:
- PostgreSQL: `postgres:5432`
- Redis: `redis:6379`
- API: `api:3001` (used by Nginx proxy)

The `docker-compose.yml` sets these automatically — do **not** use `localhost` in Docker env vars.

### Nginx Configuration

The frontend Nginx server:
- Serves the React build as a SPA (`try_files $uri $uri/ /index.html`)
- Proxies `/api/` requests to the backend API (`http://api:3001/api/`)
- Enables **gzip compression** for JS, CSS, JSON (reduces ~1.1MB JS to ~300KB)
- Config file: `docker/nginx/nginx.conf`

---

## Environment Variables

### Complete Reference

| Variable             | Used By        | Required | Default                      | Description                           |
|----------------------|----------------|----------|------------------------------|---------------------------------------|
| `DATABASE_URL`       | backend, worker | Yes      | —                            | PostgreSQL connection string          |
| `REDIS_HOST`         | backend, worker | No       | `localhost`                  | Redis hostname                        |
| `REDIS_PORT`         | backend, worker | No       | `6379`                       | Redis port                            |
| `JWT_SECRET`         | backend        | Yes      | —                            | JWT token signing key                 |
| `ACK_TOKEN_SECRET`   | backend, worker | Yes      | `dev-ack-secret-...`         | HMAC-SHA256 signing key for ack tokens|
| `API_PORT`           | backend        | No       | `3001`                       | Express server port                   |
| `FRONTEND_URL`       | backend, worker | No       | `http://localhost:3000`      | Used in acknowledgement email links   |
| `SMTP_HOST`          | worker         | No       | —                            | SMTP server hostname                  |
| `SMTP_PORT`          | worker         | No       | `587`                        | SMTP server port                      |
| `SMTP_USER`          | worker         | No       | —                            | SMTP authentication username          |
| `SMTP_PASS`          | worker         | No       | —                            | SMTP authentication password          |
| `ACK_TOKEN_EXPIRY_MS`| worker         | No       | `604800000` (7 days)         | Ack token expiry in milliseconds      |
| `NODE_ENV`           | all            | No       | `development`                | Environment mode                      |

### Docker-Only Variables

| Variable           | Default       | Description                     |
|--------------------|---------------|---------------------------------|
| `POSTGRES_USER`    | `tilligo`  | PostgreSQL username             |
| `POSTGRES_PASSWORD`| — (required)  | PostgreSQL password             |
| `POSTGRES_DB`      | `tilligo`  | PostgreSQL database name        |
| `POSTGRES_PORT`    | `5436`        | Host-mapped PostgreSQL port     |
| `REDIS_PORT`       | `6381`        | Host-mapped Redis port          |
| `API_PORT`         | `3001`        | Host-mapped API port            |
| `FRONTEND_PORT`    | `3000`        | Host-mapped frontend port       |
| `FRONTEND_URL`     | `http://localhost:3000` | Used in email links    |

---

## Database Management

### Prisma Commands

```bash
cd backend

# Create a new migration after schema changes
npx prisma migrate dev --name <migration-name>

# Apply pending migrations (production)
npx prisma migrate deploy

# Reset database (drops all data)
npx prisma migrate reset

# Open Prisma Studio (visual DB browser)
npx prisma studio

# Regenerate client after schema changes
npx prisma generate

# Seed sample data (2 projects, 5 tasks)
npm run db:seed
```

### Schema Location

The Prisma schema is at `backend/prisma/schema.prisma`. The worker service copies this schema during Docker build to generate its own Prisma client.

The schema includes `binaryTargets = ["native", "linux-musl-openssl-3.0.x"]` for Docker Alpine compatibility.

### Models

- **User** — Authentication accounts (email, password, name, role)
- **Project** — Deployment projects (name, code, description); tasks are scoped to projects
- **Task** — Deployment tasks with status lifecycle, projectId, and per-project sequenceNumber
- **TaskDependency** — Many-to-many dependency relationships between tasks (same project only)
- **AuditLog** — Immutable log of all task changes

### Migrations

| Migration                             | Description                                      |
|---------------------------------------|--------------------------------------------------|
| `20260416110859_init`                 | Initial schema: User, Task, TaskDependency, AuditLog |
| `20260417120000_add_project_support`  | Add Project model, projectId + sequenceNumber to Task |

---

## Email Configuration

### Mock Mode (Default)

When `SMTP_HOST` and `SMTP_USER` are empty, the worker uses Nodemailer's JSON transport. Emails are logged to the console instead of being sent. This is the default for development.

### Real SMTP

Set these in the worker's `.env`:

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-password
```

For Gmail, use an [App Password](https://support.google.com/accounts/answer/185833), not your regular password.

### SendGrid

```env
SMTP_HOST=smtp.sendgrid.net
SMTP_PORT=587
SMTP_USER=apikey
SMTP_PASS=SG.your-api-key
```

### Email Content

Triggered task emails include:
- Task name, system, team, and description
- Planned start/end times
- A clickable **Acknowledge Task** button with a signed URL
- A fallback plain-text URL for copy/paste

---

## Authentication

### Microsoft Entra sign-in

Greenlight uses the existing Microsoft authorization-code flow with PKCE and OAuth state. Configure a single-tenant Entra web application and assign the staff group to it with **Assignment required** enabled. Greenlight provisions first-time sign-ins with the standard `user` role. Manage Greenlight approvals through its own roles.

Set `MICROSOFT_TENANT_ID` to the tenant GUID, and configure `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, and `TOKEN_ENCRYPTION_KEY` on the API. Set `MICROSOFT_REDIRECT_URI` to the exact registered callback, such as `https://greenlight.example.com/api/auth/microsoft/callback`. Set `FRONTEND_URL` to the public app origin. The interactive app uses delegated `User.Read` for the optional profile photo. Use separate app credentials for attachment storage and mail. Production sign-in requires HTTPS.

### Local demo and test access

Set `LOCAL_AUTH_ENABLED=true` on the API and restart it to enable local password sign-in and the registration API. Keep this setting off in the staff deployment. For automated tests, `POST /api/auth/register` accepts email, password and name, and `POST /api/auth/login` returns `{ token, user }`. JWTs expire after 24 hours.

### Frontend Auth

The frontend stores the JWT in `localStorage.token`. The Axios interceptor automatically attaches it to all requests. A **401 response interceptor** clears the expired token and redirects to `/#/login`.

The `ProtectedRoute` component redirects to `/login` if no token is present.

### Public Endpoints

These do **not** require JWT:
- `POST /api/auth/register` (local auth only)
- `POST /api/auth/login` (local auth only)
- `GET /api/acknowledge` (protected by HMAC-signed token instead)
- `GET /health`

---

## Microsoft Graph integrations

### SharePoint attachments

Set `ATTACHMENT_STORAGE_PROVIDER=sharepoint` on the API. Provide `SHAREPOINT_CLIENT_ID` and `SHAREPOINT_CLIENT_SECRET` for a dedicated app registration. Configure the target document library and a pre-created folder with `SHAREPOINT_DRIVE_ID` and `SHAREPOINT_FOLDER_ID`. Use the organization tenant GUID from `MICROSOFT_TENANT_ID`. Grant the app `Sites.Selected` and assign it write access only to the Greenlight site. [Microsoft Graph selected permissions](https://learn.microsoft.com/en-us/graph/permissions-selected-overview)

New uploads use the configured provider. Downloads use the provider recorded on each attachment, so keep the existing volume mounted and backed up when enabling SharePoint. Keep the SharePoint credentials configured if you switch new uploads back to local storage. The API authorizes downloads and proxies the content without exposing temporary SharePoint links. The 10 MB upload limit and file validation still apply.

### Graph notification mailbox

Set `MICROSOFT_MAIL_ENABLED=true` on the worker. Set `MICROSOFT_MAIL_CLIENT_ID`, `MICROSOFT_MAIL_CLIENT_SECRET`, `MICROSOFT_TENANT_ID`, and `MICROSOFT_MAIL_FROM`. Scope the mail application to the designated mailbox with Exchange Online Application RBAC and the `Application Mail.Send` role. Check for existing tenant-wide grants on the same mail app because permissions are additive. [Exchange Online Application RBAC](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac)

The worker uses this transport for start alerts, completion notifications, and release-manager notices. It records Graph acceptance and retains a copy in Sent Items. Acceptance alone does not confirm recipient delivery. Verify delivery and the task links from a test cutover before enabling real project alerts. [Graph sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail)

---

## Scheduler

The scheduler runs inside the API process on a 60-second interval.

### What It Does

1. **Unblock phase:** Checks all `Blocked` tasks — if dependencies are now complete, transitions them back to `Pending`
2. **Queue phase:** Finds all `Pending` tasks where `plannedStartTime <= now` — if dependencies are met, enqueues them to the task queue; otherwise marks them `Blocked`

### Manual Trigger

For testing, trigger the scheduler immediately:

```bash
# Local
curl -X POST http://localhost:3001/api/scheduler/trigger

# Docker
curl -X POST http://localhost:3001/api/scheduler/trigger
```

### Check Status

```bash
curl http://localhost:3001/api/scheduler/status
```

Returns: `{ lastRunAt, lastRunDurationMs, tasksEnqueued, tasksBlocked, tasksUnblocked, errors, running }`

---

## Frontend Configuration

### Routing

The frontend uses **HashRouter** for compatibility with reverse proxies and VS Code port forwarding. URLs use hash fragments:
- `http://localhost:3000/#/` — Greenlight sign-in
- `http://localhost:3000/#/dashboard` — Dashboard
- `http://localhost:3000/#/projects` — Projects
- `http://localhost:3000/#/tasks` — Task Grid
- `http://localhost:3000/#/login` — Login
- `http://localhost:3000/#/profile` — Profile

### Pages

- **Login** (`/login`) — Microsoft Entra sign-in and optional local demo sign-in
- **Dashboard** (`/dashboard`) — Overview cards showing task counts by status and a recent tasks table, scoped to selected project
- **Projects** (`/projects`) — Project list with create form; click a project to select it as active
- **Tasks** (`/tasks`) — AG Grid Excel-like editor with Add Task, Delete Selected, and inline cell editing, scoped to selected project
- **Profile** (`/profile`) — User account info (name, email, role, user ID)
- **Acknowledge** (`/acknowledge`) — Public page for email acknowledgement links

### Layout

- **Sidebar** — Dark navigation panel with Dashboard, Projects, Tasks, Profile links, plus Logout button
- **Header** — Shows current page title, project selector dropdown, and logged-in user email (links to profile)
- **Project Selector** — Dropdown in header to switch active project; persisted in localStorage

### Global Project State

The `ProjectContext` in `App.tsx` provides:
- `projects` — Full list of projects (fetched on app load)
- `selectedProjectId` — Currently active project (persisted in localStorage)
- `setSelectedProjectId` — Function to change active project
- `refreshProjects` — Function to create a project and refresh the list

Dashboard and Task Grid are both scoped to the selected project. Switching projects refetches task data automatically.

### Environment

Create `frontend/.env` (optional for local development):

```env
REACT_APP_API_URL=http://localhost:3001/api
```

For Docker, the API URL is set via build arg in `docker-compose.yml`:

```yaml
args:
  REACT_APP_API_URL: ./api
```

The `./api` relative path ensures API calls work through any proxy (VS Code port forwarding, Nginx, etc.).

### AG Grid

The frontend uses AG Grid Community (free). No license key is needed. The grid supports:
- Inline cell editing (double-click or start typing)
- Pinned ID column showing Display ID (e.g. `Q3-PROD-1`) — read-only
- Status dropdown with color-coded badges
- Multi-select dependency picker with search
- Date/time pickers for planned start/end
- Keyboard navigation (Tab, Enter, Escape)

### Editing Rules

- **Completed tasks** cannot be edited (enforced in UI and backend)
- **actualStartTime / actualEndTime** are read-only (set by system)
- **ID column** and **sequenceNumber** are read-only (auto-generated)
- **projectId** cannot be changed after creation
- Changes are debounced per-row (400ms) before sending to the API
- On update failure, the grid refetches all tasks to resync

---

## Troubleshooting

### Common Issues

**"Cannot connect to database"**
- Verify PostgreSQL is running: `pg_isready -h localhost -p 5436`
- Check `DATABASE_URL` matches your PostgreSQL credentials
- In Docker: ensure `postgres` service is healthy (`docker compose ps`)

**"Cannot connect to Redis"**
- Verify Redis is running: `redis-cli -h localhost -p 6381 ping`
- Check `REDIS_HOST` and `REDIS_PORT` in `.env`

**"Invalid or expired token" on API calls**
- JWT tokens expire after 24 hours — log in again
- The frontend auto-redirects to login on 401 responses
- Ensure `JWT_SECRET` is the same value across restarts

**Emails not sending**
- Check worker logs: `docker compose logs -f worker`
- With mock transport, emails are logged to stdout (not sent)
- Verify SMTP credentials if using real SMTP

**Scheduler not triggering tasks**
- Tasks need `plannedStartTime` set to a past or current time
- Task must be in `Pending` status
- All dependencies must be `Completed`
- Check scheduler status: `curl http://localhost:3001/api/scheduler/status`

**"Cross-project dependencies are not allowed"**
- Dependencies can only be set between tasks in the same project
- Move both tasks to the same project or remove the cross-project dependency

**"Cannot change projectId after task creation"**
- Tasks are permanently bound to their project once created
- Delete the task and recreate it in the correct project

**"Circular dependency detected"**
- You're trying to create a dependency cycle (A depends on B depends on A)
- Remove the conflicting dependency before adding the new one

**"Project code already exists"**
- Project codes must be unique — use a different code

**Docker build fails**
- Ensure `.dockerignore` is present (prevents copying `node_modules`)
- Run `docker compose build --no-cache` for a clean rebuild
- If Prisma fails: check that `binaryTargets` includes `linux-musl-openssl-3.0.x` in `schema.prisma`

**Port conflicts**
- Default Docker ports: Frontend=3000, API=3001, PostgreSQL=5436, Redis=6381
- Change via `docker/.env` variables (`FRONTEND_PORT`, `API_PORT`, `POSTGRES_PORT`, `REDIS_PORT`)

**Blank page in VS Code port forwarding**
- The frontend uses HashRouter specifically for VS Code proxy compatibility
- Ensure you access via the forwarded URL (e.g., `https://host:port/proxy/3000/`)
- Hard refresh (Ctrl+Shift+R) after rebuilds to clear cached assets

**PostgreSQL auth failure after port/password change**
- Remove old volumes: `docker compose down -v` (deletes all data)
- Then rebuild: `docker compose up --build -d`
