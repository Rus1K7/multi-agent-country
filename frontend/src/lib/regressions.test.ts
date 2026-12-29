import { describe, expect, it } from 'vitest';
import legacyCases from '../../../docs/acceptance/legacy_cases.json';
import { buildBudgetPlan, buildCashPlan } from '../data/planFixtures';
import type { Plan } from '../types';
import { calcRun } from './engine';
import { planDataHash } from './fingerprint';
import { validateForRun } from './validation';

interface LegacyCase {
  code: string;
  expected: string[];
  plan: Plan;
}

const ALL = ['S1', 'S2', 'S3', 'S4'];

/** Итог в записи реестра: статус, победитель и эффект либо сумма выплат. */
function outcome(plan: Plan): string {
  if (validateForRun(plan, plan.selectedScenarios).length > 0) return 'invalid_input';
  const result = calcRun(plan, plan.selectedScenarios);
  if (result.status !== 'ok') return result.status;
  if (plan.kind === 'cash') return `ok|${result.cash?.cumulativePayments.at(-1)}`;
  return `ok|${result.selected.join('+') || '-'}|${result.worstEffect ?? '-'}`;
}

function budget(): Plan {
  return buildBudgetPlan({ id: 'budget', selectedScenarios: ALL });
}

describe('дефекты R01–R06 в режиме примеров', () => {
  for (const entry of legacyCases as unknown as LegacyCase[]) {
    it(entry.code, () => {
      expect(entry.expected).toContain(outcome(structuredClone(entry.plan)));
    });
  }

  it('фиксированный платёж тоже должен покрывать обязательство', () => {
    const plan = buildCashPlan({ id: 'cash' });
    plan.obligations[0].schedule.pop();
    expect(validateForRun(plan, ['S1']).map((entry) => entry.path)).toEqual([
      'obligations.0.schedule',
    ]);
  });
});

describe('признак «нужен пересчёт»', () => {
  /** Так сервер возвращает только что сохранённый план. */
  function asStoredByServer(plan: Plan): Plan {
    const stored = structuredClone(plan);
    stored.revision += 1;
    stored.projects.forEach((project, index) => {
      project.id = String(117 + index);
      project.schedule.sort((left, right) => left.date.localeCompare(right.date));
    });
    return stored;
  }

  it('не появляется из-за новых id, порядка дат и записи чисел', () => {
    const draft = budget();
    draft.projects[0].schedule = [
      { date: '2027-06-30', sharePct: '50' },
      { date: '2027-01-15', sharePct: '50' },
    ];
    const stored = asStoredByServer(draft);
    draft.scenarios[0].ratePct = '10.50';
    stored.scenarios[0].ratePct = '10.5';
    expect(planDataHash(draft)).toBe(planDataHash(stored));
  });

  it('появляется при изменении условий', () => {
    const base = planDataHash(budget());
    const rate = budget();
    rate.scenarios[0].ratePct = '10';
    const share = budget();
    share.projects[0].schedule[0].date = '2027-02-15';
    const removed = budget();
    removed.projects.pop();
    for (const changed of [rate, share, removed]) expect(planDataHash(changed)).not.toBe(base);
  });
});
