import type { Execution } from '../api/exchangeClient';
import { round } from './money';
import { DATES } from './obligations';

type PaymentLine = NonNullable<Execution['payments']>['rows'][number];

/** Остаток к сроку с учётом уже проведённых платежей за следующие периоды. */
export function availableBy(row: PaymentLine, due: string): number {
  let balance = 0;
  let available = Infinity;
  for (const date of DATES) {
    balance += Number(row.planned[date] ?? 0) - Number(row.paid[date] ?? 0);
    if (date >= due) available = Math.min(available, balance);
  }
  return Number.isFinite(available) ? Math.max(0, round(available, 6)) : 0;
}

/** Подставляем только невыплаченную часть самой ячейки, без остатков прошлых сроков. */
export function unpaidFor(row: PaymentLine, due: string): number {
  const left = round(Number(row.planned[due] ?? 0) - Number(row.paid[due] ?? 0), 6);
  return Math.max(0, Math.min(left, availableBy(row, due)));
}
