export const ECR_STATUSES = [
  'Submitted',
  'Needs Info',
  'Triage',
  'In Review',
  'Awaiting Approval',
  'Approved',
  'Rejected',
  'In Implementation',
  'Verification',
  'Closed',
] as const;
export type EcrStatus = (typeof ECR_STATUSES)[number];

export const TASK_STATUSES = ['Not Started', 'Working on it', 'Stuck', 'Done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'] as const;

export const TASK_TEMPLATE = ['Update drawing', 'Update BOM', 'Notify supplier'] as const;

export const APPROVAL_SLA_WORKING_DAYS = 3;

export type ApproverRole = 'manager' | 'director';

/** Under the threshold the manager approves; at or above it, the director. */
export function routeApproval(costImpactUsd: number, thresholdUsd: number): ApproverRole {
  return costImpactUsd >= thresholdUsd ? 'director' : 'manager';
}

/** Adds working days (Mon–Fri). Public holidays are out of scope for the sample. Dates are YYYY-MM-DD in UTC. */
export function addWorkingDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  let added = 0;
  while (added < days) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) added++;
  }
  return d.toISOString().slice(0, 10);
}

export function todayIso(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** An ECR is ready for verification when it has tasks and every one of them is Done. */
export function allTasksDone(taskStatuses: string[]): boolean {
  return taskStatuses.length > 0 && taskStatuses.every((s) => s === 'Done');
}
