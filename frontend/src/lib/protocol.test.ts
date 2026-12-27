import { describe, expect, it } from 'vitest';
import { cellText } from './protocol';

describe('ячейки протокола', () => {
  it('пишет числа по-русски, а даты, периоды и суммы хеша не трогает', () => {
    expect(cellText('21.5384615385')).toBe('21,54');
    expect(cellText('9600')).toBe(`9\u00a0600`);
    expect(cellText('30.06.2027')).toBe('30.06.2027');
    expect(cellText('2027')).toBe('2027');
    expect(cellText('2027-Q1')).toBe('2027-Q1');
    expect(cellText('B + D')).toBe('B + D');
  });

  it('отличает ноль от пустого значения', () => {
    expect(cellText('0')).toBe('0');
    expect(cellText(null)).toBe('—');
  });
});
