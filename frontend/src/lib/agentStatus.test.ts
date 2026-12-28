import { describe, expect, it } from 'vitest';
import type { ApprovalDecision, ProcessView, RunSummary, Task } from '../api/exchangeClient';
import { mapStatus } from './agentStatus';

const view: ProcessView = {
  process_id: 'p1',
  plan_id: 1,
  revision: 1,
  status: 'waiting',
  agency: 'FINANCE',
  reason: null,
  busy: false,
  started_at: '',
  knowledge_version: 1,
  conclusions: {},
  tasks: [],
};
const task: Task = {
  request_id: 'q1',
  type: 'guarantee.request',
  sender: 'HEALTH',
  escalated: false,
  project_code: 'B',
  territory: 'NG',
};
const pending: RunSummary = {
  run_id: 2,
  number: 2,
  status: 'waiting',
  result: 'insufficient_data',
  preliminary: true,
  chosen: ['A'],
  effect: '10',
  next_action: 'wait_for_response',
  pending: ['B'],
  waiting_for: [{ kind: 'admission', subject: 'B' }],
  evidence: [],
};
const checked: ApprovalDecision = {
  step: 'control',
  run_id: 2,
  current: true,
  verdict: 'approved',
  reason: null,
  author: '',
  at: '',
};
const approval = {
  run_id: 2,
  protocol: true,
  next: { step: 'government', agency: 'GOVERNMENT' },
  actions: [],
  decisions: [checked],
};

describe('Кто ждёт ответа', () => {
  it('показывает один маршрут гарантии B по разным сведениям трёх кабинетов', () => {
    const offices = [
      { ...view, runs: [pending] },
      { ...view, agency: 'SCIENCE', tasks: [task] },
      {
        ...view,
        agency: 'HEALTH',
        conclusions: { B: { health_admission: { value: 'unknown', rule: 'H05' } } },
      },
    ];
    for (const office of offices) {
      expect(mapStatus(office, false)).toMatchObject({
        next: 'minnauki',
        requester: 'minzdrav',
        waiting: ['minnauki'],
        done: [],
        notes: { minzdrav: 'Ждёт гарантию', minnauki: 'Подтвердить резерв' },
      });
    }
  });

  it('не переносит ожидание Миннауки на другие запросы и завершённые ответы', () => {
    const health = {
      ...view,
      agency: 'HEALTH',
      conclusions: { B: { health_admission: { value: 'denied', rule: 'H04' } } },
    };
    const known = mapStatus(health, false);
    expect(known.notes.minzdrav).toContain('не допущен');
    expect(known.waiting).toEqual([]);
    expect(mapStatus({ ...view, agency: 'SCIENCE', answered: [task] }, false).next).toBeUndefined();
    const different = { ...pending, waiting_for: [{ kind: 'supply', subject: 'C' }] };
    expect(mapStatus({ ...view, runs: [pending, different] }, false).next).toBeUndefined();
    expect(mapStatus({ ...view, runs: [{ ...pending, next_action: 'resolve_manually' }] }, false).next).toBe(
      'minfin',
    );
  });

  it('указывает владельца запроса и его отправителя, даже если расчёт уже появился', () => {
    const question: Task = { ...task, type: 'source.request', sender: 'FINANCE', project_code: 'A' };
    const inbox = { ...view, agency: 'TREASURY', tasks: [question], status: 'review' };
    expect(mapStatus(inbox, false)).toMatchObject({ next: 'kazna', requester: 'minfin', waiting: ['kazna'] });
    expect(mapStatus({ ...inbox, busy: true }, false).waiting).toEqual([]);
    expect(mapStatus(inbox, true).next).toBeUndefined();
  });
});

describe('Утверждение и исполнение', () => {
  const review = { ...view, status: 'review' };

  it('различает обе стадии review и не переносит решения с прошлого расчёта', () => {
    const before = {
      ...approval,
      next: { step: 'control', agency: 'CONTROL' },
      decisions: [{ ...checked, current: false, run_id: 1 }],
    };
    expect(mapStatus({ ...review, approval: before }, false)).toMatchObject({ done: [], next: 'kontrol' });
    expect(mapStatus({ ...review, approval }, false)).toMatchObject({ done: ['kontrol'], next: 'pravo' });
    expect(mapStatus({ ...review, agency: 'SCIENCE' }, false).next).toBeUndefined();
  });

  it('при остановке отбора направляет к условиям Минфина', () => {
    const gap = { ...pending, result: 'cash_gap', gap: { rule: 'F12', date: null, amount: '10' } };
    expect(mapStatus({ ...review, runs: [gap] }, false).waiting).toEqual(['minfin']);
  });

  it('возврат не считается одобрением, в истории повторная правка не предлагается', () => {
    const back: ApprovalDecision = { ...checked, step: 'government', verdict: 'returned' };
    const returned = {
      ...view,
      status: 'returned',
      approval: { ...approval, next: null, decisions: [checked, back] },
    };
    expect(mapStatus(returned, false)).toMatchObject({
      next: 'minfin',
      waiting: ['minfin'],
      done: ['kontrol'],
    });
    expect(mapStatus(returned, true).waiting).toEqual([]);
    expect(mapStatus({ ...view, status: 'superseded' }, false).next).toBeUndefined();
  });

  it('восстанавливает однозначную очередь по статусу для кабинета без протокола', () => {
    const agency = { ...view, agency: 'HEALTH' };
    expect(mapStatus({ ...agency, status: 'government_approved' }, false).next).toBe('parlament');
    expect(mapStatus({ ...agency, status: 'limits_approved' }, false).next).toBe('ministr');
    expect(mapStatus({ ...agency, status: 'signed' }, true)).toMatchObject({
      next: 'kazna',
      waiting: ['kazna'],
      done: ['kontrol', 'pravo', 'parlament', 'ministr'],
    });
    expect(mapStatus({ ...agency, status: 'execution' }, true)).toMatchObject({
      next: 'kazna',
      waiting: [],
      done: ['kontrol', 'pravo', 'parlament', 'ministr', 'kazna'],
    });
  });
});
