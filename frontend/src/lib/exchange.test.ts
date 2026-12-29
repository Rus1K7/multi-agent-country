import { describe, expect, it } from 'vitest';
import type { JournalEntry } from '../api/exchangeClient';
import { parseList } from './actions';
import { formatDateTime } from './dates';
import {
  boundText,
  choiceText,
  FINISHED,
  describeEntry,
  describeFund,
  describeGap,
  describeReserve,
  describeSubsidy,
  describeViolation,
  fieldLabel,
  fieldValue,
  needText,
  runLabel,
  share,
  signed,
} from './exchange';

function entry(patch: Partial<JournalEntry>): JournalEntry {
  return { cursor: 'c', at: '2027-01-03T10:00:00Z', kind: 'delivered', ...patch };
}

describe('журнал обмена словами', () => {
  it('называет стороны и вид сообщения', () => {
    const text = describeEntry(entry({ sender: 'HEALTH', recipient: 'SCIENCE', type: 'guarantee.request' }));
    expect(text.title).toBe('Минздрав → Миннауки: запрос гарантии');
  });

  it('берёт объяснение правила с сервера без изменений', () => {
    const text = describeEntry(entry({ kind: 'rule', agency: 'HEALTH', rule: 'H03', explanation: 'Гарантия 9 000 ≥ 9 000.' }));
    expect(text).toMatchObject({ title: 'Минздрав, правило H03', text: 'Гарантия 9 000 ≥ 9 000.' });
  });

  it('отличает предварительный расчёт от рекомендации', () => {
    const run = { kind: 'run', run_id: 1, chosen: ['A'], effect: '10.00' };
    expect(describeEntry(entry({ ...run, preliminary: true }))).toMatchObject({
      tone: 'warning',
      text: 'Худший эффект +10 млн. Предварительно, не для утверждения.',
    });
    expect(describeEntry(entry({ ...run, chosen: ['B', 'D'], effect: '17.50', preliminary: false }))).toMatchObject({
      title: 'Расчёт № 1: B + D',
      tone: 'success',
      text: 'Худший эффект +17,5 млн.',
    });
  });

  it.each(['duplicate', 'stale', 'expired', 'old_fact', 'unlinked', 'rejected', 'retry', 'escalated', 'rule_skipped'])(
    'объясняет, почему сообщение не повлияло: %s',
    (kind) => expect(describeEntry(entry({ kind })).text).toBeTruthy(),
  );
});

describe('причины отказа', () => {
  it('показывает нехватку с единицами', () => {
    expect(describeViolation({ code: 'project_limit', unit: 'mln', required: '109.2', available: '109', gap: '0.2' }))
      .toBe('Годовой лимит: нужно 109,2 млн, есть 109 млн, не хватает 0,2 млн');
    expect(describeViolation({ code: 'cash_limit', unit: 'mln', required: '33.6', available: '30', gap: '3.6', date: '2027-06-30' }))
      .toContain('Касса на 30.06.2027');
    expect(describeViolation({ code: 'incompatible', unit: 'permission', projects: ['C', 'D'] }))
      .toBe('C и D нельзя выбрать вместе');
  });

  it('не теряет неизвестные коды и поля', () => {
    expect(describeViolation({ code: 'new_rule', unit: '' })).toBe('new_rule');
    expect(fieldLabel('new_field')).toBe('new_field');
    expect(fieldValue('RES-7')).toBe('RES-7');
    expect(signed('-3')).toBe('-3');
  });
});

describe('дата и время', () => {
  it('день и время берутся в одном часовом поясе', () => {
    const moment = new Date(2026, 11, 27, 0, 24);
    expect(formatDateTime(moment.toISOString())).toMatch(/^27\.12\.2026.*00:24$/);
  });
});

describe('сведения ведомств', () => {
  it('отличает отсутствие сведений от пустого перечня и нуля', () => {
    expect(fieldValue(null)).toBe('нет сведений');
    expect(fieldValue([])).toBe('перечень пуст');
    expect(fieldValue(0)).toBe('0');
    expect(fieldValue(false)).toBe('нет');
  });

  it('разбирает список целей', () => {
    expect(parseList(' обучение, стажировки ,, обучение')).toEqual(['обучение', 'стажировки']);
    expect(parseList('  ')).toEqual([]);
  });

  it('объясняет непроверенную пару', () => {
    expect(describeViolation({ code: 'pair_unknown', unit: 'permission', projects: ['C', 'D'] }))
      .toBe('C и D: пересечение групп не проверено');
  });
});

describe('доли доходов', () => {
  it('считает долю и не делит на ноль', () => {
    expect(share('7000', '9850')).toBe('71,1 %');
    expect(share('5', '0')).toBe('не применяется');
  });
});

describe('регионы и субсидии', () => {
  const subsidy = { code: 'SUB-1', region: 'SOUTH', full_cost: '10', share_pct: 20 };

  it('говорит, сколько вычтено из лимита', () => {
    expect(describeSubsidy({ ...subsidy, decision: 'allowed', regional: '2', shortage: null, federal: '8' }))
      .toBe('Субсидия SUB-1, Администрация Юга: разрешена, регион 2 млн, из лимита вычтено 8 млн.');
    expect(describeSubsidy({ ...subsidy, decision: 'denied', regional: '1', shortage: '1', federal: '0' }))
      .toBe('Субсидия SUB-1, Администрация Юга: не разрешена, регион 1 млн, не хватает 1 млн.');
  });

  it('после «Готово к проверке» экран продолжает обновляться: ответ могут исправить', () => {
    expect(FINISHED).not.toContain('review');
  });

  it('рекомендацией называет только действующий расчёт', () => {
    const run = { preliminary: false, result: 'ok' } as const;
    expect(runLabel(run, true).label).toBe('Рекомендация');
    expect(runLabel(run, false).label).toBe('Заменён');
    expect(runLabel({ ...run, preliminary: true }, true).tone).toBe('warning');
  });

  it('показывает даты, суммы и ведомства привычно', () => {
    expect(fieldValue('2027-04-01')).toBe('01.04.2027');
    expect(fieldValue('2.5')).toBe('2,5');
    expect(fieldValue('NORTH')).toBe('Администрация Севера');
  });
});

describe('фонд, резерв и разрыв баланса', () => {
  it('называет сумму и срок разрыва', () => {
    expect(describeGap({ rule: 'alpha_cash', amount: '35', date: '2027-03-31' }))
      .toBe('Денег не хватает к сроку 31.03.2027: дефицит 35 млн.');
    expect(describeGap({ rule: 'alpha_resource', amount: '5', date: null })).toContain('дефицит 5 ч');
  });

  it('называет превышенный предел долга', () => {
    expect(describeGap({ rule: 'alpha_debt', amount: '0.69', date: null, source: 'service', codes: [] }))
      .toBe('Превышен предел долга, выплаты по долгу: лишние 0,69 млн.');
  });

  it('объясняет перевод фонда', () => {
    const codes = { S0: '20', S3: '0' };
    expect(describeFund({ decision: 'allowed', capital_gap: '0', future: codes, total: codes }))
      .toBe('Фонд: до 20 млн за год, в S3 новых переводов нет.');
    expect(describeFund({ decision: 'denied', capital_gap: '10', future: { S0: '0' }, total: { S0: '8' } }))
      .toBe('Фонд: капиталу не хватает 10 млн, новые переводы остановлены.');
  });

  it('говорит, на чём держится резерв', () => {
    expect(describeReserve({ basis: 'history', amount: '50', old_claims: '10', new_losses: '40', years: 5, coverage_pct: '80' }))
      .toBe('Резерв ЧС: 50 млн. Это 10 млн старых требований и 40 млн новых потерь: покрытие 80 % лет, в истории 5.');
    expect(describeReserve({ basis: 'needs_approval', amount: null, old_claims: '10' })).toContain('Нужно решение о сумме');
    expect(needText({ kind: 'reserve_approval', subject: 'RESERVE' })).toBe('утверждённая сумма (чрезвычайный резерв)');
    expect(needText({ kind: 'admission', subject: 'B' })).toBe('медицинский допуск B');
  });
});

describe('объёмы и доказательство', () => {
  it('показывает выбранную часть проекта', () => {
    expect(choiceText(['A', 'B'], { A: { volume: '75', share_pct: '75' } })).toBe('A 75 % + B');
    expect(choiceText(['B', 'D'], null)).toBe('B + D');
    expect(choiceText(['A'], { A: { volume: '100', share_pct: '100' } })).toBe('A');
  });

  it('не называет недоказанный план рекомендацией', () => {
    expect(runLabel({ preliminary: false, result: 'search_incomplete' }, true).label).toBe('Оптимум не доказан');
    expect(boundText({ certainty: 'bounded', bound: '19.5' })).toContain('больше +19,5 млн невозможен');
    expect(boundText({ certainty: 'optimal', bound: null })).toBeNull();
  });
});

describe('утверждение', () => {
  it('показывает возврат вместе с причиной', () => {
    const returned = describeEntry(entry({ kind: 'decision', agency: 'GOVERNMENT', step: 'government', verdict: 'returned', reason: 'Уточните срок' }));
    expect(returned).toEqual({ title: 'Согласование правительства: план возвращён', text: 'Уточните срок', tone: 'warning' });
    expect(describeEntry(entry({ kind: 'decision', step: 'signature', verdict: 'approved' })).title)
      .toBe('Подпись руководителя Минфина: принято');
  });

  it('после возврата экран больше не ждёт изменений', () => {
    expect(FINISHED).toContain('returned');
    expect(FINISHED).not.toContain('execution');
  });
});
