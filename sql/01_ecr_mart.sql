-- Mirrors the Magic ETL DataFlow in docs/domo.md, branch 1 → ecr_mart.
-- Step 1, Alter Columns: raw datasets are all STRING; cast dates and numbers.
CREATE OR REPLACE TABLE ecr_typed AS
SELECT
  CAST(item_id AS BIGINT)                                   AS item_id,
  name,
  "group"                                                   AS group_name,
  status,
  priority,
  requester,
  approver,
  TRY_CAST(NULLIF(cost_impact, '') AS DOUBLE)               AS cost_impact_usd,
  TRY_CAST(NULLIF(submitted_date, '') AS DATE)              AS submitted_date,
  TRY_CAST(NULLIF(approval_due, '') AS DATE)                AS approval_due,
  TRY_CAST(NULLIF(approval_date, '') AS DATE)               AS approval_date,
  TRY_CAST(updated_at AS TIMESTAMP)                         AS updated_at
FROM ecr_raw;

-- Step 2, Remove Duplicates on item_id, keeping the latest update (protects against APPEND loads).
CREATE OR REPLACE TABLE ecr_dedup AS
SELECT * FROM ecr_typed
QUALIFY row_number() OVER (PARTITION BY item_id ORDER BY updated_at DESC) = 1;

-- Steps 3–4, Join tasks to ECRs (tasks_raw.ecr holds the ECR item ID) and Group By ECR.
CREATE OR REPLACE TABLE task_rollup AS
SELECT
  CAST(ecr AS BIGINT)                                       AS ecr_item_id,
  count(*)                                                  AS task_count,
  count(*) FILTER (WHERE status = 'Done')                   AS tasks_done
FROM tasks_raw
WHERE ecr <> ''
GROUP BY 1;

-- Step 5, Output: ecr_mart.
CREATE OR REPLACE TABLE ecr_mart AS
SELECT
  e.*,
  coalesce(t.task_count, 0)                                 AS task_count,
  coalesce(t.tasks_done, 0)                                 AS tasks_done,
  CASE
    WHEN e.cost_impact_usd IS NULL THEN 'Not estimated'
    WHEN e.cost_impact_usd < 5000 THEN '< $5k'
    WHEN e.cost_impact_usd < 10000 THEN '$5k–10k'
    WHEN e.cost_impact_usd < 25000 THEN '$10k–25k'
    ELSE '$25k+'
  END                                                       AS cost_band
FROM ecr_dedup e
LEFT JOIN task_rollup t ON t.ecr_item_id = e.item_id;
