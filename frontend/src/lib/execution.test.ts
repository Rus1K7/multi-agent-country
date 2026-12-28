import { expect, it } from 'vitest';
import { availableBy, unpaidFor } from './execution';
import { DATES } from './obligations';

const [march, june, december] = DATES;
const row = { code: 'B', title: 'Наблюдение', planned: { [june]: '28.35', [december]: '28.35' }, paid: {} };

it('не переносит будущие лимиты на раннюю дату и различает итог к сроку и сумму за срок', () => {
  expect(availableBy(row, march)).toBe(0);
  expect(availableBy(row, december)).toBe(56.7);
  expect(unpaidFor(row, december)).toBe(28.35);
});

it('учитывает частичные выплаты и лимит, уже использованный в декабре', () => {
  const paid = { ...row, paid: { [june]: '5', [december]: '50' } };
  expect(availableBy(paid, june)).toBe(1.7);
  expect(unpaidFor(paid, june)).toBe(1.7);
  expect(unpaidFor(paid, december)).toBe(0);
});
