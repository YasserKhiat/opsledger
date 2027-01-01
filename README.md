# OpsLedger

**Service health and incident management, with a transactional audit trail.**

OpsLedger is an original portfolio reference implementation of an internal incident-management tool. It demonstrates lifecycle validation, database transactions, persistent event history, access control, an HTTP API, UI and reproducible execution without third-party runtime dependencies.

![CI](https://img.shields.io/github/actions/workflow/status/YasserKhiat/opsledger/ci.yml?branch=main&label=CI)

## What it does

| Capability | Engineering decision |
| --- | --- |
| Service inventory | Stable IDs; unique names; SQLite persistence |
| Incident lifecycle | Explicit allowed transitions; invalid state changes rejected |
| Audit timeline | Incident update and event insertion share a transaction |
| Service health | Derived from active incident severity instead of separately stored state |
| Overview | Active/critical incident counts and mean resolution time |
| Access | Required bearer token for data and writes; token held only in page memory |

## Architecture

```mermaid
flowchart LR
    U[Operations browser] -->|JSON + bearer token| HTTP[Node HTTP API]
    HTTP --> V[Input validation and auth]
    V --> D[Ledger domain service]
    D -->|Atomic writes| DB[(SQLite / WAL)]
    D --> M[Derived service health and metrics]
    M --> HTTP
```

```mermaid
stateDiagram-v2
    [*] --> Open
    Open --> Investigating
    Open --> Resolved
    Investigating --> Resolved
    Resolved --> [*]
```

## Run locally

Requires Node.js 24+ and npm. No package installation is needed.

Clone the repository, enter its directory and create a fresh token.

```bash
git clone https://github.com/YasserKhiat/opsledger.git
cd opsledger
```

On PowerShell:

```powershell
$env:OPSLEDGER_TOKEN = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
npm start
```

On macOS/Linux:

```bash
export OPSLEDGER_TOKEN=$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))")
npm start
```

Open http://127.0.0.1:8080, enter the configured token, add a service and report a test incident. Follow its timeline as you investigate and resolve it. Keep the token private; in a separate terminal, print the token only to your own console if needed.

Alternatively copy `.env.example` to `.env`, replace the placeholder token with a newly generated value and run `docker compose up --build`. The published port is loopback-only; a named volume persists the database.

## API contract

All `/api/*` routes require `Authorization: Bearer <token>`. Requests with bodies use `application/json`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/health` | Liveness (no authentication) |
| GET | `/api/dashboard` | Services, latest incidents and metrics |
| POST | `/api/services` | Create service (`name`, optional `description`) |
| POST | `/api/incidents` | Report incident (`serviceId`, `title`, `severity`, `note`) |
| GET | `/api/incidents/:id` | Incident and chronological events |
| POST | `/api/incidents/:id/transition` | Record transition (`status`, `note`) |

Expected responses include `201` on creation, `400` for invalid input, `401` for missing/incorrect access token, `404` for missing records, `409` for state conflicts and `415` for unsupported request media types.

## Quality checks

```bash
npm run check
npm test
```

The tests cover service-health derivation, incident transitions, rejected changes and preserved history, database reopen, access enforcement, input validation and a real HTTP lifecycle. The CI workflow executes checks, tests and a container build.

## Design boundaries

This project is a single-team, local-first reference implementation, not a production monitoring system. Incidents are manually recorded; there are no alerting integrations, identity provider, distributed workers, tenant isolation, rate limiting, TLS termination or backup automation. SQLite is suitable for the intended single-instance workflow; a production multi-user deployment would need dedicated identity, authorization policies, retention, observability, concurrency/load tests and a managed backup strategy. The included UI adapts the API but the automated suite focuses on the domain and HTTP contract.

## Source layout

```text
src/       HTTP transport and domain/persistence service
public/    Browser dashboard (HTML, CSS, JavaScript)
test/      Domain and HTTP integration tests
.github/   CI workflow
```

Built as a portfolio project to demonstrate engineering trade-offs. Generated with AI assistance; review and run the included tests rather than relying on unsupported claims of production readiness.
