import type { Run, RunSummary } from '../types';

export function summarizeRun(run: Run): RunSummary {
  return {
    id: run.id,
    planId: run.planId,
    revision: run.revision,
    scenarioCodes: [...run.scenarioCodes],
    createdAt: run.createdAt,
    status: run.status,
    label: run.label,
    mode: run.mode,
    commonLimit: run.result.commonLimit,
    selected: [...run.result.selected],
    worstEffect: run.result.worstEffect,
    worstScenario: run.result.worstScenario,
    factsCount: run.facts.length,
  };
}

export function sortRuns(runs: Run[]): Run[] {
  return [...runs].sort((left, right) => {
    const dateCompare = right.createdAt.localeCompare(left.createdAt);
    if (dateCompare !== 0) return dateCompare;
    return Number(right.id) - Number(left.id);
  });
}

export function sortRunSummaries(runs: RunSummary[]): RunSummary[] {
  return [...runs].sort((left, right) => {
    const dateCompare = right.createdAt.localeCompare(left.createdAt);
    if (dateCompare !== 0) return dateCompare;
    return Number(right.id) - Number(left.id);
  });
}

export function runStatusTone(status: Run['status']): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'ok':
      return 'success';
    case 'no_feasible_plan':
      return 'warning';
    case 'budget_gap':
    case 'cash_gap':
    case 'resource_gap':
      return 'danger';
    default:
      return 'neutral';
  }
}
