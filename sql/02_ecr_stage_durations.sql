-- Mirrors branch 2 of the DataFlow → ecr_stage_durations.
-- One snapshot row per ECR per day, so days in a status = number of distinct days it was seen there.
CREATE OR REPLACE TABLE ecr_stage_durations AS
SELECT
  CAST(item_id AS BIGINT)                                   AS item_id,
  status,
  count(DISTINCT snapshot_date)                             AS days_in_status,
  min(CAST(snapshot_date AS DATE))                          AS first_seen,
  max(CAST(snapshot_date AS DATE))                          AS last_seen
FROM ecr_status_snapshot
GROUP BY 1, 2;
