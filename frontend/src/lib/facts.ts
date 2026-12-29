import type { FactKind, FactValue } from '../api/exchangeClient';
import { parseList } from './actions';
import { parseDecimal } from './money';

const EMPTY = 'Пустое поле — сведений нет.';

export const FACT_HINTS: Record<FactKind, string> = {
  count: EMPTY,
  flag: EMPTY,
  money: EMPTY,
  rate: EMPTY,
  list: 'Через запятую. Пустое поле — перечня нет.',
  // Запятая здесь нужна дробям, поэтому годы разделяет точка с запятой.
  series: 'Через точку с запятой. Год без потерь — 0. Пустое поле — истории нет.',
  scenarios: 'Коды S0–S3 через запятую.',
  day: EMPTY,
};

const SCENARIOS = ['S0', 'S1', 'S2', 'S3'];

/** Сумма в том виде, в каком её принимает сервер: «7,5» -> «7.5». */
export function moneyFromText(text: string, signed = false): string | undefined {
  const value = text.replace(/\s/g, '').replace(',', '.');
  return (signed ? /^-?\d{1,3}(\.\d{1,6})?$/ : /^\d{1,12}(\.\d{1,6})?$/).test(value) ? value : undefined;
}

export function factToText(kind: FactKind, value: FactValue): string {
  if (value === null) return '';
  if (Array.isArray(value)) {
    return kind === 'series' ? value.map((x) => x.replace('.', ',')).join('; ') : value.join(', ');
  }
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return kind === 'money' || kind === 'rate' ? String(value).replace('.', ',') : String(value);
}

/** undefined — введено неверно, null — сведений нет. */
export function factFromText(kind: FactKind, text: string): FactValue | undefined {
  if (kind === 'scenarios') {
    // Пустой перечень сценариев — это сведение «дефицита нет ни в одном».
    const codes = parseList(text.toUpperCase());
    return codes.every((code) => SCENARIOS.includes(code)) ? codes : undefined;
  }
  if (!text.trim()) return null;
  switch (kind) {
    case 'day':
      return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : undefined;
    case 'flag':
      return text === 'yes';
    case 'list':
      return parseList(text);
    case 'series': {
      const rows = text.split(';').map((part) => part.trim()).filter(Boolean).map((part) => moneyFromText(part));
      return rows.length && rows.every((row): row is string => row !== undefined) ? rows : undefined;
    }
    case 'money':
      return moneyFromText(text);
    case 'rate':
      return moneyFromText(text, true);
    default: {
      const value = parseDecimal(text);
      return Number.isInteger(value) && value >= 0 ? value : undefined;
    }
  }
}
