# Column dictionary

Every board and column. **Config key** is the path in `config/boards.json` that the code reads. **Column ID** is the fixed Monday.com column ID that `setup:boards` creates. **Export column** is its name in the extractor's CSVs and Domo DataSets.

Who edits: **Requester**, **Triage** (triage owner), **Engineer**, **Approver** (manager or director), **QA**, **Service** (the webhook service), **Automation** (a built-in automation).

## Change Requests (`ecr`)

| Column | Config key | Column ID | Type | Export column | Meaning | Edited by |
|---|---|---|---|---|---|---|
| Name | – | `name` | name | `name` | `ECR-nnnn` plus a short description | Requester (form) |
| Status | `ecr.columns.status` | `ecr_status` | status | `status` | Workflow stage: Submitted, Needs Info, Triage, In Review, Awaiting Approval, Approved, Rejected, In Implementation, Verification, Closed | Triage, Engineer, Approver, QA, Service |
| Requester | `ecr.columns.requester` | `ecr_requester` | people | `requester` | Who asked for the change | Requester (form) |
| Priority | `ecr.columns.priority` | `ecr_priority` | status | `priority` | Low / Medium / High / Critical | Requester, Triage |
| Cost Impact (USD) | `ecr.columns.costImpact` | `ecr_cost_impact` | numbers | `cost_impact` | Estimated total cost of the change. Decides the approver. | Engineer |
| Approver | `ecr.columns.approver` | `ecr_approver` | people | `approver` | Manager (< $10,000) or director (≥ $10,000) | Service |
| Approval Due | `ecr.columns.approvalDue` | `ecr_approval_due` | date | `approval_due` | 3 working days after the ECR reached Awaiting Approval | Service |
| Submitted Date | `ecr.columns.submittedDate` | `ecr_submitted_date` | date | `submitted_date` | Date the request came in. Start of cycle time. | Automation |
| Approval Date | `ecr.columns.approvalDate` | `ecr_approval_date` | date | `approval_date` | Date it was approved. End of cycle time. | Service |
| Part | `ecr.columns.part` | `ecr_part` | board_relation → Parts | `part` (Parts item IDs) | Part being changed | Requester (form) |
| Tasks | `ecr.columns.tasks` | `ecr_tasks` | board_relation → Implementation Tasks | `tasks` (task item IDs, `;`-separated) | Implementation tasks for this ECR | Service |
| Sync Status | `ecr.columns.syncStatus` | `ecr_sync_status` | text | `sync_status` | Last service result: `ok …`, `action needed …` or `error …` | Service |

Groups: `Open` (`ecr.groups.open`) and `Closed` (`ecr.groups.closed`). A built-in automation moves Closed items.

## Implementation Tasks (`tasks`)

| Column | Config key | Column ID | Type | Export column | Meaning | Edited by |
|---|---|---|---|---|---|---|
| Name | – | `name` | name | `name` | Task name plus the ECR number | Service |
| Status | `tasks.columns.status` | `task_status` | status | `status` | Not Started / Working on it / Stuck / Done | Engineer |
| Owner | `tasks.columns.owner` | `task_owner` | people | `owner` | Who does the task | Engineer |
| Timeline | `tasks.columns.timeline` | `task_timeline` | timeline | `timeline` | Planned start – end, 2 working days each by default | Service, Engineer |
| Dependency | `tasks.columns.dependency` | `task_dependency` | dependency | `dependency` (task item IDs) | Task that must finish first | Service |
| ECR | `tasks.columns.ecr` | `task_ecr` | board_relation → Change Requests | `ecr` (ECR item ID) | The ECR this task belongs to | Service |

## Parts (`parts`)

| Column | Config key | Column ID | Type | Meaning | Edited by |
|---|---|---|---|---|---|
| Name | – | `name` | name | Part description | Engineer |
| Part No | `parts.columns.partNo` | `part_no` | text | Part number (all `FAKE-…` in the sample) | Engineer |
| Revision | `parts.columns.revision` | `part_revision` | text | Current drawing revision | Engineer |
| Open ECRs | `parts.columns.openEcrs` | `part_open_ecrs` | mirror | Status of ECRs linked to this part | Read-only |

Parts aren't exported; nothing in Domo needs them yet.

## Columns added by the extractor

Every export row starts with these:

| Export column | Meaning |
|---|---|
| `item_id` | Monday.com item ID. Primary key in Domo. |
| `board` | Board name |
| `group` | Group title (`Open` / `Closed` on ECRs) |
| `updated_at` | Last update time (UTC), used for incremental loads |

Other DataSets:

| DataSet | Columns |
|---|---|
| `ecr_status_snapshot` | `snapshot_date`, `item_id`, `status`: one row per ECR per day |
| `extract_log` | `run_at`, `board`, `mode` (full / incremental), `rows_extracted`, `rows_total` |
