const formatter = new Intl.NumberFormat('ru-RU', {
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});

export function parseDecimal(value: string | number | null | undefined): number {
  if (value === null || value === undefined) return Number.NaN;
  if (typeof value === 'number') return value;
  const normalized = value
    .trim()
    .replace(/\u00a0/g, '')
    .replace(/\s/g, '')
    .replace(',', '.');
  if (!normalized) return Number.NaN;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  // Убираем шум двоичной арифметики после умножения и деления.
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function toMoneyString(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '';
  const rounded = round(value, digits);
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(digits).replace(/\.?0+$/, '');
}

export function formatNumber(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const number = typeof value === 'number' ? value : parseDecimal(value);
  if (!Number.isFinite(number)) return '—';
  return formatter.format(number);
}

export function formatMoney(value: string | number | null | undefined, unit = true): string {
  const formatted = formatNumber(value);
  if (formatted === '—') return formatted;
  return unit ? `${formatted} млн` : formatted;
}

export function formatSignedMoney(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const number = typeof value === 'number' ? value : parseDecimal(value);
  if (!Number.isFinite(number)) return '—';
  const sign = number > 0 ? '+' : '';
  return `${sign}${formatMoney(number)}`;
}

export function formatPct(value: string | number | null | undefined): string {
  return `${formatNumber(value)} %`;
}

export function formatPp(value: string | number | null | undefined): string {
  return `${formatNumber(value)} п.п.`;
}

export function sumNumbers(values: Array<string | number | null | undefined>): number {
  return values.reduce<number>((total, value) => {
    const parsed = typeof value === 'number' ? value : parseDecimal(value ?? '');
    return Number.isFinite(parsed) ? total + parsed : total;
  }, 0);
}

export function sumMoneyString(values: Array<string | number | null | undefined>): string {
  return toMoneyString(sumNumbers(values));
}

export function isBlank(value: string | null | undefined): boolean {
  return value === null || value === undefined || String(value).trim() === '';
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
