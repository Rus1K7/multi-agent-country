import { describe, expect, it } from 'vitest';
import type { ProcessView, RunSummary, Task } from '../api/exchangeClient';
import { activeStage, planStatus, versionState } from './workspace';

const returned: ProcessView = {
  process_id: 'p1',
  plan_id: 7,
  revision: 1,
  status: 'returned',
  reason: 'Исправить смету',
  agency: 'FINANCE',
  busy: false,
  started_at: '',
  knowledge_version: 1,
  conclusions: {},
  tasks: [],
};
const next = { process_id: 'p2', plan_id: 7, revision: 2, status: 'waiting', updated_at: '' };
const other = { ...next, process_id: 'p3', plan_id: 8, revision: 5 };
const task: Task = {
  request_id: 'q1',
  type: 'guarantee.request',
  sender: 'HEALTH',
  escalated: false,
  project_code: 'B',
  territory: 'NG',
};
const run: RunSummary = {
  run_id: 1,
  number: 1,
  status: 'review',
  result: 'no_feasible_plan',
  preliminary: false,
  chosen: [],
  effect: null,
  next_action: '',
  pending: [],
  waiting_for: [],
  evidence: [],
};

describe('Версии плана', () => {
  it('после возврата открывает подготовку и игнорирует новую версию чужого плана', () => {
    expect(activeStage(returned)).toBe('edit');
    expect(planStatus(returned).label).toBe('Возвращён');
    expect(versionState(returned, [other])).toEqual({ revision: 1, revised: false, latest: undefined });
  });

  it('находит согласование новой версии того же плана и помечает прежнее как историю', () => {
    const state = versionState(returned, [other, next]);
    expect(state).toEqual({ revision: 2, revised: true, latest: next });
    expect(planStatus(returned, state.revised).label).toBe('История');
  });

  it('для нового черновика не предлагает согласование предыдущей версии', () => {
    const draft = { revision: 3, revised: true, latest: undefined };
    expect(versionState({ ...returned, plan_revision: 3 }, [next])).toEqual(draft);
    expect(versionState(returned, [next], 3)).toEqual(draft);
  });
});

describe('Следующий шаг в кабинете', () => {
  it('показывает причину остановки последнего расчёта на этапе review', () => {
    const gap = { ...run, result: 'cash_gap', gap: { rule: 'F12', amount: '100', date: '2027-03-31' } };
    const review = { ...returned, status: 'review', reason: null, runs: [gap] };
    expect(activeStage(review)).toBe('result');
    expect(planStatus(review)).toEqual({ label: 'Отбор остановлен', tone: 'danger' });
    const retry = { ...review, runs: [gap, { ...run, run_id: 2, number: 2 }] };
    expect(activeStage(retry)).toBe('result');
    expect(planStatus(retry)).toEqual({ label: 'Нет подходящих наборов', tone: 'danger' });
  });

  it('различает ожидание, входящий запрос и отправленный ответ', () => {
    const waiting = { ...returned, ...next, reason: null };
    expect(activeStage(waiting)).toBe('map');
    expect(planStatus(waiting).label).toBe('Ждём ответа');
    const inbox = { ...waiting, agency: 'SCIENCE', tasks: [task] };
    expect(planStatus(inbox).label).toBe('Нужен ваш ответ');
    const sent = { ...inbox, status: 'review', tasks: [], answered: [task] };
    expect(activeStage(sent)).toBe('map');
    expect(planStatus(sent)).toEqual({ label: 'Ответ отправлен', tone: 'success' });
  });
});
