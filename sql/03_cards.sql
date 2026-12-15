-- One query per card. Beast Mode equivalents are noted next to each calculation.

-- name: ecrs_by_status
SELECT status AS label, count(*) AS value
FROM ecr_mart
GROUP BY status
ORDER BY array_position(
  ['Submitted','Needs Info','Triage','In Review','Awaiting Approval','Approved','Rejected','In Implementation','Verification','Closed'],
  status);

-- name: avg_days_per_stage
SELECT status AS label, round(avg(days_in_status), 1) AS value
FROM ecr_stage_durations
WHERE status <> 'Closed'  -- terminal state: time spent there isn't a stage duration
GROUP BY status
ORDER BY array_position(
  ['Submitted','Needs Info','Triage','In Review','Awaiting Approval','Approved','Rejected','In Implementation','Verification','Closed'],
  status);

-- name: overdue_approvals
SELECT name, approver, approval_due, current_date - approval_due AS days_overdue
FROM ecr_mart
WHERE status = 'Awaiting Approval' AND approval_due < current_date
ORDER BY days_overdue DESC;

-- name: approvals_by_cost_band
-- Beast Mode "On-time Approval Rate": SUM(CASE WHEN `approval_date` <= `approval_due` THEN 1 ELSE 0 END) / COUNT(`item_id`)
SELECT
  cost_band AS label,
  count(*) AS value,
  round(100.0 * sum(CASE WHEN approval_date <= approval_due THEN 1 ELSE 0 END) / count(*), 0) AS on_time_pct
FROM ecr_mart
WHERE approval_date IS NOT NULL
GROUP BY cost_band
ORDER BY min(cost_impact_usd);

-- name: kpis
-- Beast Mode "Cycle Time (days)": DATEDIFF(`approval_date`, `submitted_date`)
SELECT
  round(avg(approval_date - submitted_date), 1) AS avg_cycle_days,
  round(100.0 * sum(CASE WHEN approval_date <= approval_due THEN 1 ELSE 0 END) / nullif(count(approval_date), 0), 0) AS on_time_pct,
  count(*) FILTER (WHERE status NOT IN ('Closed', 'Rejected')) AS open_ecrs,
  count(*) FILTER (WHERE status = 'Awaiting Approval' AND approval_due < current_date) AS overdue
FROM ecr_mart;

-- name: open_by_approver
-- Beast Mode "Open ECR": CASE WHEN `status` NOT IN ('Closed','Rejected') THEN 1 ELSE 0 END, summed per approver
SELECT coalesce(nullif(approver, ''), 'Not routed yet') AS label, count(*) AS value
FROM ecr_mart
WHERE status NOT IN ('Closed', 'Rejected')
GROUP BY 1
ORDER BY value DESC;

-- name: reconciliation
SELECT 'Change Requests' AS board, CAST((SELECT count(*) FROM ecr_mart) AS INTEGER) AS rows_in_mart,
       (SELECT CAST(rows_total AS INTEGER) FROM extract_log WHERE board = 'Change Requests' ORDER BY run_at DESC LIMIT 1) AS rows_logged
UNION ALL
SELECT 'Implementation Tasks', CAST((SELECT count(*) FROM tasks_raw) AS INTEGER),
       (SELECT CAST(rows_total AS INTEGER) FROM extract_log WHERE board = 'Implementation Tasks' ORDER BY run_at DESC LIMIT 1);

-- name: freshness
SELECT strftime(max(CAST(run_at AS TIMESTAMPTZ)) AT TIME ZONE 'UTC', '%Y-%m-%d %H:%M') AS last_run_at,
       round(date_diff('minute', max(CAST(run_at AS TIMESTAMPTZ)), now()) / 60.0, 1) AS hours_since_run
FROM extract_log;
