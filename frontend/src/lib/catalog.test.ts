import { describe, expect, it } from 'vitest';
import type { CatalogIndicator } from '../api/catalogClient';
import { gapText, partsFromText, partsToText, valueText, verdict } from './catalog';

describe('части показателя', () => {
  it('разбирает группы людей и не принимает одно число', () => {
    expect(partsFromText('unique', { groups: '01: 700; new-2: 1 280' })).toEqual({
      groups: [{ code: '01', count: 700 }, { code: 'NEW-2', count: 1280 }] });
    expect(partsFromText('unique', { groups: '700' })).toBeUndefined();
    expect(partsFromText('unique', { groups: '01: 7,5' })).toBeUndefined();
  });

  it('требует числитель и знаменатель', () => {
    expect(partsFromText('ratio', { numerator: '90', denominator: '100,5' })).toEqual({ numerator: '90', denominator: '100.5' });
    expect(partsFromText('ratio', { numerator: '90' })).toBeUndefined();
  });

  it('возвращает введённое в форму без потерь', () => {
    for (const [method, form] of [
      ['unique', { groups: '01: 700; 02: 280' }], ['median', { observations: '2; 4,5; 6' }], ['sum', { value: '12,5' }],
    ] as const) {
      expect(partsToText(method, partsFromText(method, form)!)).toEqual(form);
    }
  });
});

describe('значения за период', () => {
  const full = { value: '10', present: 3, expected: 3, complete: true };
  const part = { value: '4', present: 1, expected: 3, complete: false };

  it('отличает нулевой знаменатель от пустого периода', () => {
    expect(valueText({ ...full, value: null })).toBe('не применяется');
    expect(valueText({ ...part, value: null, present: 0 })).toBe('—');
    expect(valueText(null)).toBe('—');
    expect(gapText(part)).toBe('внесено 1 из 3');
  });

  it('не оценивает неполный период и контрольный показатель', () => {
    const item = { met: true, plan: full, fact: full } as CatalogIndicator;
    expect(verdict(item)?.label).toBe('План выполнен');
    expect(verdict({ ...item, fact: part, met: null })).toBeNull();
    expect(verdict({ ...item, met: null })?.label).toBe('Без оценки');
    expect(verdict({ ...item, met: false })?.tone).toBe('danger');
  });
});
