import { describe, expect, it } from 'vitest';
import { formatVolume, projectVolumes } from './projectVolumes';

const parts = (min_pct: string, step_pct: string) => projectVolumes({ min_pct, step_pct });

describe('объём заявки', () => {
  it('для неделимой заявки разрешает только полный запуск', () => {
    expect(projectVolumes(null)).toEqual({ value: null, values: [100] });
  });

  it('показывает все доли от 20 % через 10 %', () => {
    expect(parts('20', '10').values).toEqual([20, 30, 40, 50, 60, 70, 80, 90, 100]);
  });

  it('отбрасывает нулевую долю и не добавляет произвольные 100 %', () => {
    expect(parts('0', '30').values).toEqual([30, 60, 90]);
    expect(parts('20', '25').values).toEqual([20, 45, 70, 95]);
    expect(parts('100', '10').values).toEqual([100]);
  });

  it('сохраняет десятичные проценты без накопления ошибки', () => {
    expect(parts('99,7', '0.1')).toEqual({
      value: { min_pct: '99.7', step_pct: '0.1' },
      values: [99.7, 99.8, 99.9, 100],
    });
    expect(parts('99.999999', '0,000001').values).toEqual([99.999999, 100]);
    expect(formatVolume(0.000001)).toBe('0,000001 %');
  });

  it('проверяет интервал до округления числа шагов', () => {
    expect(parts('20', '0,08').values).toHaveLength(1001);
    expect(parts('20', '0,079999').stepError).toContain('0,08 %');
    expect(parts('19,999999', '0,08').stepError).toContain('0,080001 %');
  });

  it.each(['', '-1', 'ошибка', '100,01', '0,1234567'])('отклоняет значение «%s»', (bad) => {
    expect(parts(bad, '10').minError).toBeTruthy();
    expect(parts('20', bad).stepError).toBeTruthy();
    expect(parts('20', bad).value).toBeUndefined();
  });

  it('не разрешает нулевой шаг', () => {
    expect(parts('100', '0').stepError).toBeTruthy();
  });
});
