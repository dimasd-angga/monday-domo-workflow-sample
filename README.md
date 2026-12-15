# monday-domo-workflow-sample

> **Sample project with fake data.** Every part number, ECR, cost and person in this repo is invented. It exists to show how I design, extend and report on a Monday.com workflow with Domo.

An **Engineering Change Request (ECR)** workflow for a manufacturing team:

- **Monday.com boards** for intake, triage, approval and implementation, with built-in automations for the simple rules.
- **A webhook service** for the rules built-in automations handle badly: cost-based approval routing with a working-day SLA, creating linked implementation tasks with dependencies, and rolling task completion back up to the ECR.
- **An extractor** that loads Monday.com data into Domo, including a daily status snapshot so Domo can report the cycle time per stage that Monday.com doesn't keep.
- **Docs a client would expect:** SOPs, a column dictionary, a runbook and design decisions.

## Architecture

```mermaid
flowchart LR
  subgraph Monday.com
    F[Form view] --> ECR[Change Requests board]
    ECR <--> T[Implementation Tasks board]
    ECR --> P[Parts board]
    A[Built-in automations] -.-> ECR
  end

  ECR -- status webhooks --> S[Webhook service<br/>queue + dedupe]
  T -- status webhooks --> S
  S -- GraphQL: refetch, update, create tasks --> ECR

  ECR -- items_page, incremental --> X[Extractor]
  T --> X
  X --> CSV[(out/*.csv)]
  X -- DataSet API --> R[(Domo raw DataSets<br/>ecr_raw, tasks_raw,<br/>ecr_status_snapshot, extract_log)]
  R --> M[Magic ETL DataFlow]
  M --> MART[(ecr_mart<br/>ecr_stage_durations)]
  MART --> C[Cards + Beast Modes<br/>one Page, PDP per approver]
```

| Path | What it is |
|---|---|
| `src/setup/` | `setup:boards` builds the three boards, columns, groups and fake data through the GraphQL API (idempotent). `setup:webhooks` registers the status webhooks. |
| `src/service/` | Webhook receiver (Hono): challenge handshake, optional JWT check, dedupe on `triggerUuid`, in-memory queue, handlers. |
| `src/extract/` | Cursor-paginated `items_page` pull, incremental by `updated_at`, flattened to CSV and loaded to Domo. |
| `src/domo/` | Domo DataSet API client (OAuth client credentials) and a local mock of the same API. |
| `src/report/`, `sql/` | Reporting preview: the Magic ETL steps and card queries as SQL, run in DuckDB, rendered to `report.html`. |
| `src/monday/` | Typed GraphQL client (API version pinned, backoff on rate limits), live API, and an in-memory mock account. |
| `config/` | Board and column IDs. Code reads column **IDs** from here, never titles. |
| `fixtures/graphql/` | Realistic GraphQL responses used by the tests. |
| `docs/` | [Domo build guide](docs/domo.md), [Monday.com UI checklist](docs/monday-ui.md), [column dictionary](docs/column-dictionary.md), [SOPs](docs/sop.md), [runbook](docs/runbook.md), [decisions](docs/decisions.md). |

## Quick start: mock mode (no accounts)

Needs Node 20+ and pnpm.

```sh
pnpm install
pnpm test
pnpm demo
```

`pnpm demo` runs the whole flow against an in-memory Monday.com account that sends real HTTP webhooks to the real service:

1. Webhook challenge handshake
2. Requester submits an ECR, engineering adds a $12,500 cost impact
3. **Awaiting Approval** → the service routes it to the director (≥ $10,000) with a due date 3 working days out
4. A retried webhook is dropped as a duplicate
5. **Approved** → 3 dependent tasks are created and linked, ECR moves to **In Implementation**
6. Tasks are marked Done one by one → after the last one the ECR moves to **Verification**
7. Closed → extractor loads 4 DataSets into a mock Domo API → reporting preview is built

It prints the CSV paths and `out/demo/report.html`. Open that file to see the cards.

Other mock commands: `pnpm extract` (writes `out/mock/`), `pnpm report`, `pnpm service` (webhook service on `PORT`).

## Quick start: real accounts

1. **Monday.com:** create a free [developer account](https://developer.monday.com/api-reference/docs/developer-sandbox-account). Copy your personal API token (Developer Center → My access tokens). Invite a second user to act as the director.
2. `cp .env.example .env` and fill in `MONDAY_MODE=live`, `MONDAY_API_TOKEN`, `MONDAY_WORKSPACE_ID`, `MANAGER_USER_ID` and `DIRECTOR_USER_ID`.
3. `pnpm setup:boards` creates the boards, seeds the fake data and writes `config/boards.json`.
4. Do the manual steps in [docs/monday-ui.md](docs/monday-ui.md): Form view, built-in automations, views and dashboard.
5. Start the service and a tunnel:
   ```sh
   pnpm service
   cloudflared tunnel --url http://localhost:3000   # copy the https URL into PUBLIC_URL
   pnpm setup:webhooks
   ```
6. Move an ECR to **Awaiting Approval** on the board and watch the Approver and Approval Due columns fill in.
7. **Domo:** set `DOMO_CLIENT_ID` and `DOMO_CLIENT_SECRET` (Admin → Authentication → API Clients, `data` scope), run `pnpm extract`, then build the DataFlow and cards with [docs/domo.md](docs/domo.md). Without Domo credentials the extractor still writes the CSVs, and `pnpm report` shows the same cards locally.

## Screenshots

From the live Monday.com dev account (all data fake):

| | |
|---|---|
| [Request form](screenshots/01-form.jpg) | Requester-facing form; internal columns hidden |
| [Built-in automations](screenshots/02-automations.jpg) | The 4 recipes from [docs/monday-ui.md](docs/monday-ui.md), plus the service's webhook |
| [Kanban](screenshots/03-kanban.jpg) | ECRs by workflow stage |
| [Gantt](screenshots/04-gantt.jpg) | Implementation tasks with the dependency chains the service creates |
| [Dashboard](screenshots/05-dashboard.jpg) | ECR overview |
| [ECR-0006 activity log](screenshots/06-ecr-activity-log.jpg) | The service routing, approving and rolling up a live ECR |

## Notes

- Monday.com API version is pinned with the `API-Version` header (`MONDAY_API_VERSION`, default `2026-10`). Queries were checked against that version's schema.
- Domo endpoints were checked against Domo's official SDKs (`domoinc/domo-python-sdk`, `domoinc/domo-java-sdk`).
- `pnpm lint && pnpm test` must pass before any change goes in.
