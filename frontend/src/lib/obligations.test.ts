import { describe, expect, it } from 'vitest';
import { EMPTY_FORM, annualOf, formOf, rowOf } from './obligations';

const FORM = {
  ...EMPTY_FORM, code: 'RP-3', title: ' Ремонт ', basis: 'Договор № 3', quantity: '12', tariff: '2,5',
};

describe('строка реестра обязательств', () => {
  it('пустая дата закрыта, запятая становится точкой', () => {
    const row = rowOf({ ...FORM, values: ['', '10,5', '19.5'] });
    expect(row?.schedule).toEqual({ kind: 'amounts', values: { '2027-06-30': '10.5', '2027-12-31': '19.5' } });
    expect(row?.title).toBe('Ремонт');
    expect(annualOf(row!)).toBe(30);
  });

  it('границы есть только у гибкого графика', () => {
    const form = { ...FORM, values: ['', '10', '20'], max: ['', '15', ''] };
    expect(rowOf(form)?.schedule.max).toBeUndefined();
    expect(rowOf({ ...form, kind: 'flexible' })?.schedule.max).toEqual({ '2027-06-30': '15' });
  });

  it('ошибка в числе не превращается в ноль', () => {
    expect(rowOf({ ...FORM, tariff: 'десять' })).toBeUndefined();
    expect(rowOf({ ...FORM, values: ['-1', '', ''] })).toBeUndefined();
  });

  it('хранит несколько разрешённых графиков', () => {
    const form = { ...FORM, kind: 'options' as const, values: ['', '30', ''], options: [['', '', '30'], ['', '10', '20']] };
    const row = rowOf(form)!;
    expect(row.schedule.options).toEqual([{ '2027-12-31': '30' }, { '2027-06-30': '10', '2027-12-31': '20' }]);
    expect(rowOf(formOf('RP-3', row))).toEqual(row);
    expect(rowOf({ ...form, options: [['', 'x', '']] })).toBeUndefined();
  });

  it('форма и строка переводятся друг в друга', () => {
    const row = rowOf({ ...FORM, kind: 'flexible', fixed: '0', values: ['0', '10', '20'], min: ['', '5', ''] })!;
    expect(rowOf(formOf('RP-3', row))).toEqual(row);
  });
});
