import type { CatalogIndicator, Method, Parts, PeriodSize, PeriodValue } from '../api/catalogClient';
import { moneyFromText } from './facts';
import { formatNumber } from './money';

const YEAR = '2027';
const NAMES = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

export const PERIODS: Array<{ value: string; label: string; size: PeriodSize }> = [
  { value: YEAR, label: `Весь ${YEAR} год`, size: 'year' },
  ...[1, 2, 3, 4].map((quarter) => ({ value: `${YEAR}-Q${quarter}`, label: `${quarter} квартал`, size: 'quarter' as const })),
  ...NAMES.map((label, index) => ({ value: `${YEAR}-${String(index + 1).padStart(2, '0')}`, label, size: 'month' as const })),
];

/** Как из месяцев получается квартал и год. */
export const METHODS: Record<Method, string> = {
  sum: 'сумма за период',
  stock: 'остаток на конец периода',
  unique: 'разные люди: повторная группа считается один раз',
  ratio: 'числитель и знаменатель складываются отдельно',
  weighted: 'среднее с учётом веса',
  median: 'медиана по всем наблюдениям',
  difference: 'прирост сверх сопоставимой группы',
};

export const FIELDS: Record<Method, Array<{ name: string; label: string; hint?: string }>> = {
  sum: [{ name: 'value', label: 'Значение за период' }],
  stock: [{ name: 'value', label: 'Остаток на конец периода' }],
  unique: [{ name: 'groups', label: 'Группы и число людей', hint: 'Например, 01: 700; 02: 280. Код без имён' }],
  ratio: [{ name: 'numerator', label: 'Числитель' }, { name: 'denominator', label: 'Знаменатель' }],
  weighted: [{ name: 'value', label: 'Среднее' }, { name: 'weight', label: 'Вес', hint: 'Сколько наблюдений' }],
  median: [{ name: 'observations', label: 'Наблюдения', hint: 'Через точку с запятой: 2; 4; 6' }],
  difference: [
    { name: 'program_result', label: 'Результат в программе' },
    { name: 'program_size', label: 'Людей в программе' },
    { name: 'control_result', label: 'Результат в сопоставимой группе' },
    { name: 'control_size', label: 'Людей в сопоставимой группе' },
  ],
};

/** Поля формы -> части значения. undefined — что-то не заполнено. Правила окончательно проверяет сервер. */
export function partsFromText(method: Method, form: Record<string, string>): Parts | undefined {
  if (method === 'unique') {
    const groups = (form.groups ?? '').split(';').filter((row) => row.trim()).map((row) => {
      const [code, count] = row.split(':').map((part) => part.trim());
      return { code: code.toUpperCase(), count: Number(count?.replace(/\s/g, '') || Number.NaN) };
    });
    return groups.length && groups.every((row) => row.code && Number.isInteger(row.count)) ? { groups } : undefined;
  }
  if (method === 'median') {
    const rows = (form.observations ?? '').split(';').filter((row) => row.trim()).map((row) => moneyFromText(row));
    return rows.length && rows.every((row) => row !== undefined) ? { observations: rows as string[] } : undefined;
  }
  const entries = FIELDS[method].map(({ name }) => [name, moneyFromText(form[name] ?? '')] as const);
  return entries.every(([, value]) => value !== undefined) ? (Object.fromEntries(entries) as Parts) : undefined;
}

export function partsToText(method: Method, parts: Parts): Record<string, string> {
  const show = (value: unknown) => String(value).replace('.', ',');
  if (method === 'unique') {
    return { groups: (parts.groups as Array<{ code: string; count: number }>).map((row) => `${row.code}: ${row.count}`).join('; ') };
  }
  if (method === 'median') return { observations: (parts.observations as string[]).map(show).join('; ') };
  return Object.fromEntries(Object.entries(parts).map(([name, value]) => [name, show(value)]));
}

export function valueText(row: PeriodValue | null | undefined): string {
  if (row === undefined || row === null) return '—';
  if (row.value === null) return row.complete ? 'не применяется' : '—';
  return formatNumber(row.value);
}

/** Чего не хватает, чтобы сравнивать факт с планом. */
export function gapText(row: PeriodValue | null | undefined): string | null {
  return row && !row.complete ? `внесено ${row.present} из ${row.expected}` : null;
}

export function verdict(item: CatalogIndicator): { label: string; tone: 'success' | 'danger' | 'neutral' } | null {
  if (item.met === undefined || !item.plan?.complete || !item.fact?.complete) return null;
  if (item.met === null) return { label: 'Без оценки', tone: 'neutral' };
  return item.met ? { label: 'План выполнен', tone: 'success' } : { label: 'План не выполнен', tone: 'danger' };
}
