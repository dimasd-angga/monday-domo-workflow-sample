# Domo build guide

How to build the Domo side by hand, starting from the four DataSets the extractor loads. Each step has an equivalent in `sql/`, so you can check your numbers against the reporting preview (`pnpm report`).

Domo's UI changes from time to time. If a tile or menu name differs slightly from what's written here, look for the closest match.

## 0. Prerequisites

1. In Domo: **Admin → Authentication → API Clients → New client**, scope **data**. Copy the client ID and secret; the secret is shown only once.
2. Put them in `.env` as `DOMO_CLIENT_ID` / `DOMO_CLIENT_SECRET` and run `pnpm extract`.
3. In **Data Center** you should now see these DataSets, all columns STRING:

| DataSet | Grain | Load |
|---|---|---|
| `ecr_raw` | one row per ECR, current state | REPLACE |
| `tasks_raw` | one row per implementation task | REPLACE |
| `ecr_status_snapshot` | one row per ECR per day | REPLACE (file keeps full history) |
| `extract_log` | one row per board per extractor run | REPLACE (file keeps full history) |

Column meanings are in [column-dictionary.md](column-dictionary.md).

## 1. Magic ETL DataFlow: `ECR mart`

**Data Center → Magic ETL → New DataFlow**, name it `ECR mart`.

### Branch 1 → `ecr_mart` (SQL equivalent: `sql/01_ecr_mart.sql`)

1. **Input DataSet** `ecr_raw`.
2. **Alter Columns**, setting types:
   - `item_id` → Integer
   - `cost_impact` → Decimal, renamed to `cost_impact_usd`
   - `submitted_date`, `approval_due`, `approval_date` → Date
   - `updated_at` → Date/Time
   - Set "on conversion error" to **null**, not fail, so one bad value doesn't stop the DataFlow.
3. **Remove Duplicates** on `item_id`. Put a **Rank & Window** tile before it if you want to keep the latest `updated_at` explicitly. With REPLACE loads there are no duplicates, so this is a safety net for APPEND loads.
4. **Input DataSet** `tasks_raw` → **Alter Columns**: `ecr` → Integer, renamed to `ecr_item_id`.
5. **Group By** on the tasks branch, grouped by `ecr_item_id`:
   - `task_count` = Count of `item_id`
   - `tasks_done` = Count of `item_id` where `status` = `Done`. Do this with a **Formula** tile before the Group By (`CASE WHEN status = 'Done' THEN 1 ELSE 0 END` as `is_done`), then sum `is_done`.
6. **Join Data**: left join the ECR branch (step 3) to the task rollup (step 5) on `item_id` = `ecr_item_id`.
7. **Formula** `cost_band`:
   ```sql
   CASE
     WHEN cost_impact_usd IS NULL THEN 'Not estimated'
     WHEN cost_impact_usd < 5000 THEN '< $5k'
     WHEN cost_impact_usd < 10000 THEN '$5k–10k'
     WHEN cost_impact_usd < 25000 THEN '$10k–25k'
     ELSE '$25k+'
   END
   ```
8. **Output DataSet** `ecr_mart`.

### Branch 2 → `ecr_stage_durations` (SQL equivalent: `sql/02_ecr_stage_durations.sql`)

1. **Input DataSet** `ecr_status_snapshot`.
2. **Alter Columns**: `snapshot_date` → Date, `item_id` → Integer.
3. **Group By** `item_id`, `status`:
   - `days_in_status` = Count Distinct of `snapshot_date`
   - `first_seen` = Min of `snapshot_date`
   - `last_seen` = Max of `snapshot_date`
4. **Output DataSet** `ecr_stage_durations`.

**Settings:** run the DataFlow when `ecr_raw` updates. Turn on failure notifications to the DataFlow owner.

## 2. Beast Modes

Create these on `ecr_mart` (Analyzer → **Add calculated field**) and save them to the DataSet so every card can use them.

| Name | Formula | Notes |
|---|---|---|
| Cycle Time (days) | `` DATEDIFF(`approval_date`, `submitted_date`) `` | Submitted → Approval Date. Null until approved. Use the **Average** aggregation on cards. |
| Approved On Time | `` CASE WHEN `approval_date` <= `approval_due` THEN 1 ELSE 0 END `` | Within the 3-working-day SLA. |
| On-time Approval Rate | `` SUM(CASE WHEN `approval_date` <= `approval_due` THEN 1 ELSE 0 END) / COUNT(`approval_date`) `` | Format as percent. `COUNT` ignores nulls, so only approved ECRs count. |
| Open ECR | `` CASE WHEN `status` NOT IN ('Closed', 'Rejected') THEN 1 ELSE 0 END `` | Sum it per approver for "open ECRs by approver". |
| Overdue Approval | `` CASE WHEN `status` = 'Awaiting Approval' AND `approval_due` < CURRENT_DATE() THEN 1 ELSE 0 END `` | |
| Status Order | `` CASE `status` WHEN 'Submitted' THEN 1 WHEN 'Needs Info' THEN 2 WHEN 'Triage' THEN 3 WHEN 'In Review' THEN 4 WHEN 'Awaiting Approval' THEN 5 WHEN 'Approved' THEN 6 WHEN 'Rejected' THEN 7 WHEN 'In Implementation' THEN 8 WHEN 'Verification' THEN 9 WHEN 'Closed' THEN 10 END `` | Sort cards in workflow order instead of alphabetically. |

## 3. Cards for one Page: `ECR Workflow`

| Card | DataSet | Chart | Setup |
|---|---|---|---|
| KPI: avg cycle time | `ecr_mart` | Single value | Value: Cycle Time (days), Average |
| KPI: on-time approvals | `ecr_mart` | Single value | Value: On-time Approval Rate |
| ECRs by status | `ecr_mart` | Horizontal bar | Y: `status`, X: Count of `item_id`, sort by Status Order |
| Average days per stage | `ecr_stage_durations` | Horizontal bar | Y: `status`, X: `days_in_status`, Average. Filter out `Closed`, a terminal state. |
| Overdue approvals | `ecr_mart` | Table | Columns: `name`, `approver`, `approval_due`. Filter: Overdue Approval = 1. Add an alert: "when row count > 0". |
| Approvals by cost band | `ecr_mart` | Bar + line | X: `cost_band`, bars: Count of `item_id`, line: On-time Approval Rate. Filter: `approval_date` is not null. |
| Open ECRs by approver | `ecr_mart` | Bar | X: `approver`, Y: Sum of Open ECR |

### Reconciliation card

Checks that Domo has every row the extractor pulled.

1. Build a small DataFlow (or a second output in `ECR mart`): **Group By** `ecr_mart` → `rows_in_domo` = Count of `item_id`, plus a constant `board` = `Change Requests`.
2. From `extract_log`: keep the latest run per board (**Rank & Window** on `run_at` descending, keep rank 1), giving `rows_total`.
3. **Join** on `board`, then a **Formula** `check = CASE WHEN rows_in_domo = rows_total THEN 'match' ELSE 'MISMATCH' END`.
4. Table card, with an alert when `check` = `MISMATCH`.

Equivalent query: the `reconciliation` block in `sql/03_cards.sql`.

### Freshness alert

Single value card on `extract_log`: `Hours Since Run` = `` TIMESTAMPDIFF(HOUR, MAX(`run_at`), NOW()) ``. Add an alert when it's above **26**: a daily job plus two hours' slack. That catches a stopped extractor before anyone reads stale numbers. Also turn on DataSet update failure notifications for all four raw DataSets.

## 4. PDP: each approver sees only their own ECRs

1. Open `ecr_mart` → **PDP** → turn it on. Once PDP is on, anyone without a matching policy sees no rows. That's the safe default.
2. Add an **All rows** policy for the admins and managers group.
3. For approvers, either:
   - **One policy per approver:** filter `approver` equals "Dana Director", assigned to that user. Simple, but someone has to keep it up to date.
   - **Dynamic PDP (preferred):** filter `approver_email` equals the viewer's email user attribute. This needs the extractor to export approver emails. Monday.com returns person IDs in the People column value; map them with the `users` query. That's a small extension that isn't in the sample yet.
4. PDP on `ecr_mart` carries through to every card built on it. Apply the same policy to `ecr_stage_durations` if those cards should be filtered too. That would need `approver` joined in.
5. Test it with **View as** a sample approver before sharing the Page.
