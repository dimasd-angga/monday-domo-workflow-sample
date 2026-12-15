# Monday.com UI checklist

The API can't create automations, forms, views or dashboards, so these are done by hand after `pnpm setup:boards`. It takes about 20 minutes.

## Change Requests board

### Form view

- [ ] **Add view → Form**. Name it `Submit a change request`.
- [ ] Show these fields: Name (label it "What should change?"), Part, Priority, plus a Long Text "Reason for change" if you want more detail.
- [ ] Hide the internal columns: Status, Approver, Approval Due, Approval Date, Cost Impact, Tasks, Sync Status.
- [ ] Set the default Status for form submissions to `Submitted`. If there's no form setting for this, use the "When an item is created → set Status to Submitted" automation below.
- [ ] Copy the form link for requesters.
- Free/dev plans: connect-board questions (Part) need a restricted form, which is a paid feature. Requesters then set Part on the item after submitting.

### Built-in automations

**Automate → Add automation**:

| # | Recipe | Why it's here and not in the service |
|---|---|---|
| 1 | When an item is created → set **Status** to `Submitted` and **Submitted Date** to today | Simple, and the client can see and change it. |
| 2 | When an item is created → notify **the triage owner** (pick a person) | Notification only. |
| 3 | When **Status** changes to `Needs Info` → notify **Requester** "Please add the missing details and set Status back to Submitted" | Notification only. |
| 4 | When **Status** changes to `Closed` → move item to group **Closed** | Filing only. |

Each run of these automations counts toward the plan's **monthly automation action limit**. Keep the count low, avoid recipes that fire on every column change, and check usage under **Admin → Usage stats** (or the automations center).

### Views

- [ ] **Kanban**, grouped by Status, so the workflow shows left to right.
- [ ] Optional: a **Table** view filtered to `Approver is me`, named "My approvals".

## Implementation Tasks board

- [ ] **Gantt** view using the Timeline column, with dependencies shown. The service sets Timeline and Dependency when it creates tasks.
- [ ] Optional automation: when **Status** changes to `Stuck` → notify the owner's manager.

## Parts board

- [ ] Check that the **Open ECRs** mirror shows the status of linked ECRs. If `setup:boards` warned that it couldn't create the mirror, add it by hand: **+ column → Mirror**, pick the connect column that points to Change Requests, show Status.

## Dashboard

**+ Add → Dashboard**, name it `ECR overview`, with sources Change Requests and Implementation Tasks. Free/dev plans allow only one board per dashboard: connect Change Requests and skip the Workload widget.

- [ ] **Chart** widget: ECRs by Status.
- [ ] **Numbers** or **Table** widget: ECRs where Status is `Awaiting Approval` and Approval Due is before today (overdue approvals).
- [ ] **Workload** widget on Implementation Tasks, by Owner.
- [ ] **Battery** widget: ECR Status distribution.

## What runs where

| Rule | Where | Reason |
|---|---|---|
| New item → Status `Submitted`, Submitted Date | Built-in | Simple, visible to the client |
| Notify triage owner, notify requester on `Needs Info` | Built-in | Notification only |
| Closed → move to Closed group | Built-in | Filing only |
| **Awaiting Approval → pick approver by cost (≥ $10,000 → director), due +3 working days** | Service | Needs a number threshold *and* working-day date math. Built-in automations can't do both together and can't skip weekends. |
| **Approved → create 3 tasks with dependencies, linked to the ECR, set Approval Date, move to In Implementation** | Service | Creates several linked items with dependencies in one step |
| **Rejected → post an update for the requester** | Service | Grouped with the approval logic. A built-in "notify" would also work. |
| **All linked tasks Done → ECR to Verification** | Service | Needs an "every linked item" check across boards |
| Errors | Service → **Sync Status** column | Failures show on the board, where people already look |

Service actions use the API and don't count against the automation action limit. They do use API complexity budget, which the extractor logs.
