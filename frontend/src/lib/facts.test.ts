import { describe, expect, it } from 'vitest';
import { factFromText, factToText } from './facts';

describe('сведения ведомства', () => {
  it('ряд потерь сохраняет нули, повторы и дроби', () => {
    expect(factFromText('series', '40; 0; 12,5; 0')).toEqual(['40', '0', '12.5', '0']);
    expect(factToText('series', ['40', '0', '12.5'])).toBe('40; 0; 12,5');
  });

  it('пустая история — это null, а не ноль', () => {
    expect(factFromText('series', ' ')).toBeNull();
    expect(factFromText('money', '')).toBeNull();
  });

  it('не принимает мусор и отрицательные суммы', () => {
    expect(factFromText('series', '40; много')).toBeUndefined();
    expect(factFromText('money', '-5')).toBeUndefined();
    expect(factFromText('rate', '-1,5')).toBe('-1.5');
    expect(factFromText('count', '2,5')).toBeUndefined();
  });

  it('принимает только известные сценарии, пустой перечень — тоже ответ', () => {
    expect(factFromText('scenarios', 's3, S1')).toEqual(['S3', 'S1']);
    expect(factFromText('scenarios', 'S9')).toBeUndefined();
    expect(factFromText('scenarios', '')).toEqual([]);
  });

  it('обратно превращается в то же значение', () => {
    for (const [kind, value] of [['money', '7.5'], ['rate', '-1.5'], ['scenarios', ['S3']], ['day', '2027-07-01'], ['count', 20]] as const) {
      expect(factFromText(kind, factToText(kind, value as never))).toEqual(value);
    }
  });
});
