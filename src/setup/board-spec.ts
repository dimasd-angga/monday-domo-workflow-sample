import type { BoardsConfig } from '../config/boards.js';
import { ECR_STATUSES, PRIORITIES, TASK_STATUSES } from '../domain/ecr.js';

/** StatusColumnColors: the label id is the colour's numeric value (see get_column_type_schema). */
const COLOR_IDS = {
  working_orange: 0,
  done_green: 1,
  stuck_red: 2,
  purple: 4,
  grass_green: 6,
  bright_blue: 7,
  egg_yolk: 9,
  dark_purple: 14,
  chili_blue: 16,
  american_gray: 17,
  dark_orange: 19,
} as const;
type Color = keyof typeof COLOR_IDS;

export interface ColumnSpec {
  key: string;
  id: string;
  title: string;
  type: 'status' | 'people' | 'numbers' | 'date' | 'text' | 'board_relation' | 'dependency' | 'timeline' | 'mirror';
  defaults?: (boardIds: { ecr: string; tasks: string; parts: string }) => Record<string, unknown>;
}

function statusLabels(labels: readonly string[], colors: Record<string, Color>, doneLabel?: string) {
  return {
    settings: {
      labels: labels.map((label, index) => {
        const color = colors[label] ?? 'american_gray';
        return { id: COLOR_IDS[color], label, color, index, ...(label === doneLabel ? { is_done: true } : {}) };
      }),
    },
  };
}

const ECR_STATUS_COLORS: Record<string, Color> = {
  Submitted: 'chili_blue',
  'Needs Info': 'egg_yolk',
  Triage: 'purple',
  'In Review': 'working_orange',
  'Awaiting Approval': 'dark_orange',
  Approved: 'grass_green',
  Rejected: 'stuck_red',
  'In Implementation': 'bright_blue',
  Verification: 'dark_purple',
  Closed: 'done_green',
};
const PRIORITY_COLORS: Record<string, Color> = { Low: 'american_gray', Medium: 'egg_yolk', High: 'dark_orange', Critical: 'stuck_red' };
const TASK_STATUS_COLORS: Record<string, Color> = {
  'Not Started': 'american_gray',
  'Working on it': 'working_orange',
  Stuck: 'stuck_red',
  Done: 'done_green',
};

const relation = (target: 'ecr' | 'tasks' | 'parts', reflect = false) => (ids: Record<typeof target, string>) => ({
  settings: { boardIds: [Number(ids[target])], allowMultipleItems: true, ...(reflect ? { allowCreateReflectionColumn: true } : {}) },
});

export const BOARD_NAMES = { ecr: 'Change Requests', tasks: 'Implementation Tasks', parts: 'Parts' } as const;
export const ECR_GROUPS = { open: 'Open', closed: 'Closed' } as const;

export const ECR_COLUMNS: ColumnSpec[] = [
  { key: 'status', id: 'ecr_status', title: 'Status', type: 'status', defaults: () => statusLabels(ECR_STATUSES, ECR_STATUS_COLORS, 'Closed') },
  { key: 'requester', id: 'ecr_requester', title: 'Requester', type: 'people' },
  { key: 'priority', id: 'ecr_priority', title: 'Priority', type: 'status', defaults: () => statusLabels(PRIORITIES, PRIORITY_COLORS) },
  { key: 'costImpact', id: 'ecr_cost_impact', title: 'Cost Impact (USD)', type: 'numbers' },
  { key: 'approver', id: 'ecr_approver', title: 'Approver', type: 'people' },
  { key: 'approvalDue', id: 'ecr_approval_due', title: 'Approval Due', type: 'date' },
  { key: 'submittedDate', id: 'ecr_submitted_date', title: 'Submitted Date', type: 'date' },
  { key: 'approvalDate', id: 'ecr_approval_date', title: 'Approval Date', type: 'date' },
  { key: 'part', id: 'ecr_part', title: 'Part', type: 'board_relation', defaults: relation('parts', true) },
  { key: 'tasks', id: 'ecr_tasks', title: 'Tasks', type: 'board_relation', defaults: relation('tasks') },
  { key: 'syncStatus', id: 'ecr_sync_status', title: 'Sync Status', type: 'text' },
];

export const TASK_COLUMNS: ColumnSpec[] = [
  { key: 'status', id: 'task_status', title: 'Status', type: 'status', defaults: () => statusLabels(TASK_STATUSES, TASK_STATUS_COLORS, 'Done') },
  { key: 'owner', id: 'task_owner', title: 'Owner', type: 'people' },
  { key: 'timeline', id: 'task_timeline', title: 'Timeline', type: 'timeline' },
  { key: 'dependency', id: 'task_dependency', title: 'Dependency', type: 'dependency', defaults: (ids) => ({ settings: { boardIds: [Number(ids.tasks)] } }) },
  { key: 'ecr', id: 'task_ecr', title: 'ECR', type: 'board_relation', defaults: relation('ecr') },
];

/** The mirror ("Open ECRs") is created separately: it points at the reflection column Monday.com adds for ecr_part. */
export const PART_COLUMNS: ColumnSpec[] = [
  { key: 'partNo', id: 'part_no', title: 'Part No', type: 'text' },
  { key: 'revision', id: 'part_revision', title: 'Revision', type: 'text' },
];
export const PART_MIRROR = { key: 'openEcrs', id: 'part_open_ecrs', title: 'Open ECRs' } as const;

export function columnIds(specs: ColumnSpec[]): Record<string, string> {
  return Object.fromEntries(specs.map((s) => [s.key, s.id]));
}

export type { BoardsConfig };
