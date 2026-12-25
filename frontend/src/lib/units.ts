import { formatNumber } from './money';

function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = Math.abs(count) % 10;
  const mod100 = Math.abs(count) % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export function formatCount(count: number, unit: string | null | undefined): string {
  const safeUnit = unit || 'ед.';
  const value = formatNumber(count);
  if (safeUnit === 'пациентов' || safeUnit === 'пациент') {
    return `${value} ${plural(count, 'пациент', 'пациента', 'пациентов')}`;
  }
  if (safeUnit === 'ч' || safeUnit === 'часов' || safeUnit === 'час') {
    return `${value} ${plural(count, 'час', 'часа', 'часов')}`;
  }
  if (safeUnit === 'единиц' || safeUnit === 'единица') {
    return `${value} ${plural(count, 'единица', 'единицы', 'единиц')}`;
  }
  if (safeUnit === 'млн') return `${value} млн`;
  return `${value} ${safeUnit}`;
}
