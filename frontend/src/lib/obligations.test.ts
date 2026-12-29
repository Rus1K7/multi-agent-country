import { describe, expect, it } from 'vitest';
import { EMPTY_FORM, annualOf, formOf, rowOf, paymentPreview } from './obligations';

const FORM = {
  ...EMPTY_FORM,
  code: 'RP-3',
  title: ' Ремонт ',
  basis: 'Договор № 3',
  quantity: '12',
  tariff: '2,5',
};

describe('строка реестра обязательств', () => {
  it('пустая дата закрыта, запятая становится точкой', () => {
    const row = rowOf({ ...FORM, values: ['', '10,5', '19.5'] });
    expect(row?.schedule).toEqual({
      kind: 'amounts',
      values: { '2027-06-30': '10.5', '2027-12-31': '19.5' },
    });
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
    const form = {
      ...FORM,
      kind: 'options' as const,
      values: ['', '30', ''],
      options: [
        ['', '', '30'],
        ['', '10', '20'],
      ],
    };
    const row = rowOf(form)!;
    expect(row.schedule.options).toEqual([
      { '2027-12-31': '30' },
      { '2027-06-30': '10', '2027-12-31': '20' },
    ]);
    expect(rowOf(formOf('RP-3', row))).toEqual(row);
    expect(rowOf({ ...form, options: [['', 'x', '']] })).toBeUndefined();
  });

  it('форма и строка переводятся друг в друга', () => {
    const row = rowOf({
      ...FORM,
      kind: 'flexible',
      fixed: '0',
      values: ['0', '10', '20'],
      min: ['', '5', ''],
    })!;
    expect(rowOf(formOf('RP-3', row))).toEqual(row);
  });
});

describe('Проверка целевых платежей при правке договора', () => {
  const old = rowOf({
    ...FORM,
    quantity: '123',
    tariff: '10',
    kind: 'shares',
    values: ['25', '25', '50'],
    source: 'CONTRACTS',
  })!;
  const cash = {
    date: '2027-03-31',
    source: 'CONTRACTS' as const,
    need: '307.5',
    total: '30',
    left: '-277.5',
    codes: ['OB-1'],
  };
  it('пересчитывает нехватку при правке количества, не меняя сохранённый договор', () => {
    expect(paymentPreview(old, old, cash)).toMatchObject({
      share: '25',
      amount: '307,5',
      deficit: '277,5',
      suggestedQuantity: '12',
    });
    expect(paymentPreview(old, { ...old, quantity: '12' }, cash)).toMatchObject({
      annual: '120',
      need: '30',
      limit: '30',
      deficit: null,
    });
    expect(old.quantity).toBe('123');
  });
  it('суммирует доли к сроку и сохраняет платежи остальных договоров', () => {
    const next = { ...old, quantity: '12', fixed: '10' };
    const june = { ...cash, date: '2027-06-30', total: '75', need: '646', codes: ['OB-1', 'OB-2'] };
    expect(paymentPreview(old, next, june)).toMatchObject({
      share: '50',
      amount: '65',
      need: '96',
      deficit: '21',
      suggestedQuantity: '7',
    });
  });
  it('не предлагает нулевое количество или правку при фиксированном платеже', () => {
    const fixed = rowOf({ ...FORM, kind: 'amounts', values: ['18', '7', '5'], source: 'CONTRACTS' })!;
    const low = { ...cash, total: '1' };
    expect(paymentPreview(old, old, low)?.suggestedQuantity).toBeNull();
    expect(paymentPreview(old, fixed, low)?.suggestedQuantity).toBeNull();
    expect(paymentPreview(old, { ...old, fixed: '200' }, cash)?.suggestedQuantity).toBeNull();
    expect(paymentPreview(old, { ...old, quantity: '12' }, cash)?.suggestedQuantity).toBeNull();
  });
  it('проверяет суммы без округления и не скрывает малый дефицит', () => {
    const next = { ...old, quantity: '12.000001' };
    expect(paymentPreview(old, next, cash)?.deficit).toEqual('0,0000025');
    const fixed = rowOf({ ...FORM, kind: 'amounts', values: ['18', '7', '5'], source: 'CONTRACTS' })!;
    expect(paymentPreview(old, fixed, cash)).toMatchObject({ share: null, need: '18', deficit: null });
  });
  it('не обещает прогноз при смене источника, неверных долях или несовпадении версии', () => {
    expect(paymentPreview(old, { ...old, source: 'GENERAL' }, cash)).toBeUndefined();
    expect(
      paymentPreview(old, { ...old, schedule: { kind: 'shares', values: { '2027-03-31': '20' } } }, cash),
    ).toBeUndefined();
    expect(paymentPreview({ ...old, quantity: '10' }, old, cash)).toBeUndefined();
    expect(paymentPreview(old, old, { ...cash, source: 'GENERAL' })).toBeUndefined();
  });
});
