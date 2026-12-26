import type { Obligation, ScheduleKind } from '../api/exchangeClient';
import { moneyFromText } from './facts';
import { parseDecimal } from './money';

/** Сроки кассового плана. */
export const DATES = ['2027-03-31', '2027-06-30', '2027-12-31'];

export const SCHEDULES: Record<ScheduleKind, string> = {
  amounts: 'Суммы по срокам',
  shares: 'Доли годовой суммы',
  flexible: 'Срок можно подвинуть',
  options: 'Один из разрешённых графиков',
};

export interface ObligationForm {
  code: string;
  title: string;
  agency: string;
  basis: string;
  source: string;
  quantity: string;
  tariff: string;
  fixed: string;
  kind: ScheduleKind;
  values: string[];
  min: string[];
  max: string[];
  /** Другие разрешённые графики */
  options: string[][];
}

export const EMPTY_FORM: ObligationForm = {
  code: '', title: '', agency: 'HEALTH', basis: '', source: 'GENERAL', quantity: '', tariff: '', fixed: '',
  kind: 'amounts', values: ['', '', ''], min: ['', '', ''], max: ['', '', ''], options: [['', '', '']],
};

const show = (value: string | undefined) => (value ?? '').replace('.', ',');

export function formOf(code: string, row: Obligation): ObligationForm {
  const dates = (values?: Record<string, string>) => DATES.map((day) => show(values?.[day]));
  return {
    ...row, code, quantity: show(row.quantity), tariff: show(row.tariff), fixed: show(row.fixed),
    kind: row.schedule.kind, values: dates(row.schedule.values), min: dates(row.schedule.min), max: dates(row.schedule.max),
    options: row.schedule.options?.map(dates) ?? [['', '', '']],
  };
}

/** Строка для сервера или undefined, если в числах ошибка. Сами правила проверяет сервер. */
export function rowOf(form: ObligationForm): Obligation | undefined {
  const [quantity, tariff, fixed] = [form.quantity, form.tariff, form.fixed]
    .map((text) => moneyFromText(text.trim() || '0'));
  const values = dated(form.values);
  const min = form.kind === 'flexible' ? dated(form.min) : {};
  const max = form.kind === 'flexible' ? dated(form.max) : {};
  const options = form.kind === 'options' ? form.options.map(dated) : [];
  if (options.some((option) => option === undefined)) return undefined;
  if (quantity === undefined || tariff === undefined || fixed === undefined || !values || !min || !max) return undefined;
  return {
    title: form.title.trim(), agency: form.agency, basis: form.basis.trim(), source: form.source,
    quantity, tariff, fixed,
    schedule: {
      kind: form.kind,
      values,
      ...(Object.keys(min).length ? { min } : {}),
      ...(Object.keys(max).length ? { max } : {}),
      ...(form.kind === 'options' ? { options: options as Array<Record<string, string>> } : {}),
    },
  };
}

/** Пустая дата закрыта для платежа. */
function dated(texts: string[]): Record<string, string> | undefined {
  const entries = texts.flatMap((text, index) => (text.trim() ? [[DATES[index], moneyFromText(text)] as const] : []));
  return entries.some(([, value]) => value === undefined)
    ? undefined
    : Object.fromEntries(entries as Array<readonly [string, string]>);
}

export function annualOf(row: Pick<Obligation, 'quantity' | 'tariff' | 'fixed'>): number {
  return parseDecimal(row.quantity) * parseDecimal(row.tariff) + parseDecimal(row.fixed);
}
