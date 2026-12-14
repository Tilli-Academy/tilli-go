# Greenlight — AI Agent Instructions

## Project Overview
Greenlight is a deployment task orchestration system replacing Excel-based tracking with an automated, event-driven platform. Multi-project task management, AG Grid editing, dashboard with pie chart, scheduling, email notifications, audit trail, Docker deployment.

## Architecture
```
Frontend (React + AG Grid + Nginx) → Backend API (Express + Prisma) → PostgreSQL + Redis → BullMQ → Worker (Email + Tasks)
```
Five services: `frontend`, `api`, `worker`, `postgres`, `redis`.

**Tech Stack:** React 18, AG Grid 32, TailwindCSS, HashRouter | Node 20, Express 4, Prisma 5, Zod, JWT, Pino | BullMQ 5, Nodemailer | PostgreSQL 16, Redis 7 | Docker, Nginx

## Project Structure
```
backend/   server.ts, prisma/schema.prisma, prisma/seed.ts
  src/     app.ts, config/, controllers/, routes/, middleware/, services/, validators/, utils/
worker/    index.ts, src/processors/, src/queues/, src/services/, src/config/
frontend/  src/App.tsx, components/{auth,landing,dashboard,grid,projects,acknowledge,layout,profile}/
  src/     hooks/useTaskData, services/api.ts, utils/constants.ts
docker/    docker-compose.yml, *.Dockerfile, api-entrypoint.sh, nginx/nginx.conf, .env
```

## Data Model
- **User** — id, email, password, name, role
- **Project** — id, name, code (unique), description, timeZone, startAlertsEnabled. Groups one or more change requests and owns the optional cutover (its tasks)
- **Task** — id, system, taskName, description, assignedTeam, assignedUserId, plannedStartTime, plannedEndTime, actualStartTime, actualEndTime, status, notes, projectId, sequenceNumber
- **TaskDependency** — taskId, dependsOnTaskId (unique pair)
- **AuditLog** — taskId, action, field, oldValue, newValue, userId

**Project-Task rules:** projectId required & immutable after creation. sequenceNumber auto-increments per project via transaction. Display ID = `project.code-sequenceNumber` (e.g. `Q3-PROD-1`). Cross-project dependencies forbidden.

## Task Statuses & Transitions
`Pending → Triggered → Acknowledged → Completed` (immutable once Completed)
`Pending ↔ Blocked` (scheduler manages based on dependency state)
`Pending | Blocked | Triggered → N/A` — not needed in this cutover; counts as done for dependencies (all 4 checks) and is immutable like Completed

**Lifecycle:** Scheduler enqueues eligible Pending tasks → Worker sets Triggered + sends email → User clicks email link → Acknowledged → User completes via grid UI.

## Frontend Pages
| Route | Component | Auth | Description |
|---|---|---|---|
| `/#/` | LandingPage | Public | Marketing page |
| `/#/login`, `/#/signup` | Login, SignUp | Public | Auth pages |
| `/#/acknowledge` | AcknowledgePage | Token | Email acknowledgement |
| `/#/dashboard` | Dashboard | JWT | Status cards, pie chart, recent tasks |
| `/#/projects` | Projects | JWT | Project list + create |
| `/#/tasks` | TaskGrid | JWT | AG Grid editor with CRUD |
| `/#/profile` | Profile | JWT | User info |

**Layout:** Collapsible dark sidebar (Dashboard/Projects/Tasks/Profile/Logout) + Header (page title, project dropdown, user email). HashRouter for proxy compatibility. `ProjectContext` provides global project state persisted in localStorage.

## API Endpoints
| Method | Path | Auth | Description |
|---|---|---|---|
| POST | /api/auth/register, /api/auth/login | Public | Auth (JWT 24h) |
| GET/POST | /api/projects, /api/projects/:id | JWT | Project CRUD |
| GET/POST/PUT/DELETE | /api/tasks, /api/tasks/:id | JWT | Task CRUD |
| GET | /api/tasks/:id/dependencies | JWT | Dependency status |
| GET | /api/acknowledge/preview | Token | Read-only task details for the confirm page |
| POST | /api/acknowledge | Token | Acknowledge (owner clicked "Acknowledge & start") |
| GET | /api/acknowledge | Token | Read-only (same as /preview); never acknowledges |
| GET | /api/complete(/preview) | Token | Read-only details for the completion confirm page |
| POST | /api/complete | Token | Complete (owner clicked "Mark as completed"; token must name the current owner) |
| GET/PATCH | /api/alerts/projects/:id | JWT | Start-time alerts switch, status, history (see CHANGE_REQUESTS.md) |
| GET | /api/auth/permissions | JWT | The signed-in user's permissions |
| GET/POST/PATCH/PUT/DELETE | /api/lists | JWT | Managed dropdown lists (writes need admin.lists) |
| * | /api/change-requests | JWT | Change requests (see CHANGE_REQUESTS.md) |
| GET | /health | Public | Docker health check |
| GET | /api/scheduler/status | JWT | Scheduler stats |
| POST | /api/scheduler/trigger | JWT (`cutover.manage`) | Run the scheduler now |

## Critical Rules (non-negotiable)
1. **Backend is source of truth** — UI blocks are cosmetic, backend enforces all rules. Access is permission-based (`requirePermission('task.delete')`), never role names; see CHANGE_REQUESTS.md
2. **No direct email from API** — only worker sends via BullMQ email-queue
3. **4-layer dependency validation** — API middleware + service, Scheduler, Worker, Acknowledge all check independently. Cycle detection via DFS. Cross-project deps rejected.
4. **No duplicate jobs** — deterministic jobId (`task-trigger-{taskId}`), idempotent processors
5. **Completed tasks immutable** — no modifications, no status transitions out
6. **Project integrity** — projectId required + immutable, sequenceNumber auto-generated, no cross-project deps
7. **CORS** — `origin: true` (permissive) since JWT is the security boundary; needed for VS Code port forwarding

## Scheduler & Queues
Scheduler runs in API process every 60s. Phase 1: unblock Blocked→Pending. Phase 2: enqueue eligible Pending tasks. Does NOT send emails or set Triggered — only enqueues.

| Queue | Producer | Consumer | Retry |
|---|---|---|---|
| task-queue | schedulerService | taskProcessor (worker) | 3 attempts, 5s exp |
| email-queue | taskProcessor | emailProcessor (worker) | 5 attempts, 3s exp |

## Email & Auth
- **Email:** Nodemailer (SMTP or JSON mock). HMAC-SHA256 token, 7-day expiry. Rate limited 15/min/IP.
- **Auth:** JWT (24h), stored in localStorage, Axios Bearer interceptor. 401 clears token → login redirect. The role is read from the database on every request (not from the JWT), so a role change applies at once.
- **Email links (acknowledge / complete):** HMAC token (not JWT) that must name the current owner (`uid`) and the link type (`kind`: `ack` for the start-time email, `complete` for the completion email; one can't be used on the other's page). The confirm pages send it in the `X-Link-Token` header (GET) or the POST body, never in the API URL; Nginx logs paths without query strings. The status change is one conditional update, so double clicks save once.
- **Email delivery (start alerts + completion email):** before sending, the worker claims the email with one conditional UPDATE (`task_alerts.claim_user_id/claimed_at`, `tasks.completion_email_status/claimed_at`). The claim is granted only if the task is still in the right state and still owned by that person. An email is recorded as sent only after the provider accepted it; a failed send releases the claim. A claim older than 5 min (crashed worker) can be taken over, and the scheduler re-queues such emails. Guarantee: at-least-once with duplicate suppression (see `worker/src/services/deliveryClaims.ts`). The Release Management no-owner notice and its reminder use the same claim (marker instead of a user id): sent first, recorded after.
- **Permissions:** cached per API instance, keyed by `permission_version` (a trigger bumps it on any change to `role_permissions`), so changes apply on the next request on every instance.
- **Concurrency:** plan changes (create, times/owner/dependencies, delete) run their checks and save in one transaction holding a per-project advisory lock. CR moves, CAB decisions and edits are conditional updates (409 if someone else changed the CR first). Each scheduler tick takes a short Redis lock, so several API instances don't run it at once.

## Docker
| Service | Port (Host) | Health Check |
|---|---|---|
| postgres (16-alpine) | 5436 | pg_isready 5s |
| redis (7-alpine) | 6381 | redis-cli ping 5s |
| api (Node 20 + tini) | 3001 | wget /health 10s |
| worker (Node 20 + tini) | — | heartbeat file fresher than 1 min (`worker/src/health.ts`) |
| frontend (Nginx Alpine) | 3000 | — |
| mailpit (`--profile mail`, optional) | 8025 | local inbox for testing email |

Startup: postgres+redis (healthy) → api (healthy) → frontend; postgres+redis → worker.
Nginx: SPA `try_files`, `/api/` proxied to the `api` service, re-resolved through Docker DNS (`resolver 127.0.0.11`) so recreating the API doesn't leave the UI on 502; gzip enabled.
Email: the worker only sends real mail when both `SMTP_HOST` and `SMTP_USER` are set; otherwise it logs a mock. For Mailpit use `SMTP_HOST=mailpit SMTP_PORT=1025 SMTP_USER=any SMTP_PASS=any`.
Demo data: `docker compose exec api npm run db:seed:cr:built` (demo admin `vikram@example.com` / `Demo@12345`). `DEMO_TOOLS=true` enables the live-rehearsal button on the Timeline.
Build args: `REACT_APP_API_URL=./api`, `PUBLIC_URL=.` (proxy compatibility).
Prisma binary targets include `linux-musl-openssl-3.0.x` for Alpine.

## Key Implementation Details
- **Grid:** Per-row 400ms debounce, failure refetches all tasks, Completed rows non-editable
- **Dashboard:** Status cards + SVG donut pie chart + recent tasks table (last 8), all project-scoped
- **Projects page:** List with active indicator, inline create form, auto-selects new project
- **Dependency service:** `canTaskExecute`, `assertDependenciesMet`, `wouldCreateCycle`, `setDependencies` — all enforce same-project
- **Task service:** `ALLOWED_TRANSITIONS` map, double validation (middleware + service), audit log in transaction. Every save is conditional on the status it was checked against (409 if it changed meanwhile); the worker's Pending → Triggered step likewise only applies while still Pending with the same owner
- **Error handling:** ZodError → 400 with messages, AppError → custom status, else → 500

## Development Commands
```bash
# Local dev
cd backend && npm run dev          # API on :3001
cd worker && npm run dev           # Worker (generates its Prisma client from backend/prisma first)
cd frontend && npm start           # Frontend on :3000
cd backend && npx prisma studio    # DB browser on :5555
cd backend && npm run db:seed      # Seed 2 projects, 5 tasks

# Docker
cd docker && docker compose up --build -d    # Start all
docker compose logs -f api                   # View logs
docker compose down -v                       # Stop + remove data

# Prisma Studio against Docker DB
DATABASE_URL="postgresql://tilligo:change-me-in-production@localhost:5436/tilligo" npx prisma studio
```

## Environment Variables
**Required:** `DATABASE_URL`, `JWT_SECRET`, `ACK_TOKEN_SECRET`
**Optional:** `REDIS_HOST` (localhost), `REDIS_PORT` (6379), `API_PORT` (3001), `FRONTEND_URL` (http://localhost:3000), `SMTP_HOST/PORT/USER/PASS` (mock if blank), `EMAIL_DOMAIN` (tilli.pro), `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME` (Greenlight), `ACK_TOKEN_EXPIRY_MS` (7 days)
**Docker-only:** `POSTGRES_PORT` (5436), `REDIS_PORT` (6381), `API_PORT` (3001), `FRONTEND_PORT` (3000)

## Migrations
| Migration | Description |
|---|---|
| `20260416110859_init` | User, Task, TaskDependency, AuditLog |
| `20260417120000_add_project_support` | Project model, projectId + sequenceNumber on Task |
| `20261116000000_add_change_requests` | ChangeRequest, ChangeEvent, ChangeAttachment |
| `20261117000000_add_start_time_alerts` | projects.start_alerts_enabled, TaskAlert |
| `20261118000000_add_project_time_zone` | projects.time_zone (default America/Chicago) |
| `20261119000000_add_cr_fields_lists_permissions` | CR fields, list_values, change_products/documents/links, role_permissions |
| `20261120000000_task_cr_tag_alert_owners` | tasks.change_request_id, task_alerts.notified_user_ids + reminder_sent_at |
| `20261121000000_completion_email_once` | tasks.completion_email_sent_at (completion email sent once) |
| `20261121010000_recoverable_notifications` | delivery claims: tasks.completion_email_status/claimed_at, task_alerts.claim_user_id/claimed_at |
| `20261121020000_permission_version` | permission_version + trigger on role_permissions |
