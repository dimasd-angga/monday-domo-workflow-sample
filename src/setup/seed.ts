import { addWorkingDays, TASK_TEMPLATE, type EcrStatus, type TaskStatus } from '../domain/ecr.js';

/** All sample data is fake: part numbers, titles, costs and history are invented. */

export interface SeedPart {
  key: string;
  name: string;
  partNo: string;
  revision: string;
}

export interface SeedEcr {
  key: string;
  title: string;
  partKey: string;
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  costImpactUsd?: number;
  /** Status transitions, oldest first, as [status, days ago]. The last entry is the current status. */
  history: [EcrStatus, number][];
  /** Status of each template task, for ECRs that reached implementation. */
  taskStatuses?: [TaskStatus, TaskStatus, TaskStatus];
}

export const SEED_PARTS: SeedPart[] = [
  { key: 'p1', name: '[FAKE] Motor mount bracket', partNo: 'FAKE-1001', revision: 'C' },
  { key: 'p2', name: '[FAKE] Gearbox housing', partNo: 'FAKE-1002', revision: 'B' },
  { key: 'p3', name: '[FAKE] Control board enclosure', partNo: 'FAKE-1003', revision: 'A' },
  { key: 'p4', name: '[FAKE] Drive shaft', partNo: 'FAKE-1004', revision: 'D' },
  { key: 'p5', name: '[FAKE] Cable harness', partNo: 'FAKE-1005', revision: 'B' },
];

export const SEED_ECRS: SeedEcr[] = [
  { key: 'e01', title: 'Widen bracket slot tolerance', partKey: 'p1', priority: 'Medium', history: [['Submitted', 1]] },
  { key: 'e02', title: 'Add drain hole to housing', partKey: 'p2', priority: 'Low', history: [['Submitted', 6], ['Needs Info', 4]] },
  { key: 'e03', title: 'Switch enclosure gasket material', partKey: 'p3', priority: 'High', history: [['Submitted', 5], ['Triage', 3]] },
  { key: 'e04', title: 'Change shaft keyway depth', partKey: 'p4', priority: 'Medium', history: [['Submitted', 4], ['Triage', 2]] },
  { key: 'e05', title: 'Reroute harness away from heat sink', partKey: 'p5', priority: 'High', costImpactUsd: 4_200, history: [['Submitted', 9], ['Triage', 7], ['In Review', 5]] },
  { key: 'e06', title: 'Thicken housing wall at boss', partKey: 'p2', priority: 'Medium', costImpactUsd: 18_500, history: [['Submitted', 8], ['Triage', 6], ['In Review', 3]] },
  { key: 'e07', title: 'Replace bracket fasteners with M6', partKey: 'p1', priority: 'Low', costImpactUsd: 2_750, history: [['Submitted', 12], ['Triage', 10], ['In Review', 8], ['Awaiting Approval', 6]] },
  { key: 'e08', title: 'New supplier for enclosure', partKey: 'p3', priority: 'Critical', costImpactUsd: 42_000, history: [['Submitted', 7], ['Triage', 6], ['In Review', 4], ['Awaiting Approval', 1]] },
  { key: 'e09', title: 'Harden drive shaft surface', partKey: 'p4', priority: 'High', costImpactUsd: 9_999, history: [['Submitted', 15], ['Triage', 13], ['In Review', 11], ['Awaiting Approval', 9], ['Approved', 8]], taskStatuses: ['Not Started', 'Not Started', 'Not Started'] },
  { key: 'e10', title: 'Remove unused connector', partKey: 'p5', priority: 'Low', costImpactUsd: 11_000, history: [['Submitted', 14], ['Triage', 12], ['In Review', 10], ['Awaiting Approval', 8], ['Rejected', 3]] },
  { key: 'e11', title: 'Update bracket powder coat spec', partKey: 'p1', priority: 'Medium', costImpactUsd: 6_400, history: [['Submitted', 25], ['Triage', 23], ['In Review', 20], ['Awaiting Approval', 18], ['Approved', 16], ['In Implementation', 16]], taskStatuses: ['Done', 'Working on it', 'Not Started'] },
  { key: 'e12', title: 'Add rib to gearbox housing', partKey: 'p2', priority: 'High', costImpactUsd: 27_000, history: [['Submitted', 30], ['Triage', 28], ['In Review', 26], ['Awaiting Approval', 22], ['Approved', 17], ['In Implementation', 17]], taskStatuses: ['Done', 'Stuck', 'Not Started'] },
  { key: 'e13', title: 'Change enclosure vent pattern', partKey: 'p3', priority: 'Medium', costImpactUsd: 3_100, history: [['Submitted', 35], ['Triage', 34], ['In Review', 31], ['Awaiting Approval', 29], ['Approved', 27], ['In Implementation', 27], ['Verification', 4]], taskStatuses: ['Done', 'Done', 'Done'] },
  { key: 'e14', title: 'Shorten harness branch B', partKey: 'p5', priority: 'Low', costImpactUsd: 1_800, history: [['Submitted', 45], ['Triage', 44], ['In Review', 42], ['Awaiting Approval', 40], ['Approved', 39], ['In Implementation', 39], ['Verification', 25], ['Closed', 22]], taskStatuses: ['Done', 'Done', 'Done'] },
  { key: 'e15', title: 'Upgrade shaft bearing seat', partKey: 'p4', priority: 'Critical', costImpactUsd: 15_000, history: [['Submitted', 50], ['Triage', 48], ['In Review', 45], ['Awaiting Approval', 41], ['Approved', 35], ['In Implementation', 35], ['Verification', 20], ['Closed', 18]], taskStatuses: ['Done', 'Done', 'Done'] },
];

export function ecrName(seed: SeedEcr): string {
  return `ECR-${seed.key.slice(1).padStart(4, '0')} [FAKE] ${seed.title}`;
}

export function isoDaysAgo(daysAgo: number, today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

export function currentStatus(seed: SeedEcr): EcrStatus {
  const last = seed.history[seed.history.length - 1];
  if (!last) throw new Error(`Seed ${seed.key} has no history`);
  return last[0];
}

/** Derived dates for an ECR, relative to `today`, so sample data never goes stale. */
export function seedDates(seed: SeedEcr, today: string) {
  const at = (status: EcrStatus) => {
    const entry = seed.history.find(([s]) => s === status);
    return entry ? isoDaysAgo(entry[1], today) : undefined;
  };
  const awaiting = at('Awaiting Approval');
  return {
    submitted: at('Submitted'),
    awaitingApproval: awaiting,
    approvalDue: awaiting ? addWorkingDays(awaiting, 3) : undefined,
    approval: at('Approved'),
  };
}

export interface SeedTask {
  name: string;
  status: TaskStatus;
  index: number;
}

export function seedTasks(seed: SeedEcr): SeedTask[] {
  if (!seed.taskStatuses) return [];
  return TASK_TEMPLATE.map((t, index) => ({
    name: `${t} (${ecrName(seed).slice(0, 8)})`,
    status: seed.taskStatuses?.[index] ?? 'Not Started',
    index,
  }));
}

/** One row per ECR per day from its first status until today: the backfilled fake history. */
export function seedSnapshotRows(seed: SeedEcr, today: string): { snapshot_date: string; status: EcrStatus }[] {
  const rows: { snapshot_date: string; status: EcrStatus }[] = [];
  const first = seed.history[0];
  if (!first) return rows;
  for (let daysAgo = first[1]; daysAgo >= 1; daysAgo--) {
    const status = [...seed.history].reverse().find(([, d]) => d >= daysAgo)?.[0] ?? first[0];
    rows.push({ snapshot_date: isoDaysAgo(daysAgo, today), status });
  }
  return rows;
}
