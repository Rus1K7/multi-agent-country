import { describe, expect, it } from 'vitest';
import type { JournalEntry, Task } from '../api/exchangeClient';
import { concerns, deliveries, participants, replyFor } from './dispatches';

const journal: JournalEntry[] = [
  {
    cursor: 'x',
    at: '12:00',
    kind: 'delivered',
    event_id: 'r',
    sender: 'SYSTEM',
    recipient: 'HEALTH',
    type: 'risk.detected',
    payload: { project_code: 'B' },
  },
  { cursor: 'y', at: '12:00', kind: 'rule', agency: 'HEALTH', event_id: 'r', rule: 'H01' },
  {
    cursor: 'z',
    at: '12:00',
    kind: 'delivered',
    event_id: 'q',
    sender: 'HEALTH',
    recipient: 'SCIENCE',
    type: 'guarantee.request',
    payload: { project_code: 'B' },
  },
  { cursor: 'a', at: '12:00', kind: 'rule', agency: 'HEALTH', event_id: 'r', rule: 'H02' },
  { cursor: 'b', at: '12:00', kind: 'rule', agency: 'SCIENCE', event_id: 'q', rule: 'S02' },
  { cursor: 'c', at: '12:00', kind: 'rejected', event_id: 'q', sender: 'HEALTH', recipient: 'SCIENCE' },
  {
    cursor: 'd',
    at: '12:00',
    kind: 'delivered',
    event_id: 'a',
    sender: 'SCIENCE',
    recipient: 'HEALTH',
    type: 'guarantee.unknown',
    payload: { project_code: 'B' },
  },
];

describe('Карта агентов', () => {
  it('показывает последнее доставленное исправление по тому же запросу', () => {
    const task: Task = {
      request_id: 'q',
      type: 'guarantee.request',
      sender: 'HEALTH',
      project_code: 'B',
      territory: 'NG',
      escalated: false,
    };
    const reply: JournalEntry = {
      ...journal[6],
      type: 'guarantee.response',
      payload: { project_code: 'B', territory: 'NG', guaranteed: 9000 },
    };
    const steps = deliveries(
      [
        ...journal,
        reply,
        { ...reply, cursor: 'updated', payload: { ...reply.payload, guaranteed: 8999 } },
        { ...reply, cursor: 'other', recipient: 'FINANCE' },
        { ...reply, cursor: 'rejected', kind: 'rejected' },
      ],
      'SCIENCE',
    );
    expect(replyFor(steps, 'SCIENCE', task)?.event.payload?.guaranteed).toBe(8999);
    expect(replyFor(steps, 'SCIENCE', { ...task, project_code: 'A' })).toBeUndefined();
    expect(replyFor(steps, 'SCIENCE', { ...task, territory: 'SOUTH' })).toBeUndefined();
    expect(replyFor(steps, 'HEALTH', task)).toBeUndefined();
  });
  it('сохраняет порядок при равных датах, не рисует повторные и отклонённые доставки', () => {
    expect(deliveries(journal, 'HEALTH').map((s) => s.event.cursor)).toEqual(['x', 'z', 'd']);
  });
  it('оставляет только сообщения участника и связывает с его правилами из того же события', () => {
    const health = deliveries(journal, 'HEALTH');
    expect(health[0].rules.map((r) => r.rule)).toEqual(['H01', 'H02']);
    expect(health[1].rules).toEqual([]);
    expect(deliveries(journal, 'SCIENCE')[0].rules[0].rule).toBe('S02');
    expect(deliveries(journal, 'FINANCE')).toEqual([]);
  });
  it('считает оба направления один раз и включает пару проектов по любой стороне', () => {
    const steps = deliveries(journal, 'HEALTH');
    expect(participants(steps)).toEqual([
      ['SYSTEM', 1],
      ['SCIENCE', 2],
    ]);
    expect(steps.filter((s) => concerns(s, 'A'))).toEqual([]);
    expect(
      concerns(
        { ...steps[0], event: { ...steps[0].event, payload: { project_code: 'C', other_project: 'D' } } },
        'D',
      ),
    ).toBe(true);
  });
});
