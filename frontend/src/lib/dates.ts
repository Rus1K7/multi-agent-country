const MONTHS = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

function parseIso(date: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [year, month, day] = date.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(value.getTime())) return null;
  return value;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = parseIso(iso);
  if (!date) return iso;
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${day}.${month}.${date.getUTCFullYear()}`;
}

export function formatDateRu(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = parseIso(iso);
  if (!date) return iso;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  // И день, и время местные: после полуночи день по UTC ещё вчерашний.
  const datePart = new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
  const time = new Intl.DateTimeFormat('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  return `${datePart}, ${time}`;
}

export function todayIso(): string {
  return new Date().toISOString();
}

export function todayDateIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function pluralRu(count: number, one: string, few: string, many: string): string {
  const mod10 = Math.abs(count) % 10;
  const mod100 = Math.abs(count) % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export function daysInYear(year: number): number {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
}

export function fractionOfYearBefore(iso: string): { before: number; after: number } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return { before: 0, after: 1 };
  const [year, month, day] = iso.split('-').map(Number);
  // Учебные ставки пересматриваются с 1 января или с 1 июля.
  // Для произвольной даты считаем долю года по календарным месяцам.
  const monthsBefore = (month - 1 + (day - 1) / 30) / 12;
  const before = Math.min(1, Math.max(0, monthsBefore));
  return { before, after: 1 - before };
}
