# Decisions

Short ADR-style notes. Each one says what was decided, why, and what it costs.

## 1. Status is the workflow; groups are only for filing

**Decision:** The ECR's stage lives in the **Status** column. Groups are only `Open` and `Closed`.

**Why:** A status change is an event Monday.com can trigger on (automations, webhooks) and that history tools can record. Moving between groups is a weaker signal, and a group-per-stage board breaks as soon as someone drags an item by mistake. Two groups keep the board readable, and a built-in automation moves Closed items out of the way.

**Cost:** Nobody can see "everything in review" by scrolling a group. Use the Kanban view grouped by Status for that.

## 2. Code reads column IDs, never titles

**Decision:** `setup:boards` creates columns with fixed IDs (`ecr_status`, `ecr_cost_impact`, …) and writes them to `config/boards.json`. All code reads from that file.

**Why:** Board users rename columns all the time ("Cost Impact" → "Cost Impact (USD)"). Title matching would break silently. IDs never change, and choosing them ourselves makes them readable and the same across accounts.

**Cost:** A column added by hand in the UI is invisible to the code until it's added to the config.

## 3. Logic split: built-in automations vs the service

**Decision:** Built-in automations handle notifications and filing. The service handles anything with arithmetic, lookups across boards, or creating linked items. See the table in [monday-ui.md](monday-ui.md#what-runs-where).

**Why:** Built-in automations are easy for the client to see and change, so they're the default. But they can't branch on a number threshold together with a working-day due date, can't create several items linked with dependencies, and can't check "are *all* linked tasks Done". Every automation action also counts against the plan's monthly action quota, while API calls don't.

**Cost:** A second place to look when something doesn't happen. The Sync Status column and the [runbook](runbook.md) cover this.

## 4. The webhook handler refetches, dedupes and answers fast

**Decision:** Answer 200 straight away, queue the event, dedupe on `triggerUuid`, and refetch the item from the API before acting.

**Why:** Monday.com retries a webhook once a minute for 30 minutes if it doesn't get a timely 2xx, so slow handlers cause duplicates. The payload is a snapshot from when the change happened; by the time the handler runs, the item may have changed again. Handlers are also idempotent by state: approving twice doesn't create a second set of tasks.

**Cost:** One extra API call per event. The in-memory queue and dedupe set don't survive a restart; `JobQueue` is an interface so Redis or SQS can replace it.

## 5. Webhook JWT verification is optional

**Decision:** Verify the `Authorization` JWT only when `MONDAY_SIGNING_SECRET` is set.

**Why:** Monday.com only signs webhooks created with an app's OAuth token. Webhooks created with a personal API token, as in this sample, don't carry a JWT. A production build would register webhooks from a Monday.com app and turn verification on.

## 6. A custom extractor instead of a no-code connector

**Decision:** A small TypeScript extractor rather than Domo's Monday.com connector or a third-party ETL tool.

**Why:**
- **Status history.** Connectors give current state. Cycle time per stage needs a daily snapshot, which the extractor appends.
- **Control over cost.** Requesting only the needed column IDs and logging `complexity` keeps API budget use visible and small.
- **Incremental loads** by `updated_at`, with full refresh on demand.
- **Joins on IDs.** Relation columns are exported as linked item IDs, not display names, so Domo joins don't break when an item is renamed.
- **Reconciliation.** The extractor logs row counts per board, and a Domo card compares them to the DataSets.

**Cost:** Code to own. If the client only needs current-state dashboards, the native connector is cheaper to run. Worth revisiting.

## 7. Daily status snapshots

**Decision:** Each extractor run writes one `(snapshot_date, item_id, status)` row per ECR for today. A second run on the same day replaces today's rows.

**Why:** Monday.com's item activity log isn't designed for bulk export. A daily snapshot is simple, cheap and good enough for "days per stage" at day granularity. Replacing today's rows keeps reruns idempotent.

**Cost:** Day granularity only, and history starts on the first run. `setup:boards` backfills fake history for the sample data.

## 8. Raw → typed in Domo, full REPLACE loads

**Decision:** Every DataSet is loaded as all-STRING columns with `updateMethod=REPLACE` from the complete local CSV. Typing happens in Magic ETL.

**Why:** A failed type cast in the API load would drop the whole load. In Magic ETL it shows up in the DataFlow where an analyst can see and fix it. REPLACE from a complete file makes loads idempotent: rerunning never double-counts. The DataFlow still dedupes on `item_id` in case someone switches a load to APPEND.

**Cost:** The whole file is re-sent each run. That's fine at this size; beyond tens of thousands of rows, move to Domo's Stream API with APPEND.
