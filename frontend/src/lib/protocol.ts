import { formatNumber } from './money';

/** Ячейка протокола. Точное число остаётся в CSV, на странице оно округлено до сотых. */
export function cellText(value: string | null): string {
  if (value === null || value === '') return '—';
  // Период «2027» и коды вида 2027-Q1 — не суммы.
  return /^-?\d+(\.\d+)?$/.test(value) && value !== '2027' ? formatNumber(value) : value;
}
