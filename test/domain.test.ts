import { describe, expect, it } from 'vitest';
import { addWorkingDays, allTasksDone, routeApproval } from '../src/domain/ecr.js';

describe('routeApproval', () => {
  it('sends costs under the threshold to the manager', () => {
    expect(routeApproval(9_999.99, 10_000)).toBe('manager');
    expect(routeApproval(0, 10_000)).toBe('manager');
  });

  it('sends exactly the threshold to the director', () => {
    expect(routeApproval(10_000, 10_000)).toBe('director');
  });

  it('sends costs above the threshold to the director', () => {
    expect(routeApproval(42_000, 10_000)).toBe('director');
  });
});

describe('addWorkingDays', () => {
  it('stays within the week when possible', () => {
    expect(addWorkingDays('2026-12-14', 3)).toBe('2026-12-17'); // Mon → Thu
  });

  it('skips the weekend', () => {
    expect(addWorkingDays('2026-12-18', 3)).toBe('2026-12-23'); // Fri → Wed
    expect(addWorkingDays('2026-12-17', 3)).toBe('2026-12-22'); // Thu → Tue
  });

  it('counts from a weekend day as if from the Friday before', () => {
    expect(addWorkingDays('2026-12-19', 3)).toBe('2026-12-23'); // Sat → Wed
    expect(addWorkingDays('2026-12-20', 1)).toBe('2026-12-21'); // Sun → Mon
  });

  it('crosses month and year boundaries', () => {
    expect(addWorkingDays('2026-12-31', 3)).toBe('2027-01-05'); // Thu → Tue
  });
});

describe('allTasksDone', () => {
  it('is true only when there are tasks and all are Done', () => {
    expect(allTasksDone(['Done', 'Done', 'Done'])).toBe(true);
    expect(allTasksDone(['Done', 'Stuck', 'Done'])).toBe(false);
    expect(allTasksDone([])).toBe(false);
  });
});
