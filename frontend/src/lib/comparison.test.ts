import { describe, expect, it } from 'vitest';
import type { Comparison, SensitivityRow, Threshold } from '../api/exchangeClient';
import { closeness, conditionName, describeChange, describeOutcome, describeThreshold, holdsText, matters, sensitivityName } from './comparison';

const quiet: Threshold = { checked: '0', changes: null };
const price: SensitivityRow = {
  code: 'cost', subject: 'D', unit: 'mln', value: '46.2', step: '0.01', down: quiet,
  up: { checked: '109.01', changes: '48.93', holds: '48.92', delta: '2.73', chosen: ['B', 'C'], effect: '15', tied: [['B', 'C'], ['B', 'D']] },
};

function version(revision: number, chosen: string[], effect: string | null, gap: unknown = null) {
  return { revision, reason: null, created_at: '', author: null, agency: 'FINANCE', status: 'review', run_id: revision, process_id: 'p',
    run: { chosen, effect, gap, volumes: null, preliminary: false, waiting_for: [] } } as Comparison['versions'][number];
}

describe('сравнение версий словами', () => {
  const place = { chosen: true, feasible: true, effect: '17.5', scenario: 'S3', violations: [] };
  const data: Comparison = {
    signed: 1, base: 1, other: 2, versions: [version(1, ['B', 'D'], '17.50'), version(2, ['B', 'C'], '15.00')],
    sets: [{ projects: ['B', 'D'], base: place, other: { ...place, chosen: false, effect: '14.5695' } }],
  };

  it('объясняет, почему сменился выбор', () => {
    expect(describeOutcome(data)).toBe(
      'Выбор сменился: был B + D, стал B + C. Худший эффект: +17,5 млн, стал +15 млн. ' +
      'Прежний набор по новым условиям возможен, но даёт +14,57 млн.');
  });

  it('называет ограничение, если прежний набор не проходит', () => {
    const blocked = { ...place, chosen: false, feasible: false, violations: [{ code: 'source', unit: 'permission', project: 'D' }] };
    expect(describeOutcome({ ...data, sets: [{ projects: ['B', 'D'], base: place, other: blocked }] }))
      .toContain('больше не проходит. D: источник не разрешает эту цель.');
  });

  it('не выдаёт остановленный отбор за выбор без проектов', () => {
    const gap = { rule: 'alpha_debt', amount: '10', date: null, source: 'borrowing' };
    expect(describeOutcome({ ...data, versions: [data.versions[0], version(2, [], null, gap)] })).toContain('отбор остановлен');
  });

  it('не показывает значений ведомства', () => {
    expect(describeChange({ revision: 3, agency: 'EDU', kind: 'facts' })).toBe('Версия 3, Минобр: обновлены сведения ведомства.');
    expect(describeChange({ revision: 2, agency: 'FINANCE', kind: 'edit', object: 'credit:D', field: 'index_pct', value: '16' }))
      .toBe('Версия 2, Минфин: процент по кредиту подрядчика, проект D — 16.');
  });

  it('собирает название условия', () => {
    const row = { base: '9000', other: '9500', delta: '500', scenario: null };
    expect(conditionName({ ...row, code: 'goal_minimum', subject: null, goal: 'health' }, { health: 'Наблюдение' }))
      .toBe('Обязательный минимум · Наблюдение');
    expect(conditionName({ ...row, code: 'cost', subject: 'D', goal: null, scenario: 'S2' }, {})).toBe('Цена, млн · проект D · S2');
  });
});

describe('пороги выбора', () => {
  it('отличает ничью от победы другого набора', () => {
    expect(describeThreshold(price.up)).toBe('48,93: ничья B + C и B + D, дальше B + C');
    expect(describeThreshold({ ...price.up, tied: null })).toBe('48,93: B + C');
    expect(holdsText(price)).toBe('до 48,92 млн');
    expect(sensitivityName(price)).toBe('Цена проекта D');
  });

  it('отличает пустой выбор, отсутствие решения и недоказанный порог', () => {
    expect(describeThreshold({ ...price.up, tied: null, chosen: [], effect: '0' })).toBe('48,93: без проектов');
    expect(describeThreshold({ ...price.up, tied: null, chosen: [], effect: null })).toBe('48,93: допустимого набора нет');
    expect(describeThreshold({ checked: null, changes: null })).toBe('порог не доказан');
    expect(describeThreshold(quiet)).toBeNull();
  });

  it('ставит условия без запаса первыми', () => {
    const minimum = { ...price, code: 'minimum', value: '9000', up: { ...price.up, holds: '9000', changes: '9001' } };
    expect([price, minimum].sort((a, b) => closeness(a) - closeness(b))[0].code).toBe('minimum');
    expect(matters({ ...price, up: quiet })).toBe(false);
  });
});
